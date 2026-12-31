#[test_only]
module citadel::citadel_tests;

use sui::clock;
use sui::coin;
use sui::sui::SUI;
use sui::test_scenario as ts;
use citadel::citadel;

const OWNER: address = @0xA11CE;
const AGENT: address = @0xB0B;
const RECIPIENT: address = @0xCAFE;
const OTHER: address = @0xDEAD;
const MS_PER_DAY: u64 = 86_400_000;

fun create_vault_tx(scenario: &mut ts::Scenario, owner: address) {
    ts::next_tx(scenario, owner);
    let c = clock::borrow();
    citadel::create_vault(owner, c, scenario.ctx());
}

fun setup_funded_vault(scenario: &mut ts::Scenario, amount: u64) {
    create_vault_tx(scenario, OWNER);
    ts::next_tx(scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let coin = coin::mint_for_testing<SUI>(amount, scenario.ctx());
        citadel::deposit(&mut vault, coin);
        let c = clock::borrow();
        citadel::grant_agent(&mut vault, AGENT, 500_000_000, 1_000_000_000, c, scenario.ctx());
        ts::return_shared(vault);
    };
}

#[test]
fun owner_creates_and_deposits() {
    let mut scenario = ts::begin(OWNER);
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let coin = coin::mint_for_testing<SUI>(5_000_000_000, scenario.ctx());
        citadel::deposit(&mut vault, coin);
        assert!(citadel::vault_balance(&vault) == 5_000_000_000, 0);
        assert!(citadel::vault_owner(&vault) == OWNER, 1);
        assert!(!citadel::is_paused(&vault), 2);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
fun owner_grants_agent() {
    let mut scenario = ts::begin(OWNER);
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        citadel::grant_agent(&mut vault, AGENT, 500_000_000, 1_000_000_000, c, scenario.ctx());
        assert!(citadel::has_agent(&vault, AGENT), 0);
        assert!(!citadel::has_agent(&vault, OTHER), 1);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun non_owner_cannot_grant() {
    let mut scenario = ts::begin(OWNER);
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, OTHER);
    let mut vault = scenario.take_shared<citadel::Vault>();
    let c = clock::borrow();
    citadel::grant_agent(&mut vault, AGENT, 500_000_000, 1_000_000_000, c, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NOT_OWNER)]
fun non_owner_cannot_pause() {
    let mut scenario = ts::begin(OWNER);
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, OTHER);
    let mut vault = scenario.take_shared<citadel::Vault>();
    citadel::set_paused(&mut vault, true, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NO_AGENT_GRANT)]
fun ungranted_agent_cannot_propose() {
    let mut scenario = ts::begin(OWNER);
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, AGENT);
    let mut vault = scenario.take_shared<citadel::Vault>();
    let c = clock::borrow();
    citadel::propose(&mut vault, RECIPIENT, 100_000_000, c, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_VAULT_PAUSED)]
fun paused_vault_blocks_proposal() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        citadel::set_paused(&mut vault, true, scenario.ctx());
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, AGENT);
    let mut vault = scenario.take_shared<citadel::Vault>();
    let c = clock::borrow();
    citadel::propose(&mut vault, RECIPIENT, 100_000_000, c, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_EXCEEDS_AGENT_CAP)]
fun agent_cap_is_enforced() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, AGENT);
    let mut vault = scenario.take_shared<citadel::Vault>();
    let c = clock::borrow();
    citadel::propose(&mut vault, RECIPIENT, 600_000_000, c, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_AGENT_DISABLED)]
fun disabled_agent_cannot_propose() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        citadel::toggle_agent(&mut vault, AGENT, false, scenario.ctx());
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, AGENT);
    let mut vault = scenario.take_shared<citadel::Vault>();
    let c = clock::borrow();
    citadel::propose(&mut vault, RECIPIENT, 100_000_000, c, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_NO_AGENT_GRANT)]
fun revoked_agent_cannot_propose() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        citadel::revoke_agent(&mut vault, AGENT, scenario.ctx());
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, AGENT);
    let mut vault = scenario.take_shared<citadel::Vault>();
    let c = clock::borrow();
    citadel::propose(&mut vault, RECIPIENT, 100_000_000, c, scenario.ctx());
    ts::return_shared(vault);
    scenario.end();
}

#[test]
fun agent_proposes_and_owner_executes_within_cap() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, AGENT);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        citadel::propose(&mut vault, RECIPIENT, 250_000_000, c, scenario.ctx());
        assert!(citadel::nonce_counter(&vault) == 1, 0);
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let mut proposal = scenario.take_shared<citadel::Proposal>();
        let c = clock::borrow();
        citadel::execute_proposal(&mut vault, &mut proposal, c, scenario.ctx());
        assert!(citadel::proposal_status(&proposal) == 1, 1);
        assert!(citadel::vault_balance(&vault) == 1_750_000_000, 2);
        assert!(citadel::daily_spent(&vault) == 250_000_000, 3);
        assert!(citadel::grant_spent(&vault, AGENT) == 250_000_000, 4);
        ts::return_shared(proposal);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_PROPOSAL_NOT_PENDING)]
