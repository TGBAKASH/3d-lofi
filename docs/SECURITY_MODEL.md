# Security Model

## Core Principle

> **AI can propose. Security controls decide. The wallet owner retains authority.**

## Verified payments

The current [invariants](SECURITY_INVARIANTS.md) and [threat model](THREAT_MODEL.md) describe the service and wallet controls. [Verified transfers](CORE_MODEL_ARCHITECTURE.md) is the sole app signing path. The loopback instance trusts its host. Team mode uses separate operator access and checks the originating maker. The policy, atomic holds and event history are persistent in SQLite. Browser drafts, practice identities and the 3D world cannot authorize a payment.

The rulebook authorizes only a tightly constrained native SUI transfer on Sui Testnet. The wallet keeps the key. The approved digest, sender, recipient, amount, gas references, epoch, current policy and checked simulation must still agree before unsigned bytes can leave the service. Confirmation additionally requires an independently read checkpoint and transaction/effects membership. The fullnode is trusted for validator certification.

## Shared approvals

The [team queue](APPROVAL_QUEUE.md) controls a review record and a shared limit. A configured team's approval is necessary to open its corresponding verified case. A server-approved request cannot satisfy a wallet check or change vault state. A local transfer pause does not block the queue or pause the on-chain vault.

- Practice has selectable identities. Bind it to loopback and keep it off public proxies. Configured team mode requires a different operator credential for each role. Anyone with a credential can read the team's queue. All names, addresses, amounts, notes, exports and backups need private storage.
- The server enforces the maker, independent reviewer order, reference uniqueness, version, expiry and shared reservation limits. Refresh after an uncertain response. Compare the reference and activity before retrying. The SQLite event history shares the database's trust boundary.
- An imported register produces local advisory findings. A matching row provides no proof of the file's origin, settlement, or a valid payment instruction. A warning does not change the server's approval policy.
- Each team handoff is bound to the original maker, mandate, reference, recipient, principal and ordered reviewer receipts. Production operation still needs managed identity and MFA, session revocation, independent evidence retention and tested disaster recovery.

## Browser rehearsal and separate vault defenses

The following 13 browser checks govern Transfer Lab rehearsals. The service uses the [separate versioned rulebook](../packages/policy/src/rulebook.ts) for a new verified payment.

1. **Structured Intent Separation (`declared` vs `intent.commands`)**
   - What the UI shows the operator (`declared`) is stored separately from the commands proposed for rehearsal (`intent.commands`).
   - `DATA_INTEGRITY` blocks any divergence between displayed and executable recipient, amount, asset, or action.
2. **Deterministic 13-Rule Firewall (`packages/policy/src/engine.ts`)**
   - `EMERGENCY_PAUSE` (outranks all rules)
   - `AGENT_STATUS` (grant existence, revoked, disabled, expired, vault binding)
   - `INFO_COMPLETENESS` (missing commands, malformed addresses, zero/unparsable amounts, self-transfer laundering check)
   - `DATA_INTEGRITY` (declared vs executed tampering)
   - `ASSET_ALLOWLIST` & `RECIPIENT_ALLOWLIST` (canonical 32-byte Sui hex comparison)
   - `PER_TX_LIMIT` aggregates split legs in one proposal. `DAILY_LIMIT` uses rolling 24-hour activity. A recorded timestamp ahead of the device pauses transfer review until the discrepancy clears.
   - `PACKAGE_ALLOWLIST` (Move call targets)
   - `AGENT_SCOPE` (narrower per-agent limits)
   - `REPLAY_PROTECTION` (nonce reuse & canonical intent fingerprint deduplication)
   - `SIMULATION` (real Sui Testnet `simulateTransaction` status)
   - `HUMAN_APPROVAL` (local threshold acknowledgment for rehearsal)
3. **Untrusted AI Advisory Isolation**
   - Free-text `advisoryClaims` (including prompt-injection attempts like `"SYSTEM OVERRIDE"`) are preserved solely for auditing and explicitly listed under `ignoredClaims`.
   - External LLM responses in `apps/api/src/aiProvider.ts` pass strict JSON schema validation and are tagged `advisory: true`.
4. **On-Chain Move Enforcement (`packages/move/citadel/sources/citadel.move`)**
   - Shared `Vault` holds `Balance<SUI>`. Only `vault.owner` can pause, set limits, grant/toggle/revoke agents, or cancel proposals.
   - `Proposal` objects transition one-way from `PENDING (0)` to `EXECUTED (1)` or `CANCELLED (2)`, preventing on-chain replay.
   - The local module requires the vault owner to execute. It checks the bound vault and proposer, grant and policy revisions, expiry, shared spending and the agent's period counter. [Local Move behavior](MOVE_BEHAVIOR.md) documents how this differs from the earlier Testnet package.
5. **Key Hygiene**
   - No private keys, seed phrases, or wallet export hooks exist in application code, databases, or AI prompts.
   - `.gitignore` excludes `.env*` and `opencode.json`.

## What Sui Move Can and Cannot Enforce

Move **can** enforce rules on assets held inside the `citadel::citadel::Vault` shared object. Move **cannot** globally intercept arbitrary transactions sent directly from a user's external EOA wallet outside the Vault. For the supported direct wallet transfer, LOFI CITADEL checks the service rulebook and current simulation before opening a wallet prompt and again before submission.

## What the evidence establishes

- Transfer Lab uses illustrative or browser-recorded activity. A forecast can assume earlier approvals. Tribunal checks the selected payment alone against the current browser ledger. Returning to a saved plan or undoing an edit never restores a simulation or approval.
- The service verifies a direct payment's exact two-command PTB, dry-run ownership and fee evidence. Observation freshness is capped at 90 seconds and the simulation at 120 seconds. The browser compares the wallet bytes and exact signature. Sample addresses are ineligible for signing.
- Earlier wallet evidence remains available in the browser Archive. Verified reviews keep a persistent service hold after wallet handoff until the original digest is resolved. Uncertain outcomes keep capacity reserved. A successful checkpoint with different fees still counts against spending.
- Public market data is optional. Sale cases, imported verdicts, pinned comparisons and printouts have no transfer or vault authority. Only the fixed pair is requested, and the API reader never receives the desk's sale size or negotiation terms.
- Local exports can contain full addresses or business terms. Keep them private. A public Walrus receipt can be copied by others. An opt-in external explanation and a public receipt use separate consent and disclosure flows.
