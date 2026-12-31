/// LOFI CITADEL - Sui-native vault and policy enforcement.
///
/// Agents may propose. Only the vault owner's transaction can execute a
/// specific pending proposal after rechecking its grant, policy and budgets.
/// Spending uses fixed 24-hour periods shared with owner withdrawals.
module citadel::citadel;

use sui::balance::{Self, Balance};
use sui::clock::{Self, Clock};
use sui::coin::{Self, Coin};
use sui::dynamic_field;
use sui::event;
use sui::sui::SUI;

const STATUS_PENDING: u8 = 0;
const STATUS_EXECUTED: u8 = 1;
const STATUS_CANCELLED: u8 = 2;
const MS_PER_DAY: u64 = 86_400_000;
const GRANT_LIFETIME_MS: u64 = 2_592_000_000; // 30 days
const PROPOSAL_LIFETIME_MS: u64 = 900_000; // 15 minutes
const U64_MAX: u64 = 18_446_744_073_709_551_615;

const DEFAULT_PER_TX_LIMIT: u64 = 1_000_000_000; // 1 SUI
const DEFAULT_DAILY_LIMIT: u64 = 2_000_000_000;  // 2 SUI

const E_NOT_OWNER: u64 = 0;
const E_VAULT_PAUSED: u64 = 1;
const E_AMOUNT_ZERO: u64 = 2;
const E_EXCEEDS_PER_TX: u64 = 3;
const E_EXCEEDS_DAILY: u64 = 4;
const E_NO_AGENT_GRANT: u64 = 5;
const E_AGENT_DISABLED: u64 = 6;
const E_EXCEEDS_AGENT_CAP: u64 = 7;
const E_PROPOSAL_NOT_PENDING: u64 = 8;
const E_INSUFFICIENT_BALANCE: u64 = 9;
const E_WRONG_VAULT: u64 = 10;
const E_AGENT_DAILY_CAP: u64 = 11;
const E_GRANT_EXPIRED: u64 = 12;
const E_GRANT_CHANGED: u64 = 13;
const E_PROPOSAL_EXPIRED: u64 = 14;
const E_POLICY_CHANGED: u64 = 15;
const E_MISSING_BINDING: u64 = 16;
const E_INVALID_GRANT: u64 = 17;
const E_INVALID_CLOCK: u64 = 18;
const E_OWNER_AS_AGENT: u64 = 19;
const E_GRANT_EXISTS: u64 = 20;

/// Shared vault. Logical owner is `owner`; every privileged mutation checks sender.
public struct Vault has key, store {
    id: UID,
    owner: address,
    paused: bool,
    per_tx_limit: u64,
    daily_limit: u64,
    spent_today: u64,
    day_start: u64,
    nonce_counter: u64,
    balance: Balance<SUI>,
}

/// Per-agent grant stored as a dynamic field keyed by agent address.
public struct AgentGrant has store, drop {
    agent: address,
    enabled: bool,
    per_tx_cap: u64,
    daily_cap: u64,
    granted_at: u64,
}

/// An executable proposal bound to a single vault with one-shot status.
public struct Proposal has key, store {
    id: UID,
    vault: ID,
    recipient: address,
    amount: u64,
    status: u8,
    created_at: u64,
    nonce: u64,
}

// Distinct typed dynamic keys leave the three original BCS layouts and the
// address-keyed AgentGrant intact. Only this module can borrow these UIDs.
public struct PolicyKey has copy, drop, store {}
public struct GrantKey has copy, drop, store { agent: address }
public struct BindingKey has copy, drop, store {}

/// A revoked grant leaves this record behind. Regranting in the same
/// millisecond cannot reuse a revision or erase an agent's period spend.
public struct GrantState has store, drop {
    revision: u64,
    expires_at: u64,
    period_start: u64,
    spent: u64,
}

/// The parent Proposal already immutably binds vault, recipient, amount and
/// nonce. No permission exists to substitute any of those during execution.
public struct ProposalBinding has store, drop {
    proposer: address,
    grant_revision: u64,
    policy_revision: u64,
    expires_at: u64,
}

