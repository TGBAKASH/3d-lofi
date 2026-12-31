# LOFI CITADEL · From a rehearsal to a wallet decision

Research and local verification on **26 December 2026 UTC** in the LOFI CITADEL working tree. This is a design review of the transfer workflow. The [product direction](PRODUCT_DIRECTION.md), [continuation notes](NEXT_STEPS.md) and [engineering log](OVERNIGHT_WORK_LOG.md) establish its scope. The examples below use synthetic activity. No wallet, chain endpoint, signing operation, live dry run, deployment or upload was used in this review.

## The decision a person needs to make

**Show what waiting changes, what still requires a person and what was actually checked.** These questions produce different answers even for the default draft. Keep the answers beside the selected request, including when the 3D view is off.

| Question | Evidence the app can use | A useful answer for the default example |
| --- | --- | --- |
| Why is this held now? | Selected row, amount and allowance before that row | “You requested 0.75 SUI. The example has 0.55 left, so it is short by 0.20.” |
| What changes if I wait? | Next event that changes this row, then the next interval in which it fits | “In 2 hours, an earlier 0.80 SUI payment leaves the example window. That leaves 1.35 before this request and 0.60 after it.” |
| What still needs my attention? | Actual rule statuses, active guardian, recipient and review source | “At 0.50 SUI or more, check the amount, recipient and fee yourself. This example address cannot proceed to signing.” |
| What does Review do? | Selection index, history mode, time cursor and local review | “Check request 1 alone, now, using this browser’s recorded payments.” |
| Has money moved? | Rehearsal, local review, simulation, wallet response and independent lookup have different evidence | “No payment has been sent” is appropriate before wallet handoff. After handoff, say what the wallet or node reported and what remains unknown. |

These are **suggested messages** based on local calculations. The 0.50 SUI threshold and 2 SUI ceiling are editable defaults. Read the live values when displaying a result. An amount can fit locally and still exceed available funds.

## What the calculations actually say

I ran the policy functions directly with the default limits, a single allowed example recipient, an enabled guardian and a fixed clock. The two sample payments are 0.80 SUI from 22 hours ago and 0.65 SUI from 16 hours ago. The [sample input](../apps/web/src/lib/projection.ts), [defaults](../packages/policy/src/defaults.ts), [policy evaluation](../packages/policy/src/engine.ts), [independent frames](../packages/policy/src/forecast.ts) and [order estimates](../packages/policy/src/stages.ts) are the sources. Values below are in SUI. The engine uses integer MIST.

| Local experiment | Observed result | Consequence for the UI |
| --- | --- | --- |
| 0.75, sample activity | 0.55 available now. At +2h it fits with 0.60 remaining. At +8h it fits with 1.25 remaining. Both fits need the extra check. | List the release, available amount before the payment and projected amount after it separately. |
| 0.75, empty recorded history | It fits now with 1.25 left and needs the extra check. | Explain the change of history before entering Tribunal. An empty browser log says nothing about outside payments. |
| 0.499999999 and 0.50, evaluated separately | Both fit immediately. The second reaches the approval threshold exactly. | Say “at or above” or “from”. Test the boundary one MIST below, at and above. |
| 0.75, guardian expires exactly at +2h | The daily rule clears at +2h. The guardian rule fails at that same instant. No fit in 24h. | “The release will not open this request. The guardian expires at the same time.” Link to guardian permissions. |
| 0.75, unlisted alternate example recipient | Initially both the daily ceiling and recipient block it. At +2h the recipient still blocks it. | Show the outstanding recipient check now. Avoid directing users to wait or automatically adding the recipient. |
| 0.95 first, 0.50 second, each frame independent | Request 2 fits now, stops fitting at +2h when request 1 takes 0.95 of 1.35, then fits again at +8h. | An event freeing 0.80 can **reduce** room for request 2 from 0.55 to 0.40. Show the earlier request that took priority. |
| Same pair, simulate each distinct payment once | Strict order fits requests 1 and 2 at +2h and +8h. Flexible order fits request 2 now and delays request 1 until +8h. Both assume approvals. | “Both fit” hides a six-hour delay for request 1. State both the earlier payment and the cost to the other request. |

### How to keep that explanation correct

