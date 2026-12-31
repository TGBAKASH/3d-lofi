# How the local SUI vault works

**Only the vault owner can execute an agent's proposal in the [local Move source](../packages/move/citadel/sources/citadel.move).** This change has not been published. The [historical Testnet receipts](DEPLOYMENT.md) identify an earlier package. Treat grants on that package as potentially permitting independent agent execution. The local owner check, deadlines, revision binding and per-agent accounting provide no protection on an earlier package.

The module uses Sui's transaction sender to authenticate the vault owner. It cannot identify a human behind a signing key, verify that a particular wallet prompt was displayed or tell who controls a second address. The owner must retain exclusive control of that account and review the full transaction, including every command. No signer or private key belongs in an agent.

## Who can do what

| Operation | Caller and conditions | Effect |
| --- | --- | --- |
| Create a vault | The caller supplies the owner's address | Shares an empty SUI vault with a 1 SUI per-payment limit and a 2 SUI period limit. |
| Deposit | Anyone with a positive SUI coin, including while paused | Adds funds. A deposit leaves spending history unchanged. |
| Manage the vault | The owner | Changes limits, pause state and grants. An owner cannot grant the agent role to the same address. |
| Withdraw | The owner while active | Pays a specified recipient directly, subject to balance and vault limits. No grant is required or charged. |
| Propose | An enabled, unexpired agent on an active vault | Checks amount, balance, shared limits and grant limits. Creates a distinct pending proposal and increments the nonce. No funds or allowance are reserved. |
| Execute | Only the owner of the matching active vault | Rechecks the exact pending object, time limits, policy, original proposer and grant, both budgets and balance. Pays only the recorded recipient and marks the object executed. |
| Cancel | The matching owner, including while paused | Marks the proposal cancelled even if it has expired or its grant is gone. Cancelled and executed states are final. |
| Record an audit event | The owner, or an enabled and unexpired agent while active | Emits the supplied fingerprint, decision code and caller. This attestation grants no approvals and changes no balances or proposal state. |

## What the owner authorizes

1. The owner calls `grant_agent` for the default 30-day term, or `grant_agent_until` with an absolute millisecond deadline at most 30 days ahead. Both caps must be positive MIST. A grant cannot overwrite an existing grant. The owner must revoke the old grant first.
2. The agent calls `propose` with the vault, beneficiary and exact MIST amount. The resulting shared object has a unique ID, vault ID, recipient, amount, creation time and nonce. A separate binding under that object records the proposer, grant revision, vault policy revision and expiration. The deadline is the earlier of 15 minutes after creation and the grant deadline. At the exact deadline the request is ineligible.
3. The owner's transaction calls `execute_proposal` with the specific vault and proposal objects and the Sui clock. The call accepts no replacement recipient, amount or proposer. The owner needs no grant. A different enabled agent, the proposer and a stranger all fail the owner check. Authorization and execution occur in the same call. There is no reusable approval token.
4. A successful execution transfers the recorded amount, charges the shared and proposer counters, and changes the proposal status from pending (0) to executed (1). Cancellation changes pending to cancelled (2). A Move abort rolls back the transaction. Competing requests can both be pending, but each execution rechecks the mutable shared vault after any earlier spend.

Changing either vault limit or switching the pause state advances the policy revision. Disabling, re-enabling, revoking or replacing a grant advances its revision. A later restoration cannot revive an old request. A no-op update leaves the revision unchanged. An expired or superseded proposal can still have stored status 0. A reader must check the binding and current state before describing it as eligible.

The original `ProposalCreated` and `ProposalExecuted` events retain their layouts. `ProposalBound` adds the proposer, both revisions and deadline. `OwnerAuthorized` records the authorizing owner, original proposer, both revisions and new proposer period spend. Correlate events using the vault and proposal IDs, then verify the transaction outcome independently.

## Two different clocks

