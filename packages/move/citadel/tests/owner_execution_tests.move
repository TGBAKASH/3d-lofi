#[test_only]
module citadel::owner_execution_tests;

use citadel::citadel::{Self, Proposal, Vault};
use std::bcs;
use sui::clock;
use sui::coin::{Self, Coin};
use sui::sui::SUI;
use sui::test_scenario as ts;

const OWNER: address = @0xAAD;
const AGENT: address = @0xB0B;
const OTHER_AGENT: address = @0xACC;
const DEST: address = @0xCAFE;
const SECOND_DEST: address = @0xCE;
const STRANGER: address = @0xBAD;
const START: u64 = 9_000_000;
const DAY: u64 = 86_400_000;
const LIFETIME: u64 = 900_000;
const MAX: u64 = 18_446_744_073_709_551_615;

// All amounts are MIST. A grant authorizes a 50 MIST proposal and up to 75
// MIST of approved spend. Shared limits allow independent per-grant checks.
fun setup(): ts::Scenario {
    let mut s = ts::begin_with_context(ts::ctx_builder_from_sender(OWNER).set_clock_timestamp(START));
    citadel::create_vault(OWNER, clock::borrow(), s.ctx());
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::set_limits(&mut v, 100, 200, s.ctx());
    citadel::deposit(&mut v, coin::mint_for_testing<SUI>(500, s.ctx()));
    citadel::grant_agent(&mut v, AGENT, 50, 75, clock::borrow(), s.ctx());
    citadel::grant_agent(&mut v, OTHER_AGENT, 50, 75, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s
}

fun request(s: &mut ts::Scenario, agent: address, to: address, amount: u64): ID {
    s.next_tx(agent);
    let mut v = s.take_shared<Vault>();
    citadel::propose(&mut v, to, amount, clock::borrow(), s.ctx());
    let nonce = citadel::nonce_counter(&v);
    ts::return_shared(v);
    let emitted = s.next_tx(OWNER);
    assert!(emitted.num_user_events() == 2);
    let p = s.take_shared<Proposal>();
    assert!(citadel::proposal_nonce(&p) == nonce);
    assert!(citadel::proposal_proposer(&p) == agent);
    assert!(citadel::proposal_recipient(&p) == to);
    assert!(citadel::proposal_amount(&p) == amount);
    let id = object::id(&p);
    ts::return_shared(p);
    id
}

fun execute(s: &mut ts::Scenario, id: ID) {
    let mut v = s.take_shared<Vault>();
    let mut p = s.take_shared_by_id<Proposal>(id);
    citadel::execute_proposal(&mut v, &mut p, clock::borrow(), s.ctx());
    assert!(citadel::proposal_status(&p) == 1);
    ts::return_shared(p);
    ts::return_shared(v);
}

fun owner_executes(s: &mut ts::Scenario, id: ID) {
    s.next_tx(OWNER);
    execute(s, id);
}

fun at(s: &mut ts::Scenario, instant: u64) {
    let next = s.ctx_builder().set_clock_timestamp(instant);
    s.next_with_context(next);
    assert!(clock::borrow().timestamp_ms() == instant);
}

fun replace_grant(s: &mut ts::Scenario, per_tx: u64, daily: u64) {
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    let previous = citadel::grant_revision(&v, AGENT);
    let spent = citadel::grant_spent(&v, AGENT);
    citadel::revoke_agent(&mut v, AGENT, s.ctx());
    assert!(!citadel::has_agent(&v, AGENT));
    assert!(citadel::grant_expires_at(&v, AGENT) == 0);
    assert!(citadel::grant_revision(&v, AGENT) == previous + 1);
    citadel::grant_agent(&mut v, AGENT, per_tx, daily, clock::borrow(), s.ctx());
    assert!(citadel::grant_revision(&v, AGENT) == previous + 2);
    assert!(citadel::grant_spent(&v, AGENT) == spent);
    ts::return_shared(v);
}

fun short_grant(s: &mut ts::Scenario, until: u64) {
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::revoke_agent(&mut v, AGENT, s.ctx());
    citadel::grant_agent_until(&mut v, AGENT, 50, 75, until, clock::borrow(), s.ctx());
    assert!(citadel::grant_expires_at(&v, AGENT) == until);
    ts::return_shared(v);
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun proposer_cannot_execute_own_proposal() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 25);
    s.next_tx(AGENT);
    execute(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun stranger_cannot_execute_another_agents_proposal() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 25);
    s.next_tx(STRANGER);
    execute(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_OWNER_AS_AGENT)]
