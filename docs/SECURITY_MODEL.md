# Security Model

## Core Principle

> **AI can propose. Security controls decide. The wallet owner retains authority.**

## Defense Layers

1. **Structured Intent Separation (`declared` vs `intent.commands`)**
   - What the UI shows the operator (`declared`) is stored separately from what actually executes (`intent.commands`).
   - `DATA_INTEGRITY` blocks any divergence between displayed and executable recipient, amount, asset, or action.
2. **Deterministic 13-Rule Firewall (`packages/policy/src/engine.ts`)**
   - `EMERGENCY_PAUSE` (outranks all rules)
   - `AGENT_STATUS` (grant existence, revoked, disabled, expired, vault binding)
   - `INFO_COMPLETENESS` (missing commands, malformed addresses, zero/unparsable amounts, self-transfer laundering check)
   - `DATA_INTEGRITY` (declared vs executed tampering)
   - `ASSET_ALLOWLIST` & `RECIPIENT_ALLOWLIST` (canonical 32-byte Sui hex comparison)
   - `PER_TX_LIMIT` (aggregated across split legs in one proposal!) & `DAILY_LIMIT` (rolling 24h window ignoring future clock skew)
   - `PACKAGE_ALLOWLIST` (Move call targets)
   - `AGENT_SCOPE` (narrower per-agent limits)
   - `REPLAY_PROTECTION` (nonce reuse & canonical intent fingerprint deduplication)
   - `SIMULATION` (real Sui Testnet `simulateTransaction` status)
   - `HUMAN_APPROVAL` (explicit checkbox/signature threshold)
3. **Untrusted AI Advisory Isolation**
   - Free-text `advisoryClaims` (including prompt-injection attempts like `"SYSTEM OVERRIDE"`) are preserved solely for auditing and explicitly listed under `ignoredClaims`.
   - External LLM responses in `apps/api/src/aiProvider.ts` pass strict JSON schema validation and are tagged `advisory: true`.
4. **On-Chain Move Enforcement (`packages/move/citadel/sources/citadel.move`)**
   - Shared `Vault` holds `Balance<SUI>`; only `vault.owner` can pause, set limits, grant/toggle/revoke agents, or cancel proposals.
   - `Proposal` objects transition one-way from `PENDING (0)` to `EXECUTED (1)` or `CANCELLED (2)`, preventing on-chain replay.
   - Local hardened source also enforces `proposal.vault == object::id(vault)` (`E_WRONG_VAULT`) and explicit `E_NO_AGENT_GRANT`.
5. **Key Hygiene**
   - No private keys, seed phrases, or wallet export hooks exist in application code, databases, or AI prompts.
   - `.gitignore` excludes `.env*` and `opencode.json`.

## What Sui Move Can and Cannot Enforce

Move **can** enforce rules on assets held inside the `citadel::citadel::Vault` shared object. Move **cannot** globally intercept arbitrary transactions sent directly from a user's external EOA wallet outside the Vault. For direct wallet transfers, LOFI CITADEL enforces the policy firewall pre-flight before opening the wallet signature prompt.
