#[test_only]
module citadel::vault_behavior_tests;

use citadel::citadel::{Self, Proposal, Vault};
use sui::clock;
use sui::coin::{Self, Coin};
use sui::sui::SUI;
use sui::test_scenario as ts;

const OWNER: address = @0xA11CE;
const AGENT: address = @0xB0B;
const RECIPIENT: address = @0xCAFE;
const SECOND_AGENT: address = @0xADD;
const DAY: u64 = 86_400_000;
const CREATED_AT: u64 = 10_000;

// Small integer amounts are MIST. The vault and grant both allow exactly 50
// per payment. The shared 100 limit makes one-unit boundaries easy to verify.
fun funded(): ts::Scenario {
    let mut s = ts::begin_with_context(ts::ctx_builder_from_sender(OWNER).set_clock_timestamp(CREATED_AT));
    citadel::create_vault(OWNER, clock::borrow(), s.ctx());
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::deposit(&mut vault, coin::mint_for_testing<SUI>(300, s.ctx()));
    citadel::set_limits(&mut vault, 50, 100, s.ctx());
    citadel::grant_agent(&mut vault, AGENT, 50, 100, clock::borrow(), s.ctx());
    ts::return_shared(vault);
    s
}

fun pending(): ts::Scenario {
    let mut s = funded();
    s.next_tx(AGENT);
    let mut vault = s.take_shared<Vault>();
    citadel::propose(&mut vault, RECIPIENT, 50, clock::borrow(), s.ctx());
    ts::return_shared(vault);
    s
}

fun pause(s: &mut ts::Scenario) {
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::set_paused(&mut vault, true, s.ctx());
    ts::return_shared(vault);
}

fun execute(s: &mut ts::Scenario, sender: address) {
    s.next_tx(sender);
    let mut vault = s.take_shared<Vault>();
    let mut proposal = s.take_shared<Proposal>();
    citadel::execute_proposal(&mut vault, &mut proposal, clock::borrow(), s.ctx());
    assert!(citadel::proposal_status(&proposal) == 1);
    ts::return_shared(proposal);
    ts::return_shared(vault);
}

fun withdraw(s: &mut ts::Scenario, amount: u64) {
    let mut vault = s.take_shared<Vault>();
    citadel::withdraw(&mut vault, amount, RECIPIENT, clock::borrow(), s.ctx());
    ts::return_shared(vault);
}

fun advance_clock(s: &mut ts::Scenario, ms: u64) {
    let next = s.ctx_builder().increment_clock_timestamp(ms);
    s.next_with_context(next);
}

#[test]
fun pending_request_records_details_without_reserving_funds() {
    let mut s = pending();
    s.next_tx(OWNER);
    let vault = s.take_shared<Vault>();
    let proposal = s.take_shared<Proposal>();
    assert!(citadel::proposal_vault(&proposal) == object::id(&vault));
    assert!(citadel::proposal_recipient(&proposal) == RECIPIENT);
    assert!(citadel::proposal_amount(&proposal) == 50);
    assert!(citadel::has_binding(&proposal));
    assert!(citadel::proposal_proposer(&proposal) == AGENT);
    assert!(citadel::proposal_nonce(&proposal) == 1);
    assert!(citadel::proposal_policy_revision(&proposal) == citadel::policy_revision(&vault));
    assert!(citadel::proposal_grant_revision(&proposal) == citadel::grant_revision(&vault, AGENT));
    assert!(citadel::grant_spent(&vault, AGENT) == 0);
    assert!(citadel::proposal_status(&proposal) == 0);
    assert!(citadel::nonce_counter(&vault) == 1);
    assert!(citadel::vault_balance(&vault) == 300);
    assert!(citadel::daily_spent(&vault) == 0);
    ts::return_shared(proposal);
    ts::return_shared(vault);
    s.end();
}