fun cannot_issue_a_dual_role_grant() {
    let mut s = setup();
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::grant_agent(&mut v, OWNER, 10, 20, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
fun authorization_selects_the_exact_object_and_preserves_every_other_pending_request() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 41);
    let b = request(&mut s, OTHER_AGENT, SECOND_DEST, 29);
    assert!(a != b);
    owner_executes(&mut s, b);
    let events = s.next_tx(SECOND_DEST);
    assert!(events.num_user_events() == 2);
    let v = s.take_shared<Vault>();
    let pending = s.take_shared_by_id<Proposal>(a);
    let paid = s.take_shared_by_id<Proposal>(b);
    assert!(citadel::proposal_status(&pending) == 0);
    assert!(citadel::proposal_status(&paid) == 1);
    assert!(citadel::proposal_nonce(&pending) == 1);
    assert!(citadel::proposal_nonce(&paid) == 2);
    assert!(citadel::proposal_recipient(&paid) == SECOND_DEST);
    assert!(citadel::grant_spent(&v, AGENT) == 0);
    assert!(citadel::grant_spent(&v, OTHER_AGENT) == 29);
    assert!(citadel::daily_spent(&v) == 29);
    assert!(citadel::vault_balance(&v) == 471);
    assert!(coin::burn_for_testing(s.take_from_sender<Coin<SUI>>()) == 29);
    ts::return_shared(v);
    ts::return_shared(pending);
    ts::return_shared(paid);
    s.next_tx(DEST);
    assert!(s.ids_for_sender<Coin<SUI>>().is_empty());
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_PROPOSAL_NOT_PENDING)]
fun execution_replay_in_a_later_transaction_is_blocked() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 10);
    owner_executes(&mut s, id);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_PROPOSAL_NOT_PENDING)]
fun an_executed_object_cannot_be_cancelled_or_reset() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 10);
    owner_executes(&mut s, id);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    let mut p = s.take_shared_by_id<Proposal>(id);
    citadel::cancel_proposal(&mut v, &mut p, s.ctx());
    ts::return_shared(p);
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NO_AGENT_GRANT)]
fun revocation_prevents_execution_even_with_a_second_valid_grant() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 50);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::revoke_agent(&mut v, AGENT, s.ctx());
    assert!(citadel::has_agent(&v, OTHER_AGENT));
    ts::return_shared(v);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_CHANGED)]
fun identical_regrant_cannot_revive_the_original_pending_object() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 50);
    replace_grant(&mut s, 50, 75);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_CHANGED)]
fun disabling_then_enabling_invalidates_without_extending_the_grant() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 50);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    let expiry = citadel::grant_expires_at(&v, AGENT);
    citadel::toggle_agent(&mut v, AGENT, false, s.ctx());
    citadel::toggle_agent(&mut v, AGENT, true, s.ctx());
    assert!(citadel::grant_revision(&v, AGENT) == 3);
    assert!(citadel::grant_expires_at(&v, AGENT) == expiry);
    ts::return_shared(v);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_POLICY_CHANGED)]
fun pause_and_resume_retire_prior_requests() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 1);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    let rev = citadel::policy_revision(&v);
    citadel::set_paused(&mut v, true, s.ctx());
    citadel::set_paused(&mut v, false, s.ctx());
    assert!(citadel::policy_revision(&v) == rev + 2);
    ts::return_shared(v);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_POLICY_CHANGED)]
fun restoring_limits_cannot_revive_prior_requests() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 1);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::set_limits(&mut v, 80, 120, s.ctx());
    citadel::set_limits(&mut v, 100, 200, s.ctx());
    ts::return_shared(v);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