1. In [Transfer Lab](../apps/web/src/TransferLab.tsx), start with the selected row at the cursor. Compare `row.amount` with `row.before` for a **shortfall against displayed allowance**. The allowance floors at zero, so this alone cannot tell the user when enough history will expire. Use [the exact timing intervals](../apps/web/src/lib/timing.ts) for that answer. If the visible cursor has passed the first opening, find the next interval from the cursor. The first opening in the entire day may already be behind it.
2. Separate `status === "fail"` from the `HUMAN_APPROVAL` warning. The engine includes that warning in `decision.failures` even when a different rule blocks the request. Acknowledging the amount cannot clear a recipient, pause, grant or limit failure. A blocked row uses no allowance. Never offer to change a rule automatically. Link to the existing [Treasury controls](../apps/web/src/lib/station.ts) or the relevant request field.
3. Explain the mode in terms of consequences. The slider tests the whole list at **one instant**. [Compare order](../apps/web/src/components/OrderComparison.tsx) carries earlier hypothetical payments into later checks. “Behind #1” means an order constraint prevented an independent decision. A duplicate identifies a repeated payment under the comparison rules. Neither implies a Testnet rejection.
4. Preserve the source transition already present in [reviewSelected](../apps/web/src/lib/rehearsal.ts). The user sends exactly one draft into a fresh local check. The time cursor, earlier hypothetical payments and sample history do not follow it. Where results differ, show a short comparison with both contexts explicitly labeled. The lab remains available for edits. Editing invalidates any prior check.
5. Keep the clock and [time controls](../apps/web/src/WindowChart.tsx) equivalent. A one-minute range control cannot select every millisecond event. Retain exact jump buttons, interval ends, the change table and visible request numbers. Use the shared projection for both the [3D dial](../apps/web/src/world/GateDial.tsx) and the text. A 3D selection should only navigate or inspect.

## What a Testnet check can establish

### One payment can involve two commands