public struct VaultCreated has copy, drop, store { vault_id: ID, owner: address }
public struct PolicyUpdated has copy, drop, store { vault_id: ID, per_tx_limit: u64, daily_limit: u64 }
public struct EmergencyPaused has copy, drop, store { vault_id: ID }
public struct EmergencyResumed has copy, drop, store { vault_id: ID }
public struct AgentGranted has copy, drop, store { vault_id: ID, agent: address, per_tx_cap: u64, daily_cap: u64 }
public struct AgentRevoked has copy, drop, store { vault_id: ID, agent: address }
public struct AgentToggled has copy, drop, store { vault_id: ID, agent: address, enabled: bool }
public struct ProposalCreated has copy, drop, store { vault_id: ID, proposal_id: ID, recipient: address, amount: u64, nonce: u64 }
public struct ProposalExecuted has copy, drop, store { vault_id: ID, proposal_id: ID, recipient: address, amount: u64, executed_at: u64 }
public struct ProposalCancelled has copy, drop, store { vault_id: ID, proposal_id: ID }
public struct ProposalBound has copy, drop, store {
    vault_id: ID,
    proposal_id: ID,
    proposer: address,
    grant_revision: u64,
    policy_revision: u64,
    expires_at: u64,
}
public struct OwnerAuthorized has copy, drop, store {
    vault_id: ID,
    proposal_id: ID,
    owner: address,
    proposer: address,
    grant_revision: u64,
    policy_revision: u64,
    proposer_spent: u64,
}
public struct FundsDeposited has copy, drop, store { vault_id: ID, amount: u64 }
public struct FundsWithdrawn has copy, drop, store { vault_id: ID, amount: u64, recipient: address }
public struct AuditRecorded has copy, drop, store {
    vault_id: ID,
    recorder: address,
    fingerprint: vector<u8>,
    decision_code: u8,
    recorded_at: u64,
}

// ── Construction and funding ────────────────────────────────────────────────

public fun create_vault(owner: address, clock: &Clock, ctx: &mut TxContext) {
    let vault = Vault {
        id: object::new(ctx),
        owner,
        paused: false,
        per_tx_limit: DEFAULT_PER_TX_LIMIT,
        daily_limit: DEFAULT_DAILY_LIMIT,
        spent_today: 0,
        day_start: clock::timestamp_ms(clock),
        nonce_counter: 0,
        balance: balance::zero<SUI>(),
    };
    let vault_id = object::id(&vault);
    sui::transfer::share_object(vault);
    event::emit(VaultCreated { vault_id, owner });
}

public fun deposit(vault: &mut Vault, coin: Coin<SUI>) {
    let amount = coin::value(&coin);
    assert!(amount > 0, E_AMOUNT_ZERO);
    balance::join(&mut vault.balance, coin.into_balance());
    event::emit(FundsDeposited { vault_id: object::id(vault), amount });
}

// ── Owner controls ──────────────────────────────────────────────────────────

public fun set_paused(vault: &mut Vault, paused: bool, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    if (vault.paused != paused) invalidate_policy(vault);
    vault.paused = paused;
    let vid = object::id(vault);
    if (paused) {
        event::emit(EmergencyPaused { vault_id: vid });
    } else {
        event::emit(EmergencyResumed { vault_id: vid });
    }
}

public fun set_limits(vault: &mut Vault, per_tx_limit: u64, daily_limit: u64, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    if (vault.per_tx_limit != per_tx_limit || vault.daily_limit != daily_limit) invalidate_policy(vault);
    vault.per_tx_limit = per_tx_limit;
    vault.daily_limit = daily_limit;
    event::emit(PolicyUpdated { vault_id: object::id(vault), per_tx_limit, daily_limit });
}

public fun grant_agent(
    vault: &mut Vault,
    agent: address,
    per_tx_cap: u64,
    daily_cap: u64,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let now = clock::timestamp_ms(clock);
    assert!(now <= U64_MAX - GRANT_LIFETIME_MS, E_INVALID_CLOCK);
    grant_agent_until(vault, agent, per_tx_cap, daily_cap, now + GRANT_LIFETIME_MS, clock, ctx);
}

/// Grant proposal access for at most 30 days. Execution always requires the
/// owner's transaction. An existing grant must be explicitly revoked first.
public fun grant_agent_until(
    vault: &mut Vault,
    agent: address,
    per_tx_cap: u64,
    daily_cap: u64,
    expires_at: u64,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(agent != vault.owner, E_OWNER_AS_AGENT);
    assert!(!has_agent(vault, agent), E_GRANT_EXISTS);
    let now = clock::timestamp_ms(clock);
    assert!(agent != @0x0 && per_tx_cap > 0 && daily_cap > 0, E_INVALID_GRANT);
    assert!(expires_at > now && expires_at - now <= GRANT_LIFETIME_MS, E_INVALID_GRANT);
    let key = GrantKey { agent };
    if (dynamic_field::exists(&vault.id, key)) {
        let state: &mut GrantState = dynamic_field::borrow_mut(&mut vault.id, key);
        state.revision = state.revision + 1;
        state.expires_at = expires_at;
    } else {
        let period_start = vault.day_start;
        dynamic_field::add(&mut vault.id, key, GrantState {
            revision: 1, expires_at, period_start, spent: 0,
        });
    };
    dynamic_field::add(&mut vault.id, agent, AgentGrant {
        agent,
        enabled: true,
        per_tx_cap,
        daily_cap,
        granted_at: now,
    });
    event::emit(AgentGranted { vault_id: object::id(vault), agent, per_tx_cap, daily_cap });
}