fun fresh_requests_work_after_restoration_and_no_op_writes_preserve_revisions() {
    let mut s = setup();
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::set_paused(&mut v, true, s.ctx());
    citadel::set_paused(&mut v, false, s.ctx());
    citadel::toggle_agent(&mut v, AGENT, false, s.ctx());
    citadel::toggle_agent(&mut v, AGENT, true, s.ctx());
    ts::return_shared(v);
    let id = request(&mut s, AGENT, DEST, 1);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::set_limits(&mut v, 100, 200, s.ctx());
    citadel::set_paused(&mut v, false, s.ctx());
    citadel::toggle_agent(&mut v, AGENT, true, s.ctx());
    ts::return_shared(v);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
fun independent_grant_limits_are_inclusive_and_share_the_vault_counter() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    let b = request(&mut s, AGENT, DEST, 25);
    let c = request(&mut s, OTHER_AGENT, DEST, 50);
    owner_executes(&mut s, a);
    owner_executes(&mut s, b);
    owner_executes(&mut s, c);
    s.next_tx(OWNER);
    let v = s.take_shared<Vault>();
    assert!(citadel::grant_spent(&v, AGENT) == 75);
    assert!(citadel::grant_spent(&v, OTHER_AGENT) == 50);
    assert!(citadel::daily_spent(&v) == 125);
    assert!(citadel::vault_balance(&v) == 375);
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DAILY_CAP)]
fun multiple_pending_requests_cannot_overspend_a_single_grant() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    let b = request(&mut s, AGENT, DEST, 26);
    owner_executes(&mut s, a);
    owner_executes(&mut s, b);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DAILY_CAP)]
fun a_new_request_checks_already_approved_grant_spend() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, a);
    let _b = request(&mut s, AGENT, DEST, 26);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DAILY_CAP)]
fun regrant_does_not_refresh_the_same_period_allowance() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, a);
    replace_grant(&mut s, 50, 75);
    let _b = request(&mut s, AGENT, DEST, 26);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DAILY_CAP)]
fun shrinking_a_grant_below_existing_spend_cannot_underflow() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, a);
    replace_grant(&mut s, 24, 24);
    let _b = request(&mut s, AGENT, DEST, 1);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_EXCEEDS_AGENT_CAP)]
fun replacement_per_payment_cap_applies_to_new_requests() {
    let mut s = setup();
    replace_grant(&mut s, 49, 75);
    let _id = request(&mut s, AGENT, DEST, 50);
    s.end();
}

#[test]
fun period_boundary_resets_a_pending_requests_agent_spend_on_owner_execution() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, a);
    s.next_tx(OWNER);
    at(&mut s, START + DAY - 4);
    let b = request(&mut s, AGENT, DEST, 24);
    at(&mut s, START + DAY);
    execute(&mut s, b);
    s.next_tx(OWNER);
    let v = s.take_shared<Vault>();
    assert!(citadel::daily_spent(&v) == 24);
    assert!(citadel::grant_spent(&v, AGENT) == 24);
    assert!(citadel::vault_balance(&v) == 426);
    ts::return_shared(v);
    s.end();
}

#[test]
fun an_owner_withdrawal_starts_the_new_shared_period_for_all_agents() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, a);
    s.next_tx(OWNER);
    at(&mut s, START + DAY + 50);
    let mut v = s.take_shared<Vault>();
    assert!(citadel::grant_spent(&v, AGENT) == 50);
    citadel::withdraw(&mut v, 5, DEST, clock::borrow(), s.ctx());
    assert!(citadel::grant_spent(&v, AGENT) == 0);
    ts::return_shared(v);
    let b = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, b);
    s.next_tx(OWNER);
    let v = s.take_shared<Vault>();
    assert!(citadel::daily_spent(&v) == 55);
    assert!(citadel::grant_spent(&v, AGENT) == 50);
    ts::return_shared(v);
    s.end();
}

#[test]
fun a_proposal_at_rollover_does_not_advance_counters_or_reserve_spend() {
    let mut s = setup();
    let a = request(&mut s, AGENT, DEST, 50);
    owner_executes(&mut s, a);
    s.next_tx(OWNER);
    at(&mut s, START + DAY);
    let b = request(&mut s, AGENT, DEST, 50);
    s.next_tx(OWNER);
    let v = s.take_shared<Vault>();
    assert!(citadel::daily_spent(&v) == 50);
    assert!(citadel::grant_spent(&v, AGENT) == 50);
    assert!(citadel::vault_balance(&v) == 450);
    ts::return_shared(v);
    owner_executes(&mut s, b);
    s.end();
}

#[test]
fun proposal_expires_after_fifteen_minutes_and_works_one_millisecond_before() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 1);
    s.next_tx(OWNER);
    let p = s.take_shared_by_id<Proposal>(id);
    let expiry = citadel::proposal_expires_at(&p);
    assert!(expiry == citadel::proposal_created_at(&p) + LIFETIME);
    ts::return_shared(p);
    at(&mut s, expiry - 1);
    execute(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_PROPOSAL_EXPIRED)]
