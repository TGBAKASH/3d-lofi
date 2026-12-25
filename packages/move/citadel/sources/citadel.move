/// LOFI CITADEL - Sui-native vault and policy enforcement.
///
/// AI agents can propose, but this module decides using deterministic rules:
/// emergency pause, per-agent grants and caps, per-transaction and rolling
/// daily limits, vault-bound replay-proof proposal status, and balance checks.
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
    transfer_vault(vault);
    event::emit(VaultCreated { vault_id, owner });
}

#[allow(lint(custom_state_change))]
fun transfer_vault(vault: Vault) {
    sui::transfer::share_object(vault);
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
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    dynamic_field::add(&mut vault.id, agent, AgentGrant {
        agent,
        enabled: true,
        per_tx_cap,
        daily_cap,
        granted_at: clock::timestamp_ms(clock),
    });
    event::emit(AgentGranted { vault_id: object::id(vault), agent, per_tx_cap, daily_cap });
}

public fun revoke_agent(vault: &mut Vault, agent: address, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(dynamic_field::exists(&vault.id, agent), E_NO_AGENT_GRANT);
    let _grant: AgentGrant = dynamic_field::remove(&mut vault.id, agent);
    event::emit(AgentRevoked { vault_id: object::id(vault), agent });
}

public fun toggle_agent(vault: &mut Vault, agent: address, enabled: bool, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(dynamic_field::exists(&vault.id, agent), E_NO_AGENT_GRANT);
    let grant: &mut AgentGrant = dynamic_field::borrow_mut(&mut vault.id, agent);
    grant.enabled = enabled;
    event::emit(AgentToggled { vault_id: object::id(vault), agent, enabled });
}

public fun withdraw(vault: &mut Vault, amount: u64, recipient: address, clock: &Clock, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == vault.owner, E_NOT_OWNER);
    assert!(!vault.paused, E_VAULT_PAUSED);
    assert!(amount > 0, E_AMOUNT_ZERO);
    enforce_vault_limits(vault, amount, clock);
    let coin = coin::from_balance(vault.balance.split(amount), ctx);
    sui::transfer::public_transfer(coin, recipient);
    vault.spent_today = vault.spent_today + amount;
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
    assert!(recorder == vault.owner || dynamic_field::exists(&vault.id, recorder), E_NO_AGENT_GRANT);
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
    let sender = tx_context::sender(ctx);
    assert!(dynamic_field::exists(&vault.id, sender), E_NO_AGENT_GRANT);
    let grant: &AgentGrant = dynamic_field::borrow(&vault.id, sender);
    assert!(grant.enabled, E_AGENT_DISABLED);
    assert!(amount <= grant.per_tx_cap, E_EXCEEDS_AGENT_CAP);
    vault.nonce_counter = vault.nonce_counter + 1;
    let nonce = vault.nonce_counter;
    let proposal = Proposal {
        id: object::new(ctx),
        vault: object::id(vault),
        recipient,
        amount,
        status: STATUS_PENDING,
        created_at: clock::timestamp_ms(clock),
        nonce,
    };
    let proposal_id = object::id(&proposal);
    sui::transfer::share_object(proposal);
    event::emit(ProposalCreated { vault_id: object::id(vault), proposal_id, recipient, amount, nonce });
}

public fun execute_proposal(vault: &mut Vault, proposal: &mut Proposal, clock: &Clock, ctx: &mut TxContext) {
    assert!(!vault.paused, E_VAULT_PAUSED);
    assert!(proposal.vault == object::id(vault), E_WRONG_VAULT);
    assert!(proposal.status == STATUS_PENDING, E_PROPOSAL_NOT_PENDING);
    assert!(proposal.amount > 0, E_AMOUNT_ZERO);
    let sender = tx_context::sender(ctx);
    assert!(dynamic_field::exists(&vault.id, sender), E_NO_AGENT_GRANT);
    let grant: &AgentGrant = dynamic_field::borrow(&vault.id, sender);
    assert!(grant.enabled, E_AGENT_DISABLED);
    assert!(proposal.amount <= grant.per_tx_cap, E_EXCEEDS_AGENT_CAP);
    enforce_vault_limits(vault, proposal.amount, clock);
    let coin = coin::from_balance(vault.balance.split(proposal.amount), ctx);
    sui::transfer::public_transfer(coin, proposal.recipient);
    vault.spent_today = vault.spent_today + proposal.amount;
    proposal.status = STATUS_EXECUTED;
    event::emit(ProposalExecuted {
        vault_id: object::id(vault),
        proposal_id: object::id(proposal),
        recipient: proposal.recipient,
        amount: proposal.amount,
        executed_at: clock::timestamp_ms(clock),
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

fun enforce_vault_limits(vault: &mut Vault, amount: u64, clock: &Clock) {
    assert!(amount <= vault.per_tx_limit, E_EXCEEDS_PER_TX);
    let now = clock::timestamp_ms(clock);
    if (now >= vault.day_start && now - vault.day_start >= MS_PER_DAY) {
        vault.spent_today = 0;
        vault.day_start = now;
    };
    assert!(vault.spent_today + amount <= vault.daily_limit, E_EXCEEDS_DAILY);
    assert!(vault.balance.value() >= amount, E_INSUFFICIENT_BALANCE);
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