The [direct transfer builder](../apps/web/src/lib/chain.ts) sets the sender, splits the requested MIST from the gas coin and transfers the split result to the recipient. This is **one economic payment** implemented by two ordered programmable transaction block commands. The output of the first feeds the second. Command effects apply atomically, while failed on-chain execution can still cost gas. A simulation does not execute a payment. See [S1](#sources), [S2](#sources) and [S3](#sources).

For this route the exact artifact to compare is the full resolved transaction data in Binary Canonical Serialization (BCS). A transaction kind alone omits sender and gas. A local intent fingerprint is useful for repeated-payment checks. It lacks the gas, sender and transaction references needed to identify the resolved transaction. Keep both purposes distinct. The SDK can itself use a simulation during `build({ client })` to resolve missing gas, followed by Citadel’s explicit simulation of those bytes. Two underlying simulation requests do not imply two payments. [S2, S4, S5](#sources)

### Read the effects, then explain the cost

The inspection baseline in [prepareSuiTransfer](../apps/web/src/lib/chain.ts) enables checks, disables a fresh round of gas selection for resolved bytes and requests effects and balance changes. [describeSimulation](../apps/web/src/lib/networkData.ts) requires a success status, rejects substitute gas and incomplete results, sums native SUI by normalized address and compares the net changes to the proposed payment. These expectations apply only to the direct, sender-funded, two-party SUI path. A vault deposit or sponsored transaction has a different shape.

| Quantity | Calculation for this transfer | What a reviewer should see |
| --- | --- | --- |
| Recipient amount | Sum of recipient SUI changes equals the requested MIST | Full recipient address and exact positive amount |
| Net fee | Computation cost + storage cost − storage rebate | “Estimated network fee” or “Estimated storage credit” for a negative net fee. The non-refundable portion is already accounted for. |
| Sender change | Negative payment minus net fee | Label the signed change by role. Show the total once even if several rows contribute. |
| Gas budget | Budget encoded in the resolved transaction | A cap separate from the estimated net cost. Never add both to the payment. |
| Local allowance consumed | The requested principal in [recordSpend](../apps/web/src/lib/ledger.ts) | Explain that Citadel's rolling spend counts the payment amount. Network costs affect the wallet separately. |

Sui defines 1 SUI as 1,000,000,000 MIST. Keep signed integer arithmetic through aggregation and format only for presentation. A zero fee, a credit and a missing estimate are three different states. The [gas source](#sources) defines net gas directly. A failed executed transaction and an unavailable simulation must not share a “no cost” label. [S3, S4](#sources)

**Compatibility boundary.** The Sui PTB guide describes a synthetic gas coin backed by an address balance. The TypeScript guide cautions that `tx.gas` is unavailable with explicit address-balance payment. These are descriptions at different layers. The installed gRPC builder delegates gas selection during resolution when budget or payment is missing. Keep the current verified path narrow. A displayed aggregate balance alone cannot prove this particular transfer will resolve. Test coin-object, address-balance and unavailable-gas cases independently before claiming support. Never treat `gasPaymentMocked` as evidence of spendable funds. [S1, S2, S4, S5](#sources)

### Separate wallet handoff from proof of execution

The [local readiness gate](../apps/web/src/lib/review.ts) binds the proposal, account, policy and browser history. It checks the active clock and the 120-second review lifetime. [ExecutionPanel](../apps/web/src/components/ExecutionPanel.tsx) rechecks the current view and context before requesting the wallet. The [wallet lock](../apps/web/src/lib/walletAction.ts) uses a non-queued Web Lock where supported. The two example addresses remain simulation-only. Do not infer that a successful dry run reserved the funds or guaranteed later success.

The distinction matters at the wallet boundary. In the inspected dApp Kit version the app supplies a reconstructed transaction. The wallet interface receives a wrapper exposing `toJSON`. dApp Kit parses the wallet's returned transaction and effects bytes. Its returned transaction includes BCS and a digest, but its checkpoint, epoch and timestamp start out null and balance changes are absent. The response is wallet-supplied evidence. A separate read can establish what the Testnet service currently reports. [S5, S6](#sources)

**Acceptance criteria for direct transfers**, based on the review baseline and subject to verification after integration:

| Step | Check | If the evidence is incomplete |
| --- | --- | --- |
| Simulation | Keep the resolved bytes in memory. Compare sender, returned BCS where requested, digest from `TransactionDataBuilder.getDigestFromBytes`, expected effects and status. [The offline SDK fixture](../tools/sui-fixture.test.mjs) already compares these identifiers. | “We couldn’t verify this simulation. No wallet prompt opened.” Require a new simulation. |
| Before opening the wallet | Check current account and network, same review and bytes, current policy, history, expiry, sample restriction and required acknowledgment. Give the user a clear way back to edit. | Identify what changed and which check must run again. Clear the prior acknowledgment. |
| Wallet response | Require the success variant and status. Match sender, exact BCS, expected digest and the effects transaction digest where present. A syntactically valid digest alone cannot identify the reviewed payment. | If handoff already happened, keep the outcome unresolved. Tell the user to check wallet activity. Never retry a payment automatically or assign an unrelated result to the draft. |
| Independent read | For a known digest, use a bounded read such as `waitForTransaction` with BCS, effects and balance changes. Check identity and the success or failure variant again. Compare actual changes with the requested principal and **actual** net gas. | A read timeout or indexing delay leaves the outcome unknown. Offer a read-only status check. Distinguish wallet-reported success from a successful independent read. |
| Receipt | Show the digest, Testnet, source of confirmation, transfer amount and local save state. Count a verified outcome once. If a checkpoint or network timestamp is absent, omit it or label it unavailable. | Keep a copy action and recovery guidance if local saving failed. Saving failure says nothing about network execution. |

The baseline [store](../apps/web/src/lib/store.ts) timestamps local records with the device clock and [ledger](../apps/web/src/lib/ledger.ts) takes the spend time from the record. It also excludes the active transaction bytes and per-account simulation breakdown from archived proposals. Keep this privacy boundary. Label the browser timestamp “Recorded here”. An optional status lookup should use the expected digest without persisting transaction bytes, signatures or a connected account. Later reconciliation should update the same receipt instead of creating another spend.

## Keep three kinds of authority separate

| Surface | Actual scope at inspection | Language to preserve |
| --- | --- | --- |
| Lab and Tribunal | A local policy over the recorded browser window, or selected example history in the lab. The guardian offers an explanation. | “Fits local limits”, “Extra check required”, “Blocked by recipient rule”. Never present generated text as approval. |
| Direct transfer | One eligible SUI request goes through the Testnet simulation and the owner's wallet. The PTB contains no Citadel vault call. | “Direct transfer from your Testnet wallet.” Acknowledging a local threshold is separate from signing. |
| Treasury and Move | [Vault action previews](../apps/web/src/lib/vaultActions.ts) and the [Move module](../packages/move/citadel/sources/citadel.move) describe separate operations. The local source uses the shared clock and one shared spend counter. A qualifying enabled agent can execute under the contract's rules. | Show the selected vault, caller and exact action. A stored per-agent daily field does not establish an enforced per-agent counter. A browser guardian setting does not grant an on-chain address any rights. |

The [local Move behavior notes](MOVE_BEHAVIOR.md) and [deployment receipts](DEPLOYMENT.md) distinguish the local revision from the earlier published package. In the inspected source, withdrawal and execution call `enforce_vault_limits`. Once at least 86,400,000 ms have passed, the next successful qualifying outgoing operation starts a new period. Reading the vault cannot reset it. Sui's shared Clock supplies milliseconds on chain. The browser's rule ages out each recorded payment independently using its device clock. A release on the Gate dial cannot establish a vault reset. [S7](#sources)

## Confirmation, timing and accessible control

The following are product recommendations derived from W3C and GOV.UK guidance [U1–U4](#sources). WCAG conformance and user testing remain unverified.

| Situation | Design choice | Verification |
| --- | --- | --- |
| Review or correction | Keep amount, network, funding source, guardian, complete addresses, fee and next action together. Provide specific actions such as “Change recipient”. Preserve other fields and return to a fresh review. For a non-lab instruction, preserve the existing replace-draft confirmation. | In [Tribunal](../apps/web/src/components/TribunalPanel.tsx), correct one field, return and verify all others. Prior bytes and acknowledgment must be gone. |
| Long confirmation dialog | Move focus inside, often to the title for long structured content. Keep Tab and Shift+Tab inside. Escape should cancel before handoff and focus should return to the initiator or logical next heading. Avoid placing initial focus on a consequential action. | Use the keyboard with the lab, plan selection and Treasury confirmation. Closing a dialog must never imply a submitted network operation was cancelled. |
| Waiting for a check | Keep a stable status region for meaningful transitions, such as requesting, ready, expired and unavailable. Avoid announcing the timer each second. Use a focused error or alert for a problem requiring immediate action. | Test with a screen reader and keyboard. No forced focus jump on a normal status update. Check that a failed or incomplete dry run never asks the user to acknowledge a missing fee. |
| Two-minute freshness rule | Explain expiry before it happens. Keep the amount and recipient readable. Mark any previous fee as stale and allow an explicit fresh check without retyping or reusing an approval. | At exactly 120 seconds and after a hidden tab is restored, wallet handoff must be unavailable until rechecked. A refresh is a new observation. It must not extend the old evidence. |
| Time limits and access | WCAG 2.2.1 describes ways to turn off, adjust or extend content-imposed time limits, with defined exceptions. Its extension option requires advance warning, at least 20 seconds to act and at least ten extensions. Assess whether an actual exception applies. An internal two-minute policy alone does not demonstrate one. | Keep reading and editing untimed. Test slow review and repeated fresh checks. Document any remaining timing constraint before claiming conformance. |
| Small screens and 3D | Expose the same decisions in text and buttons. Give range controls meaningful value text. Avoid conveying state only by color. Keep focus visible above sticky controls at narrow widths and high zoom. | At 320 CSS pixels, test the first and last request, a one-millisecond interval, detail expansion, review, edit, Back and error recovery. Repeat with reduced motion and WebGL unavailable. Verify touch assistive technology separately. |

### Evidence and remaining checks

I ran `node --test apps/web/test/review.test.ts apps/web/test/projection.test.ts apps/web/test/timing.test.ts apps/web/test/order.test.ts` in the working tree. **32 passed, 0 failed, 0 skipped.** The table of seven experiments above came from a separate in-memory calculation using the exported functions. These checks establish local behavior only. The SDK fixture, [wallet browser checks](../tools/check-wallet.mjs), [timing checks](../tools/check-timing.mjs) and [order checks](../tools/check-order.mjs) provide integration test locations. This research pass did not run a wallet or assess a screen reader.

Recommended next acceptance checks are a receipt with matched identifiers, an unresolved receipt with a delayed read, a recovered save with one recorded spend, a negative net fee, and a return from the lab where the sample and real browser history produce different decisions. Keep them entirely synthetic and require zero real signing calls.

## Sources

All external sources below were accessed **2026-12-26 UTC**. Dates for documentation are the latest source-file commits observed during review, which can include metadata edits. Release dates identify the code inspected. W3C supporting pages are informative guidance alongside the dated Recommendation. Local links refer to the working tree on the inspection date.

| ID | Primary source and date | Evidence used |
| --- | --- | --- |
| S1 | Sui documentation, [What is a PTB?](https://docs.sui.io/develop/transactions/ptbs/prog-txn-blocks) (2026-12-08), [PTB commands](https://docs.sui.io/references/ptb-commands) (2026-12-17) | Command ordering, result references, atomic command effects and gas coin semantics. |
| S2 | Mysten TypeScript SDK, [Building transactions](https://sdk.mystenlabs.com/sui/transactions/basics) (2026-09-04), [Coins and balances](https://sdk.mystenlabs.com/sui/transactions/coins-and-balances) (2026-11-19), [Signing and execution](https://sdk.mystenlabs.com/sui/transactions/signing-and-execution) (2026-12-15) | BCS versus JSON, transaction kind, sender and gas resolution, splitting and transferring, explicit gas settings. |
| S3 | Sui documentation, [Gas fees](https://docs.sui.io/develop/transaction-payment/gas-in-sui) (2026-12-15). Mysten Sui source, [GasCostSummary](https://github.com/MystenLabs/sui/blob/d5d2969ac166b5053d64c45cdcf3e7389331473e/crates/sui-types/src/gas.rs#L223-L300) (2026-12-14) | MIST denomination, budget vs charge, rebates, signed net gas and possible costs of failures. |
| S4 | Mysten SDK, [Executing transactions](https://sdk.mystenlabs.com/sui/clients/executing) (2026-11-19). Mysten Sui RPC, [v2 execution service](https://github.com/MystenLabs/sui-apis/blob/aa9ba2c13b2a9348059b38110e64af39849a0377/proto/sui/rpc/v2/transaction_execution_service.proto#L39-L69) (2026-10-15) | Checks, gas selection, mocked payments, result variants and indexing delay. |
| S5 | Mysten [SDK release](https://github.com/MystenLabs/ts-sdks/commit/b320801921e35b0105576f3945d1fbb39a89793b) (2026-12-16). [gRPC simulation and resolution](https://github.com/MystenLabs/ts-sdks/blob/b320801921e35b0105576f3945d1fbb39a89793b/packages/sui/src/grpc/core.ts#L479-L531), [builder resolution](https://github.com/MystenLabs/ts-sdks/blob/b320801921e35b0105576f3945d1fbb39a89793b/packages/sui/src/grpc/core.ts#L996-L1074), [transaction digest](https://github.com/MystenLabs/ts-sdks/blob/b320801921e35b0105576f3945d1fbb39a89793b/packages/sui/src/transactions/TransactionData.ts#L85-L94), [bounded lookup](https://github.com/MystenLabs/ts-sdks/blob/b320801921e35b0105576f3945d1fbb39a89793b/packages/sui/src/client/core.ts#L405-L469) | The corresponding source files matched the installed `@mysten/sui` 3.2.0 after normalizing line endings. |
| S6 | Mysten [dApp Kit action](https://sdk.mystenlabs.com/dapp-kit/actions/sign-and-execute-transaction) (2026-08-17). [Wallet handoff](https://github.com/MystenLabs/ts-sdks/blob/b320801921e35b0105576f3945d1fbb39a89793b/packages/dapp-kit/packages/dapp-kit-core/src/core/actions/sign-and-execute-transaction.ts) and [result construction](https://github.com/MystenLabs/ts-sdks/blob/b320801921e35b0105576f3945d1fbb39a89793b/packages/dapp-kit/packages/dapp-kit-core/src/utils/transaction-result.ts) (release 2026-12-16) | Both source files matched installed `@mysten/dapp-kit-core` 2.0.6. Explicit network selection, JSON wrapper, BCS, parsed status, nullable effects and absent indexing metadata. |
| S7 | Sui documentation, [Access on-chain time](https://docs.sui.io/sui-stack/on-chain-primitives/access-time) (2026-12-15). Sui framework, [Clock source](https://github.com/MystenLabs/sui/blob/4781869f56ea6326455edc51522c6505d1b9a86a/crates/sui-framework/packages/sui-framework/sources/clock.move#L10-L37) (2026-11-06) | Read-only reference to the shared clock at 0x6, millisecond timestamps. The vault period comes from Citadel's own source. |
| U1 | W3C [WCAG 2.2 Recommendation](https://www.w3.org/TR/WCAG22/) (2024-12-12) | Keyboard access, timing, focus visibility, target size, error prevention and status messages. |
| U2 | W3C WAI guidance, [Financial submissions](https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html), [Timing adjustable](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html), [Status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html), [Focus not obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) (HTTP Last-Modified 2026-12-03 for each) | Review and correction, timed interaction options, noninterrupting updates and sticky footer considerations. |
| U3 | W3C ARIA Authoring Practices Guide, [Modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) and [Slider](https://www.w3.org/WAI/ARIA/apg/patterns/slider/) (pattern source files 2025-09-02) | Initial focus, keyboard sequence, return focus, readable range values and touch assistive technology testing. |
| U4 | GOV.UK Design System, [Check answers](https://design-system.service.gov.uk/patterns/check-answers/) and [Confirmation pages](https://design-system.service.gov.uk/patterns/confirmation-pages/) (source files 2026-10-08) | Specific change links, preserving earlier answers, a retrievable reference and guidance on what happens next. |