public fun revoke_agent(vault: &mut Vault, agent: address, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(dynamic_field::exists(&vault.id, agent), E_NO_AGENT_GRANT);
    let _grant: AgentGrant = dynamic_field::remove(&mut vault.id, agent);
    let key = GrantKey { agent };
    // The owner can retire an earlier grant even when it has no local state.
    if (dynamic_field::exists(&vault.id, key)) {
        let state: &mut GrantState = dynamic_field::borrow_mut(&mut vault.id, key);
        state.revision = state.revision + 1;
        state.expires_at = 0;
    };
    event::emit(AgentRevoked { vault_id: object::id(vault), agent });
}

public fun toggle_agent(vault: &mut Vault, agent: address, enabled: bool, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(dynamic_field::exists(&vault.id, agent), E_NO_AGENT_GRANT);
    let grant: &mut AgentGrant = dynamic_field::borrow_mut(&mut vault.id, agent);
    if (grant.enabled != enabled) {
        grant.enabled = enabled;
        let key = GrantKey { agent };
        assert!(dynamic_field::exists(&vault.id, key), E_MISSING_BINDING);
        let state: &mut GrantState = dynamic_field::borrow_mut(&mut vault.id, key);
        state.revision = state.revision + 1;
    };
    event::emit(AgentToggled { vault_id: object::id(vault), agent, enabled });
}

public fun withdraw(vault: &mut Vault, amount: u64, recipient: address, clock: &Clock, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(!vault.paused, E_VAULT_PAUSED);
    assert!(amount > 0, E_AMOUNT_ZERO);
    pay(vault, amount, recipient, clock::timestamp_ms(clock), option::none(), ctx);
    event::emit(FundsWithdrawn { vault_id: object::id(vault), amount, recipient });
}

/// Optional on-chain audit attestation for firewall verdicts (never grants spend authority).
public fun record_audit(
    vault: &Vault,
    fingerprint: vector<u8>,
    decision_code: u8,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let recorder = tx_context::sender(ctx);
    if (recorder != vault.owner) {
        assert!(!vault.paused, E_VAULT_PAUSED);
        let (_grant, _state) = live_grant(vault, recorder, clock::timestamp_ms(clock));
    };
    event::emit(AuditRecorded {
        vault_id: object::id(vault),
        recorder,
        fingerprint,
        decision_code,
        recorded_at: clock::timestamp_ms(clock),
    });
}

// ── Agent proposals and execution ───────────────────────────────────────────

public fun propose(vault: &mut Vault, recipient: address, amount: u64, clock: &Clock, ctx: &mut TxContext) {
    assert!(!vault.paused, E_VAULT_PAUSED);
    assert!(amount > 0, E_AMOUNT_ZERO);
    let proposer = tx_context::sender(ctx);
    let now = clock::timestamp_ms(clock);
    let (grant, state) = live_grant(vault, proposer, now);
    let _prior_spend = check_agent_limits(vault, grant, state, amount, now);
    check_vault_limits(vault, amount, now);
    let grant_revision = state.revision;
    let policy_revision = policy_revision(vault);
    let expires_at = if (state.expires_at - now <= PROPOSAL_LIFETIME_MS) {
        state.expires_at
    } else {
        now + PROPOSAL_LIFETIME_MS
    };
    vault.nonce_counter = vault.nonce_counter + 1;
    let nonce = vault.nonce_counter;
    let mut proposal = Proposal {
        id: object::new(ctx),
        vault: object::id(vault),
        recipient,
        amount,
        status: STATUS_PENDING,
        created_at: now,
        nonce,
    };
    dynamic_field::add(&mut proposal.id, BindingKey {}, ProposalBinding {
        proposer, grant_revision, policy_revision, expires_at,
    });
    let proposal_id = object::id(&proposal);
    sui::transfer::share_object(proposal);
    event::emit(ProposalCreated { vault_id: object::id(vault), proposal_id, recipient, amount, nonce });
    event::emit(ProposalBound {
        vault_id: object::id(vault), proposal_id, proposer, grant_revision, policy_revision, expires_at,
    });
}