fun replay_execute_proposal_is_blocked() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, AGENT);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        citadel::propose(&mut vault, RECIPIENT, 250_000_000, c, scenario.ctx());
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let mut proposal = scenario.take_shared<citadel::Proposal>();
        let c = clock::borrow();
        citadel::execute_proposal(&mut vault, &mut proposal, c, scenario.ctx());
        citadel::execute_proposal(&mut vault, &mut proposal, c, scenario.ctx());
        ts::return_shared(proposal);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_PROPOSAL_NOT_PENDING)]
fun cancelled_proposal_cannot_execute() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 2_000_000_000);
    ts::next_tx(&mut scenario, AGENT);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        citadel::propose(&mut vault, RECIPIENT, 250_000_000, c, scenario.ctx());
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let mut proposal = scenario.take_shared<citadel::Proposal>();
        citadel::cancel_proposal(&mut vault, &mut proposal, scenario.ctx());
        assert!(citadel::proposal_status(&proposal) == 2, 0);
        ts::return_shared(proposal);
        ts::return_shared(vault);
    };
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let mut proposal = scenario.take_shared<citadel::Proposal>();
        let c = clock::borrow();
        citadel::execute_proposal(&mut vault, &mut proposal, c, scenario.ctx());
        ts::return_shared(proposal);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_WRONG_VAULT)]
fun cross_vault_proposal_execution_is_blocked() {
    let mut scenario = ts::begin(OWNER);
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, OWNER);
    let vault_a_id = {
        let mut vault_a = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        let coin = coin::mint_for_testing<SUI>(2_000_000_000, scenario.ctx());
        citadel::deposit(&mut vault_a, coin);
        citadel::grant_agent(&mut vault_a, AGENT, 500_000_000, 1_000_000_000, c, scenario.ctx());
        let id = object::id(&vault_a);
        ts::return_shared(vault_a);
        id
    };
    create_vault_tx(&mut scenario, OWNER);
    ts::next_tx(&mut scenario, OWNER);
    let vault_b_id = {
        let vault_a = scenario.take_shared_by_id<citadel::Vault>(vault_a_id);
        let mut vault_b = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        let coin = coin::mint_for_testing<SUI>(2_000_000_000, scenario.ctx());
        citadel::deposit(&mut vault_b, coin);
        citadel::grant_agent(&mut vault_b, AGENT, 500_000_000, 1_000_000_000, c, scenario.ctx());
        let id = object::id(&vault_b);
        ts::return_shared(vault_b);
        ts::return_shared(vault_a);
        id
    };
    ts::next_tx(&mut scenario, AGENT);
    {
        let mut vault_a = scenario.take_shared_by_id<citadel::Vault>(vault_a_id);
        let c = clock::borrow();
        citadel::propose(&mut vault_a, RECIPIENT, 100_000_000, c, scenario.ctx());
        ts::return_shared(vault_a);
    };
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault_b = scenario.take_shared_by_id<citadel::Vault>(vault_b_id);
        let mut proposal = scenario.take_shared<citadel::Proposal>();
        let c = clock::borrow();
        citadel::execute_proposal(&mut vault_b, &mut proposal, c, scenario.ctx());
        ts::return_shared(proposal);
        ts::return_shared(vault_b);
    };
    scenario.end();
}

#[test]
fun daily_limit_rolls_over_after_24h() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 5_000_000_000);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        citadel::set_limits(&mut vault, 1_000_000_000, 1_000_000_000, scenario.ctx());
        let c = clock::borrow();
        citadel::withdraw(&mut vault, 1_000_000_000, RECIPIENT, c, scenario.ctx());
        assert!(citadel::daily_spent(&vault) == 1_000_000_000, 0);
        ts::return_shared(vault);
    };
    let builder = scenario.ctx_builder().increment_clock_timestamp(MS_PER_DAY + 1);
    scenario.next_with_context(builder);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        citadel::withdraw(&mut vault, 1_000_000_000, RECIPIENT, c, scenario.ctx());
        assert!(citadel::vault_balance(&vault) == 3_000_000_000, 1);
        assert!(citadel::daily_spent(&vault) == 1_000_000_000, 2);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = citadel::E_EXCEEDS_DAILY)]
fun daily_limit_blocks_over_spend() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 5_000_000_000);
    ts::next_tx(&mut scenario, OWNER);
    {
        let mut vault = scenario.take_shared<citadel::Vault>();
        citadel::set_limits(&mut vault, 1_000_000_000, 1_200_000_000, scenario.ctx());
        let c = clock::borrow();
        citadel::withdraw(&mut vault, 800_000_000, RECIPIENT, c, scenario.ctx());
        citadel::withdraw(&mut vault, 500_000_000, RECIPIENT, c, scenario.ctx());
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
fun owner_records_audit_attestation() {
    let mut scenario = ts::begin(OWNER);
    setup_funded_vault(&mut scenario, 1_000_000_000);
    ts::next_tx(&mut scenario, OWNER);
    {
        let vault = scenario.take_shared<citadel::Vault>();
        let c = clock::borrow();
        citadel::record_audit(&vault, b"deadbeef01234567", 1, c, scenario.ctx());
        ts::return_shared(vault);
    };
    scenario.end();
}