Move records the vault creation timestamp as `day_start`. Owner withdrawals and owner-executed proposals share `spent_today`. Approved proposals also charge the original agent's `daily_cap`. After at least 86,400,000 milliseconds, the next successful outgoing payment starts a new period at its timestamp. A balance read, deposit or new proposal does not advance the counter. Stored values can therefore describe an elapsed period.

Each agent's spend belongs to the same period as the vault. The first payout in a new period resets the shared counter. An agent's older counter then contributes zero, including when an owner withdrawal started the new period. Revoking and regranting an address retains that address's spend in the current period. A cap reduced below prior spend leaves zero available. Checks use bounded subtraction before addition, including at the maximum u64 amount.

For example, suppose a vault starts on Monday at 09:00 and pays 0.8 SUI on Tuesday at 08:59. The next successful payment at 09:00 on Tuesday starts a fresh period. If that first payment instead occurs at 11:00, the next period starts at 11:00. This is independent of calendar midnight.

The [browser policy](../packages/policy/src/engine.ts) uses a rolling window. In that same example, the 0.8 SUI stays in the local calculation until Wednesday at 08:59, assuming the browser has that spend recorded. The [forecast](../packages/policy/src/forecast.ts) projects local activity and hypothetical requests. It cannot predict the vault's exact remaining allowance.

## Data compatibility and client responsibilities

The original public function signatures and binary layouts remain intact. Tests reconstruct the exact bytes for `Vault` (113 bytes), the address-keyed `AgentGrant` value (57 bytes) and `Proposal` (121 bytes). The module stores additional data in separately typed Sui dynamic fields.

| Parent | Key | Value |
| --- | --- | --- |
| Vault | `PolicyKey {}` | A u64 revision. The initial absent value means zero. |
| Vault | `GrantKey { agent }` | `GrantState` with u64 revision, expiration, period start and spend. Revocation retains the record and sets its expiration to zero. |
| Proposal | `BindingKey {}` | `ProposalBinding` with proposer address and u64 grant revision, policy revision and expiration. |

The `has_agent` view checks address-field presence only. An address entry alone cannot establish enablement, expiry or remaining grant capacity. A missing grant state or proposal binding blocks use of that older record. The owner can still revoke a legacy grant or cancel an unbound proposal. A reader of dynamic fields must distinguish the key types and cannot infer a new revision's protections from a successfully decoded vault. Matching bytes alone do not establish safe migration or disable previously published entry points.

Recipient and package allowlists, comparisons with user intent, duplicate-request checks, simulation and additional approval requirements belong to the separate transaction controller. The Move module enforces its own vault rules. It cannot deduplicate two independently created requests with identical economic terms, govern direct wallet transfers or verify an off-chain review. A single transaction can include multiple owner-authorized calls. The per-payment cap applies to each individual payout and all payouts consume the shared period allowance.

## Local verification

On 28 December 2026 UTC, `sui move test --path packages/move/citadel` passed 75 of 75 local tests with no reported compiler warnings. The previous baseline was 35 tests. All use Sui's local test clock, synthetic addresses and test-only coins.

| Check | Result | Evidence |
| --- | --- | --- |
| Existing vault and grant behavior | PASS | [16 original tests](../packages/move/citadel/tests/citadel_tests.move) updated for owner execution and replay checks |
| Spending periods and owner controls | PASS | [19 behavior tests](../packages/move/citadel/tests/vault_behavior_tests.move) covering real test-coin recipients, pauses, cancellation, grant and vault changes |
| Proposal ownership, deadlines, revisions and accounting | PASS | [40 owner authorization tests](../packages/move/citadel/tests/owner_execution_tests.move) covering exact object selection, replay across transactions, prior usage after regrant, deadlines, audit isolation, missing metadata and byte compatibility |
| Published package behavior, migration and wallet signing | NOT TESTED | Local tests performed no live transfers, publishing, upgrades or on-chain ownership changes. |