/// The owner's signed call is the one-shot authorization. There is no
/// transferable approval token or independently callable agent payout path.
public fun execute_proposal(vault: &mut Vault, proposal: &mut Proposal, clock: &Clock, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(!vault.paused, E_VAULT_PAUSED);
    assert!(proposal.vault == object::id(vault), E_WRONG_VAULT);
    assert!(proposal.status == STATUS_PENDING, E_PROPOSAL_NOT_PENDING);
    assert!(proposal.amount > 0, E_AMOUNT_ZERO);
    let binding = binding(proposal);
    let proposer = binding.proposer;
    let grant_revision = binding.grant_revision;
    let policy = binding.policy_revision;
    let now = clock::timestamp_ms(clock);
    assert!(now >= proposal.created_at, E_INVALID_CLOCK);
    let (grant, state) = live_grant(vault, proposer, now);
    assert!(state.revision == grant_revision, E_GRANT_CHANGED);
    assert!(now < binding.expires_at, E_PROPOSAL_EXPIRED);
    let spent = check_agent_limits(vault, grant, state, proposal.amount, now);
    pay(vault, proposal.amount, proposal.recipient, now, option::some(policy), ctx);
    let usage: &mut GrantState = dynamic_field::borrow_mut(&mut vault.id, GrantKey { agent: proposer });
    usage.period_start = vault.day_start;
    let proposer_spent = spent + proposal.amount;
    usage.spent = proposer_spent;
    proposal.status = STATUS_EXECUTED;
    event::emit(OwnerAuthorized {
        vault_id: object::id(vault), proposal_id: object::id(proposal), owner: vault.owner,
        proposer, grant_revision, policy_revision: policy, proposer_spent,
    });
    event::emit(ProposalExecuted {
        vault_id: object::id(vault),
        proposal_id: object::id(proposal),
        recipient: proposal.recipient,
        amount: proposal.amount,
        executed_at: now,
    });
}

public fun cancel_proposal(vault: &mut Vault, proposal: &mut Proposal, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(proposal.vault == object::id(vault), E_WRONG_VAULT);
    assert!(proposal.status == STATUS_PENDING, E_PROPOSAL_NOT_PENDING);
    proposal.status = STATUS_CANCELLED;
    event::emit(ProposalCancelled { vault_id: object::id(vault), proposal_id: object::id(proposal) });
}

// ── Internal helpers ────────────────────────────────────────────────────────

fun invalidate_policy(vault: &mut Vault) {
    let key = PolicyKey {};
    if (dynamic_field::exists(&vault.id, key)) {
        let revision: &mut u64 = dynamic_field::borrow_mut(&mut vault.id, key);
        *revision = *revision + 1;
    } else {
        dynamic_field::add(&mut vault.id, key, 1u64);
    };
}

fun binding(proposal: &Proposal): &ProposalBinding {
    let key = BindingKey {};
    assert!(dynamic_field::exists(&proposal.id, key), E_MISSING_BINDING);
    dynamic_field::borrow(&proposal.id, key)
}

fun grant_state(vault: &Vault, agent: address): &GrantState {
    let key = GrantKey { agent };
    assert!(dynamic_field::exists(&vault.id, key), E_MISSING_BINDING);
    dynamic_field::borrow(&vault.id, key)
}

fun live_grant(vault: &Vault, agent: address, now: u64): (&AgentGrant, &GrantState) {
    assert!(agent != vault.owner, E_OWNER_AS_AGENT);
    assert!(has_agent(vault, agent), E_NO_AGENT_GRANT);
    let grant: &AgentGrant = dynamic_field::borrow(&vault.id, agent);
    assert!(grant.agent == agent, E_INVALID_GRANT);
    assert!(grant.enabled, E_AGENT_DISABLED);
    let state = grant_state(vault, agent);
    assert!(now >= grant.granted_at, E_INVALID_CLOCK);
    assert!(now < state.expires_at, E_GRANT_EXPIRED);
    (grant, state)
}

fun elapsed(vault: &Vault, now: u64): bool {
    assert!(now >= vault.day_start, E_INVALID_CLOCK);
    now - vault.day_start >= MS_PER_DAY
}

