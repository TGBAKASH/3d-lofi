# LOFI CITADEL core architecture

Reviewed 28 December 2026. Start with [Verified transfers](http://127.0.0.1:5175/#verify) on the local preview. The [implementation guide](CORE_MODEL_IMPLEMENTATION.md) maps these boundaries to code. The [acceptance matrix](CORE_MODEL_ACCEPTANCE.md) separates verified behavior from untested conditions.

## Authority and supported transactions

The service accepts one explicitly specified native SUI transfer on Sui Testnet. The transaction uses sender-owned SUI coins, the sender as gas owner, a current-epoch expiration, a single split from the gas coin and a transfer of exactly that split result. A second transfer, package interaction, shared input, sponsor, extra result, unfamiliar command or unresolved object effect ends eligibility. The browser inspector can explain a wider range of PTBs. Explaining a transaction grants no authority to execute it.

The rulebook owns the spending decision. Independent decoding, complete evidence, reservation, human confirmation, and a matching wallet signature are additional requirements. There is no API for a model to submit a decision or an executable transaction. The service reconstructs the transaction from the recorded plan. A connected wallet remains free to refuse. A user can operate their wallet outside Citadel, so these controls govern only this application and the separate Move code where deployed.

| Component | Trusted for | Does not establish |
| --- | --- | --- |
| Planner | Bounded English grammar, exact amount conversion, explicit network and directory lookup | Identity of a person named in a directory |
| PTB inspector | Canonical, bounded transaction bytes and a typed command graph | Arbitrary Move bytecode behavior |
| Five local specialists | Independent checks on the evidence assigned to each role | Permission to spend |
| Optional model | Prioritizing validated review questions after disclosure | A fact, approval, risk override, signature or transaction |
| Rulebook and journal | Decisions over the configured service's ledger and exact holds | Spending from other databases or external wallets |
| Approval queue | Maker and independent reviewer decisions on a business reference, recipient and amount | Wallet ownership or a signature |
| Wallet | User-controlled signing of the exact reviewed bytes | Validator finality or the trustworthiness of the browser |
| Testnet adapter | Checked simulation and fullnode-backed transaction and checkpoint evidence | A separately verified validator quorum |
| Sale Desk | Computed scenarios over supplied bids and explicit assumptions | Executable quotes, buyer commitments or order placement |
| Citadel scene | Read-only visual projection of observed state | Additional authority to act |

## Payment flow

```text
instruction + public sender + business reference
    │
    ├── ambiguity or conflict ── return clarification, no draft
    ▼
DRAFT ── pinned instruction, plan, actor, policy revision and optional team proof
    ▼
ANALYSING ── reject known policy failures before any chain read
    │        pin network, checkpoint, owned coins and current gas price
    │        construct unsigned TransactionData and independently decode it
    ▼
POLICY_CHECK ── five findings, independent rule result, budget, replay and coin checks
    │
    ├── atomic reservation or stop
    ▼
SIMULATING ── enabled checks, fixed coins, inspect BCS, changes, balances and fees
    ▼
AWAITING_APPROVAL ── human reviews the exact digest, extra consent if needed
    ▼
APPROVED ── new reads, PTB comparison and repeat simulation
    │        record pending hold before releasing bytes to the wallet
    │        wallet displays and signs at the user's discretion
    ▼
SIGNED ── matching returned bytes, offline signature verification
    │      independent submit action, revalidation, reserve one attempt
    ▼
SUBMITTED ── no automatic retry, explicit digest lookup if uncertain
    ▼
CONFIRMED ── verified success counted at checkpoint time

FAILED · EXPIRED · CANCELLED are terminal alternatives.
Every recorded change appends an audit event in the same database transaction.
```

### State and transition contracts

The phase is a durable checkpoint in a longer process. Inputs such as normalization, construction and comparison have their own checks inside these phases. A same-phase event describes handoff, refusal, provider response or reconciliation. It increments the case revision. The transition table in [lifecycle.ts](../packages/policy/src/lifecycle.ts) is the allowlist for changes of phase.

| Current phase | Accepted input and validation | Result and safe exits |
| --- | --- | --- |
| New | A maker supplies one valid instruction, public sender, reference, policy revision and retry UUID. Team service also requires the original approved record. | DRAFT with canonical intent or clarification without storing arbitrary rejected text. |
| DRAFT | The maker checks the current revision. The service validates the team proof, if present. | ANALYSING. Cancellation, expiry and failures can close the draft. |
| ANALYSING | Known failures stop before provider access. Build on pinned Testnet, inspect canonical bytes, gather five findings and evaluate independently. | POLICY_CHECK or a safe failure. Provider waits occur outside the lock. |
| POLICY_CHECK | Check actual contents, policy version, current capacity, duplicates and disjoint gas references under the write lock. | Commit a held reservation and SIMULATING together, or record FAILED without a live hold. |
| SIMULATING | A checked dry run must reproduce the digest, expected operations and exact ownership, principal, balance and gas changes. Repeat policy and council checks against the hold. | AWAITING_APPROVAL or FAILED. Concurrent cancellation, expiry or revision changes win over a late response. |
| AWAITING_APPROVAL | Exact revision and digest, originating maker, human review and any threshold acknowledgment. Recompute time-sensitive rules. | APPROVED. No wallet call at this step. |
| APPROVED | Explicit wallet action, identical PTB, current gas objects, fresh reads, unchanged simulation, policy and queue. Store handoff before returning bytes. | Pending hold in APPROVED. Decline blocks further signing. A verified signature moves to SIGNED. |
| SIGNED | Separate human submission, matching signature, fresh evidence, unchanged consent and current policy. | Reserve SUBMITTED before a single delivery attempt. Lost signatures require reconciliation. |
| SUBMITTED | Fetch this transaction and its checkpoint separately. Verify bytes, effects and inclusion. | CONFIRMED on verified payment, FAILED on verified gas-only failure. Unknown results remain pending. |
| Pending after handoff | Explicit reconciliation by an eligible operator. An executed checkpoint can prove a lost signature and submission response. | Record intermediate stages in order. A closed epoch, a missing transaction and every gas reference unchanged can establish expiry or cancellation. A decline alone cannot free capacity. |
| Terminal | Inspect, export or review advisory evidence. | No further payment transitions. New instructions require a new review. |

All service views carry `authorizesExecution: false`. A phase, report, export, browser draft, queue vote, simulation or AI response alone cannot authorize a payment. Lifecycle history is visible in the selected review. The service records initial evidence and later rechecks as versioned snapshots. An optional combined review makes one model request. An explicitly selected separate review makes up to five requests with isolated role evidence and no sharing of model replies. The optional advisory log is separate so a delayed model can never advance a payment or invalidate a required approval by writing to it.

## Four decision states

- **ALLOW** means the rulebook found no blocking or missing evidence. Human approval still follows.
- **REQUIRE_HUMAN_APPROVAL** requires an extra acknowledgment for combined recipient exposure. Team mandates may independently require Risk before Treasury.
- **DENY** identifies a demonstrated policy failure. A known failure has precedence over missing information.
- **INSUFFICIENT_DATA** identifies unresolved critical evidence without a known violation. It cannot open the wallet.

Each result carries the rulebook version, time, named rule outcomes, passing, failing and missing sets, explanation, evidence, threshold flag and any available budget. The controller rejects incomplete specialist evidence independently of the rulebook result.

## Storage and concurrency

The local service uses `apps/api/data/reviews.sqlite` by default. The loopback preview uses a separate journal under `apps/web/build/local-preview`. Configured team mode uses the approval queue database so that approval validation and hold changes share a write lock. Practice identities have no access to the verification endpoint. Browser rehearsal records, team review capacity, payment reservations and the Move vault are different ledgers.

Each transaction starts with SQLite `BEGIN IMMEDIATE` and full synchronous durability. It replays the linked event hashes, verifies the head, compares the current-case projection with the latest event, verifies case structure, re-decodes stored PTBs and applies expiry. No provider request or promise can be awaited inside the write lock. Calls that return after another worker advanced the review cannot overwrite the new revision. A stale client error preserves expiry maintenance. Storage failures roll back the operation.

The principal available is the smaller of two independently computed headrooms. One window starts at UTC midnight and one moves with the configured duration. Both deduct current holds, every unresolved handoff and relevant settled payments. Frequency uses request slots. A reservation is excluded only during validation of that same bound case. Eligible release projections use exact recorded timestamps. The engine supplies no scheduled release for an unresolved wallet outcome. Fees are validated against sender funds and a dedicated gas cap. Principal limits exclude gas and storage charges.

A SQLite-backed service is appropriate to a single trusted host with a shared local file. Review history validation scales with history size. Capacity across databases, remote filesystems, high availability and externally anchored tamper evidence require additional infrastructure.

## Testnet evidence

The adapter pins the Testnet fullnode origin, network label and genesis identifier. It validates nondecreasing checkpoints, current timestamps, epoch and reference gas price. It selects exact object references with a bounded scan. It refuses gas selection during simulation. The SDK, framing pass and independent specialist compare exact bytes and command edges. See [PTB inspection](PTB_INSPECTION.md).

A public Testnet dry run may omit the outer digest. A missing outer field is accepted only for simulation with the exact transaction bytes and a matching digest in raw and decoded effects. Null, inconsistent or missing finality digests fail. On reconciliation, the service recomputes typed BLAKE2b-256 digests for the full checkpoint summary, checkpoint contents and raw transaction effects using the same Sui type tags. It checks the summary prefix, versioned contents framing, unique membership and exact transaction/effects pair. Only digests and the position are retained from this additional lookup. This protects against inconsistent evidence from the provider. A fully dishonest fullnode remains a trust assumption.

## Related surfaces

- [The 3D implementation](3D_EXPERIENCE_IMPLEMENTATION.md) describes the active district, evidence lamps, physical controls and keyboard alternatives.
- [The Sale Desk](SALE_DESK_RISK.md) estimates market risk in a separate analysis workspace. It cannot transmit an order or silently create a transfer.
- [Move behavior](MOVE_BEHAVIOR.md) documents owner-only execution in local source. The historical [Testnet deployment](DEPLOYMENT.md) has different behavior.
- [Security invariants](SECURITY_INVARIANTS.md), [threat model](THREAT_MODEL.md) and [adversarial results](ADVERSARIAL_TEST_RESULTS.md) describe remaining dependencies and test boundaries.