fun exact_proposal_deadline_blocks_execution() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 1);
    s.next_tx(OWNER);
    let p = s.take_shared_by_id<Proposal>(id);
    let expiry = citadel::proposal_expires_at(&p);
    ts::return_shared(p);
    at(&mut s, expiry);
    execute(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_EXPIRED)]
fun exact_grant_deadline_clamps_the_proposal_and_blocks_execution() {
    let mut s = setup();
    let deadline = START + 100;
    short_grant(&mut s, deadline);
    let id = request(&mut s, AGENT, DEST, 1);
    s.next_tx(OWNER);
    let p = s.take_shared_by_id<Proposal>(id);
    assert!(citadel::proposal_expires_at(&p) == deadline);
    ts::return_shared(p);
    at(&mut s, deadline);
    execute(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_EXPIRED)]
fun default_grant_lasts_thirty_days_and_cannot_make_late_proposals() {
    let mut s = setup();
    s.next_tx(AGENT);
    let v = s.take_shared<Vault>();
    let expiry = citadel::grant_expires_at(&v, AGENT);
    assert!(expiry == START + 1 + 30 * DAY);
    ts::return_shared(v);
    at(&mut s, expiry);
    let mut v = s.take_shared<Vault>();
    citadel::propose(&mut v, DEST, 1, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_INVALID_GRANT)]
fun already_expired_grant_is_invalid() {
    let mut s = setup();
    short_grant(&mut s, START);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_INVALID_GRANT)]
fun grant_cannot_exceed_thirty_days() {
    let mut s = setup();
    short_grant(&mut s, START + 31 * DAY);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DISABLED)]
fun disabled_agents_cannot_write_new_attestations() {
    let mut s = setup();
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::toggle_agent(&mut v, AGENT, false, s.ctx());
    ts::return_shared(v);
    s.next_tx(AGENT);
    let v = s.take_shared<Vault>();
    citadel::record_audit(&v, b"sample", 0, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
fun owner_can_cancel_expired_proposals_and_audit_even_when_paused() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 50);
    s.next_tx(OWNER);
    at(&mut s, START + DAY);
    let mut v = s.take_shared<Vault>();
    let mut p = s.take_shared_by_id<Proposal>(id);
    citadel::set_paused(&mut v, true, s.ctx());
    citadel::record_audit(&v, b"cancel", 2, clock::borrow(), s.ctx());
    citadel::cancel_proposal(&mut v, &mut p, s.ctx());
    assert!(citadel::proposal_status(&p) == 2);
    assert!(citadel::daily_spent(&v) == 0);
    ts::return_shared(p);
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_MISSING_BINDING)]
fun unbound_legacy_proposals_cannot_be_executed() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 50);
    s.next_tx(OWNER);
    let mut p = s.take_shared_by_id<Proposal>(id);
    citadel::legacy_proposal_for_testing(&mut p);
    assert!(!citadel::has_binding(&p));
    ts::return_shared(p);
    owner_executes(&mut s, id);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_MISSING_BINDING)]
fun a_legacy_address_field_cannot_stand_in_for_grant_state() {
    let mut s = setup();
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::legacy_grant_for_testing(&mut v, AGENT);
    assert!(citadel::has_agent(&v, AGENT));
    ts::return_shared(v);
    let _id = request(&mut s, AGENT, DEST, 1);
    s.end();
}

#[test]
fun older_grants_can_be_revoked_and_unbound_requests_cancelled() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 50);
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    let mut p = s.take_shared_by_id<Proposal>(id);
    citadel::legacy_proposal_for_testing(&mut p);
    citadel::legacy_grant_for_testing(&mut v, AGENT);
    citadel::revoke_agent(&mut v, AGENT, s.ctx());
    citadel::cancel_proposal(&mut v, &mut p, s.ctx());
    assert!(citadel::proposal_status(&p) == 2);
    assert!(!citadel::has_agent(&v, AGENT));
    ts::return_shared(v);
    ts::return_shared(p);
    s.end();
}