/// This only reads the projected period. Pending requests never move a
/// counter, reserve spend, or change the anchor of the next 24 hours.
fun check_agent_limits(
    vault: &Vault, grant: &AgentGrant, state: &GrantState, amount: u64, now: u64,
): u64 {
    assert!(amount <= grant.per_tx_cap, E_EXCEEDS_AGENT_CAP);
    let spent = if (elapsed(vault, now) || state.period_start != vault.day_start) 0 else state.spent;
    assert!(spent <= grant.daily_cap && amount <= grant.daily_cap - spent, E_AGENT_DAILY_CAP);
    spent
}

fun check_vault_limits(vault: &Vault, amount: u64, now: u64) {
    assert!(amount <= vault.per_tx_limit, E_EXCEEDS_PER_TX);
    let spent = if (elapsed(vault, now)) 0 else vault.spent_today;
    assert!(spent <= vault.daily_limit && amount <= vault.daily_limit - spent, E_EXCEEDS_DAILY);
    assert!(vault.balance.value() >= amount, E_INSUFFICIENT_BALANCE);
}

fun pay(
    vault: &mut Vault, amount: u64, recipient: address, now: u64,
    reviewed_policy: Option<u64>, ctx: &mut TxContext,
) {
    check_vault_limits(vault, amount, now);
    if (reviewed_policy.is_some()) {
        assert!(policy_revision(vault) == *reviewed_policy.borrow(), E_POLICY_CHANGED);
    };
    if (elapsed(vault, now)) {
        vault.spent_today = 0;
        vault.day_start = now;
    };
    vault.spent_today = vault.spent_today + amount;
    let coin = coin::from_balance(vault.balance.split(amount), ctx);
    sui::transfer::public_transfer(coin, recipient);
}

// ── Views ───────────────────────────────────────────────────────────────────

public fun is_paused(vault: &Vault): bool { vault.paused }
public fun vault_owner(vault: &Vault): address { vault.owner }
public fun vault_balance(vault: &Vault): u64 { vault.balance.value() }
public fun daily_spent(vault: &Vault): u64 { vault.spent_today }
public fun per_tx_limit(vault: &Vault): u64 { vault.per_tx_limit }
public fun daily_limit(vault: &Vault): u64 { vault.daily_limit }
public fun nonce_counter(vault: &Vault): u64 { vault.nonce_counter }
public fun has_agent(vault: &Vault, agent: address): bool { dynamic_field::exists(&vault.id, agent) }
public fun proposal_vault(proposal: &Proposal): ID { proposal.vault }
public fun proposal_status(proposal: &Proposal): u8 { proposal.status }
public fun proposal_recipient(proposal: &Proposal): address { proposal.recipient }
public fun proposal_amount(proposal: &Proposal): u64 { proposal.amount }
public fun proposal_nonce(proposal: &Proposal): u64 { proposal.nonce }
public fun proposal_created_at(proposal: &Proposal): u64 { proposal.created_at }
public fun has_binding(proposal: &Proposal): bool { dynamic_field::exists(&proposal.id, BindingKey {}) }
public fun proposal_proposer(proposal: &Proposal): address { binding(proposal).proposer }
public fun proposal_grant_revision(proposal: &Proposal): u64 { binding(proposal).grant_revision }
public fun proposal_policy_revision(proposal: &Proposal): u64 { binding(proposal).policy_revision }
public fun proposal_expires_at(proposal: &Proposal): u64 { binding(proposal).expires_at }
public fun grant_revision(vault: &Vault, agent: address): u64 { grant_state(vault, agent).revision }
public fun grant_expires_at(vault: &Vault, agent: address): u64 { grant_state(vault, agent).expires_at }
public fun grant_spent(vault: &Vault, agent: address): u64 {
    let state = grant_state(vault, agent);
    if (state.period_start == vault.day_start) state.spent else 0
}
public fun policy_revision(vault: &Vault): u64 {
    let key = PolicyKey {};
    if (dynamic_field::exists(&vault.id, key)) *dynamic_field::borrow(&vault.id, key) else 0
}

// Only present in Move unit tests. Reproduce the pre-binding object format
// without exposing UID access or metadata mutation to production callers.
#[test_only]
public(package) fun legacy_proposal_for_testing(proposal: &mut Proposal) {
    let _binding: ProposalBinding = dynamic_field::remove(&mut proposal.id, BindingKey {});
}

#[test_only]
public(package) fun legacy_grant_for_testing(vault: &mut Vault, agent: address) {
    let _state: GrantState = dynamic_field::remove(&mut vault.id, GrantKey { agent });
}

#[test_only]
public(package) fun grant_bytes_for_testing(vault: &Vault, agent: address): vector<u8> {
    let grant: &AgentGrant = dynamic_field::borrow(&vault.id, agent);
    std::bcs::to_bytes(grant)
}