#[test]
fun owner_withdrawal_and_approved_proposal_share_the_vault_allowance() {
    let mut s = pending();
    s.next_tx(OWNER);
    withdraw(&mut s, 50);
    execute(&mut s, OWNER);
    s.next_tx(RECIPIENT);
    let vault = s.take_shared<Vault>();
    assert!(citadel::daily_spent(&vault) == citadel::daily_limit(&vault));
    assert!(citadel::vault_balance(&vault) == 200);
    assert!(citadel::grant_spent(&vault, AGENT) == 50);
    assert!(citadel::nonce_counter(&vault) == 1);
    assert!(s.ids_for_sender<Coin<SUI>>().length() == 2);
    let first = s.take_from_sender<Coin<SUI>>();
    let second = s.take_from_sender<Coin<SUI>>();
    assert!(coin::burn_for_testing(first) == 50);
    assert!(coin::burn_for_testing(second) == 50);
    ts::return_shared(vault);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun another_enabled_agent_cannot_execute_the_proposers_request() {
    let mut s = pending();
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::grant_agent(&mut vault, SECOND_AGENT, 50, 100, clock::borrow(), s.ctx());
    ts::return_shared(vault);
    execute(&mut s, SECOND_AGENT);
    s.end();
}

#[test]
fun paused_vault_accepts_deposits_and_owner_cancellation() {
    let mut s = pending();
    pause(&mut s);
    s.next_tx(RECIPIENT);
    let mut vault = s.take_shared<Vault>();
    citadel::deposit(&mut vault, coin::mint_for_testing<SUI>(25, s.ctx()));
    ts::return_shared(vault);
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    let mut proposal = s.take_shared<Proposal>();
    citadel::cancel_proposal(&mut vault, &mut proposal, s.ctx());
    assert!(citadel::is_paused(&vault));
    assert!(citadel::proposal_status(&proposal) == 2);
    assert!(citadel::vault_balance(&vault) == 325);
    assert!(citadel::daily_spent(&vault) == 0);
    ts::return_shared(proposal);
    ts::return_shared(vault);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_CHANGED)]
fun resuming_and_reenabling_cannot_revive_a_pending_request() {
    let mut s = pending();
    pause(&mut s);
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::toggle_agent(&mut vault, AGENT, false, s.ctx());
    assert!(citadel::has_agent(&vault, AGENT));
    ts::return_shared(vault);
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::set_paused(&mut vault, false, s.ctx());
    citadel::toggle_agent(&mut vault, AGENT, true, s.ctx());
    ts::return_shared(vault);
    execute(&mut s, OWNER);
    s.end();
}

#[test]
fun spending_period_resets_at_exact_boundary_on_next_spend() {
    let mut s = funded();
    // next_tx advances the clock by 1ms, so set an absolute time here.
    let before_reset = s.ctx_builder().set_clock_timestamp(CREATED_AT + DAY - 1);
    s.next_with_context(before_reset);
    withdraw(&mut s, 48);
    advance_clock(&mut s, 1);
    assert!(clock::borrow().timestamp_ms() == CREATED_AT + DAY);
    let mut vault = s.take_shared<Vault>();
    // A view does not advance the counter. The first outgoing payment does.
    assert!(citadel::daily_spent(&vault) == 48);
    citadel::withdraw(&mut vault, 3, RECIPIENT, clock::borrow(), s.ctx());
    assert!(citadel::daily_spent(&vault) == 3);
    assert!(citadel::vault_balance(&vault) == 249);
    ts::return_shared(vault);
    s.end();
}

#[test]
fun a_late_first_spend_anchors_the_next_period() {
    let mut s = funded();
    advance_clock(&mut s, DAY + 10);
    withdraw(&mut s, 7);
    advance_clock(&mut s, DAY - 1);
    withdraw(&mut s, 8);
    advance_clock(&mut s, 1);
    let mut vault = s.take_shared<Vault>();
    assert!(citadel::daily_spent(&vault) == 15);
    citadel::withdraw(&mut vault, 9, RECIPIENT, clock::borrow(), s.ctx());
    assert!(citadel::daily_spent(&vault) == 9);
    ts::return_shared(vault);
    s.end();
}