#[test]
fun existing_vault_proposal_and_grant_bcs_layouts_are_unchanged() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 37);
    s.next_tx(OWNER);
    let v = s.take_shared<Vault>();
    let p = s.take_shared_by_id<Proposal>(id);
    let (owner, agent, start, recipient) = (OWNER, AGENT, START, DEST);
    let mut vault = bcs::to_bytes(&object::id(&v));
    vault.append(bcs::to_bytes(&owner));
    vault.append(bcs::to_bytes(&false));
    vault.append(bcs::to_bytes(&100u64));
    vault.append(bcs::to_bytes(&200u64));
    vault.append(bcs::to_bytes(&0u64));
    vault.append(bcs::to_bytes(&start));
    vault.append(bcs::to_bytes(&1u64));
    vault.append(bcs::to_bytes(&500u64));
    assert!(vault.length() == 113 && vault == bcs::to_bytes(&v));
    let mut grant = bcs::to_bytes(&agent);
    grant.append(bcs::to_bytes(&true));
    grant.append(bcs::to_bytes(&50u64));
    grant.append(bcs::to_bytes(&75u64));
    grant.append(bcs::to_bytes(&(START + 1)));
    assert!(grant.length() == 57 && grant == citadel::grant_bytes_for_testing(&v, AGENT));
    let mut proposal = bcs::to_bytes(&id);
    proposal.append(bcs::to_bytes(&object::id(&v)));
    proposal.append(bcs::to_bytes(&recipient));
    proposal.append(bcs::to_bytes(&37u64));
    proposal.append(bcs::to_bytes(&0u8));
    proposal.append(bcs::to_bytes(&citadel::proposal_created_at(&p)));
    proposal.append(bcs::to_bytes(&1u64));
    assert!(proposal.length() == 121 && proposal == bcs::to_bytes(&p));
    ts::return_shared(v);
    ts::return_shared(p);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_EXCEEDS_DAILY)]
fun maximum_u64_plus_one_is_rejected_without_arithmetic_overflow() {
    let mut s = ts::begin(OWNER);
    citadel::create_vault(OWNER, clock::borrow(), s.ctx());
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::deposit(&mut v, coin::mint_for_testing<SUI>(MAX, s.ctx()));
    citadel::set_limits(&mut v, MAX, MAX, s.ctx());
    citadel::withdraw(&mut v, MAX, DEST, clock::borrow(), s.ctx());
    citadel::deposit(&mut v, coin::mint_for_testing<SUI>(1, s.ctx()));
    citadel::withdraw(&mut v, 1, DEST, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun custom_expiration_does_not_relax_the_grant_owner_check() {
    let mut s = setup();
    s.next_tx(AGENT);
    let mut v = s.take_shared<Vault>();
    citadel::grant_agent_until(&mut v, STRANGER, 5, 20, START + DAY, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_EXISTS)]
fun existing_grant_cannot_be_replaced_by_a_second_addition() {
    let mut s = setup();
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::grant_agent(&mut v, AGENT, 100, 200, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_WRONG_VAULT)]
fun ownership_of_both_vaults_does_not_authorize_cross_vault_cancellation() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 10);
    s.next_tx(OWNER);
    let first = s.take_shared<Vault>();
    let first_id = object::id(&first);
    ts::return_shared(first);
    citadel::create_vault(OWNER, clock::borrow(), s.ctx());
    s.next_tx(OWNER);
    let first = s.take_shared_by_id<Vault>(first_id);
    let mut second = s.take_shared<Vault>();
    let mut p = s.take_shared_by_id<Proposal>(id);
    assert!(citadel::vault_owner(&first) == citadel::vault_owner(&second));
    assert!(object::id(&first) != object::id(&second));
    citadel::cancel_proposal(&mut second, &mut p, s.ctx());
    ts::return_shared(first);
    ts::return_shared(second);
    ts::return_shared(p);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_VAULT_PAUSED)]
fun pause_stops_agent_attestations() {
    let mut s = setup();
    s.next_tx(OWNER);
    let mut v = s.take_shared<Vault>();
    citadel::set_paused(&mut v, true, s.ctx());
    ts::return_shared(v);
    s.next_tx(AGENT);
    let v = s.take_shared<Vault>();
    citadel::record_audit(&v, b"paused", 1, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_GRANT_EXPIRED)]
fun expired_agents_cannot_write_attestations() {
    let mut s = setup();
    short_grant(&mut s, START + 100);
    s.next_tx(AGENT);
    at(&mut s, START + 100);
    let v = s.take_shared<Vault>();
    citadel::record_audit(&v, b"expired", 1, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun an_agent_audit_decision_cannot_authorize_execution() {
    let mut s = setup();
    let id = request(&mut s, AGENT, DEST, 10);
    s.next_tx(AGENT);
    let v = s.take_shared<Vault>();
    citadel::record_audit(&v, b"decision", 1, clock::borrow(), s.ctx());
    ts::return_shared(v);
    s.next_tx(AGENT);
    execute(&mut s, id);
    s.end();
}