#[test]
fun audit_is_an_event_without_a_spend_or_proposal_transition() {
    let mut s = pending();
    s.next_tx(AGENT);
    let vault = s.take_shared<Vault>();
    citadel::record_audit(&vault, b"example", 1, clock::borrow(), s.ctx());
    ts::return_shared(vault);
    let effects = s.next_tx(OWNER);
    assert!(effects.num_user_events() == 1);
    let vault = s.take_shared<Vault>();
    let proposal = s.take_shared<Proposal>();
    assert!(citadel::proposal_status(&proposal) == 0);
    assert!(citadel::vault_balance(&vault) == 300);
    assert!(citadel::daily_spent(&vault) == 0);
    ts::return_shared(proposal);
    ts::return_shared(vault);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AMOUNT_ZERO)]
fun deposit_must_be_positive() {
    let mut s = funded();
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::deposit(&mut vault, coin::mint_for_testing<SUI>(0, s.ctx()));
    ts::return_shared(vault);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun agent_cannot_use_owner_withdrawal() {
    let mut s = funded();
    s.next_tx(AGENT);
    withdraw(&mut s, 1);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun cancellation_is_reserved_for_the_owner() {
    let mut s = pending();
    s.next_tx(AGENT);
    let mut vault = s.take_shared<Vault>();
    let mut proposal = s.take_shared<Proposal>();
    citadel::cancel_proposal(&mut vault, &mut proposal, s.ctx());
    ts::return_shared(proposal);
    ts::return_shared(vault);
    s.end();
}

#[test]
fun owner_uses_no_agent_grant_to_execute() {
    let mut s = pending();
    execute(&mut s, OWNER);
    s.next_tx(RECIPIENT);
    let vault = s.take_shared<Vault>();
    assert!(!citadel::has_agent(&vault, OWNER));
    assert!(citadel::grant_spent(&vault, AGENT) == 50);
    assert!(coin::burn_for_testing(s.take_from_sender<Coin<SUI>>()) == 50);
    ts::return_shared(vault);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DISABLED)]
fun execution_checks_the_current_enabled_flag() {
    let mut s = pending();
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::toggle_agent(&mut vault, AGENT, false, s.ctx());
    ts::return_shared(vault);
    execute(&mut s, OWNER);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_CHANGED)]
fun execution_rejects_a_replacement_grant_with_a_lower_cap() {
    let mut s = pending();
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::revoke_agent(&mut vault, AGENT, s.ctx());
    citadel::grant_agent(&mut vault, AGENT, 49, 100, clock::borrow(), s.ctx());
    ts::return_shared(vault);
    execute(&mut s, OWNER);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_EXCEEDS_PER_TX)]
fun execution_checks_updated_vault_limits() {
    let mut s = pending();
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::set_limits(&mut vault, 49, 100, s.ctx());
    ts::return_shared(vault);
    execute(&mut s, OWNER);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_EXCEEDS_DAILY)]
fun execution_counts_the_owners_prior_withdrawal() {
    let mut s = pending();
    s.next_tx(OWNER);
    withdraw(&mut s, 50);
    s.next_tx(OWNER);
    withdraw(&mut s, 1);
    execute(&mut s, OWNER);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_INSUFFICIENT_BALANCE)]
fun vault_balance_is_checked_separately_from_spending_limits() {
    let mut s = funded();
    s.next_tx(OWNER);
    let mut vault = s.take_shared<Vault>();
    citadel::set_limits(&mut vault, 400, 400, s.ctx());
    citadel::withdraw(&mut vault, 301, RECIPIENT, clock::borrow(), s.ctx());
    ts::return_shared(vault);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_VAULT_PAUSED)]
fun pause_stops_owner_withdrawals() {
    let mut s = funded();
    pause(&mut s);
    s.next_tx(OWNER);
    withdraw(&mut s, 1);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_VAULT_PAUSED)]
fun pause_stops_previously_pending_execution() {
    let mut s = pending();
    pause(&mut s);
    execute(&mut s, OWNER);
    s.end();
}
