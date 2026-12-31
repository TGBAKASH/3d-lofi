# LOFI CITADEL verification record

28 December 2026 UTC. Tests ran in the existing Windows workspace against the production web build, local SQLite files, the real Sui SDK, isolated transports and one separately identified public Testnet read exercise. This report distinguishes verified local execution from real wallet and hosted-provider behavior.

## Run summary

| Check | Result | Reproduction and local evidence |
| --- | --- | --- |
| Workspace tests | PASS · 691 of 691 | `npm test`. 277 policy, 177 API and 237 web tests. [Run log](../build/mission-1227/final-tests.log). |
| Types and production build | PASS | `npm run build` checked all three workspaces and built Vite assets. [Build](../build/mission-1227/roles-build.log). |
| Sui wire fixtures | PASS · 12 of 12 | `npm run test:fixtures`. [Fixture log](../build/mission-1227/fixtures-recheck.log). Unknown methods and execution are excluded. |
| Move | PASS · 75 of 75 locally | [Test inventory and behavior](MOVE_BEHAVIOR.md). 16 original, 19 behavior and 40 owner authorization tests. No publication or migration. |
| Assets | PASS | `npm run test:models` verified 18 models, 216,311 triangles and 27,626,148 → 7,882,660 bytes for GLBs and added maps. [Measurements](../build/mission-1227/models-recheck.log). `node --test tools/optimize-models.test.mjs` passed [one independent check](../build/mission-1227/optimizer-recheck.log). |
| Production browser sweeps | PASS · 36 of 36 | `npm run test:browser`. [Full run](../build/mission-1227/browser-integrated.log). Subsequently the separate-context option changed the review path. Both affected suites passed on the final build via `npm run test:browser -- team-review verify`. [Targeted run](../build/mission-1227/target-browser.log). |
| Optional model boundary | PASS · 23 HTTP tests including both modes | `node --test apps/api/test/verifiedHttp.test.ts`. [Run](../build/mission-1227/roles-http-1.log). Local adapters only. Five separate contexts, stop on HTTP 429, changed review, partial answer rejection, role and topic checks. |
| Private file and journal replay | PASS · 10 tests | `node --test apps/api/test/replayReview.test.ts`. [Replay tests](../build/mission-1227/replay-journal-1.log). Includes 28 targeted changes and malformed files, stale policy, different head, altered projection and provider discrepancy. |
| Real-time budget release | PASS · seven releases | `npm run test:soak -- --minutes=7`. [Timed run](../build/mission-1227/soak-final.log). 422,631 ms on two tabs, 384,174 ms idle without paints and 1,833 ms longest observed delay including a forced hidden interval. |
| Motion and mobile | PASS on emulated profiles | [Moving world](../build/mission-1227/flight-check.log), [art sweep](../build/mission-1227/world-motion-2.log), [moving payment route](../build/mission-1227/verify-motion-final.log), [phone workflow](../build/mission-1227/workflow-mobile-final.log). No physical-device claim. |
| Live loopback preview | PASS | [Five-route smoke check](../build/mission-1227/preview-smoke.log). Chrome loaded Verified transfers, byte comparison, Gate, Sale Desk and approval queue from `127.0.0.1:5175`. The API identified Testnet and verified storage. No external request, signing or browser console error. |
| Public Testnet | PASS for read-only membership and simulation | `npm run test:public-read`. [Recorded observation](../build/mission-1227/public-read-integrated-2.log). Availability depends on suitable public samples. |
| Wallet, deployment and paid external services | NOT TESTED | No live signing, transaction submission, assets moved, publication, contract deployment, ownership change, paid AI or Mainnet requests in these checks. |

The full browser suite and later targeted runs overlap. The individual tests, simulation cases, screenshots, randomized inputs and browser suites are different measures. They should not be summed into one test count.

## Required adverse cases

The shorthand in the table points to the following executable files.

- **Rules** covers [intent, budgets, specialists and transitions](../packages/policy/test/rulebook.test.ts). **PTB** covers [transaction inspection](../packages/policy/test/ptbInspection.test.ts) and [raw effects](../packages/policy/test/ptbEffects.test.ts).
- **Service** covers [lifecycle and settlement](../apps/api/test/verification.test.ts), [atomic operations](../apps/api/test/verificationJournal.test.ts) and [HTTP and provider trust](../apps/api/test/verifiedHttp.test.ts).
- **Desk** covers [risk](../packages/policy/test/saleRisk.test.ts), [provider exit](../packages/policy/test/saleRiskProviders.test.ts), [pool sensitivity](../packages/policy/test/saleRiskPoolStress.test.ts), [price boundaries](../packages/policy/test/saleBoundary.test.ts), [market responses](../apps/api/test/market.test.ts) and [browser evidence](../tools/check-sale-risk.mjs).
- **Browser** covers [local review](../tools/check-verify.mjs), [authenticated integration](../tools/check-team-review.mjs), [queue](../tools/check-control.mjs), [world](../tools/check-world.mjs) and [3D sweeps](../tools/check-citadel-art.mjs).

| Required condition | Result | Observed behavior and coverage |
| --- | --- | --- |
| Allowed recipient | PASS | Rules, Service, Browser. A permitted exact payment can reach human review with complete evidence. |
| Denied recipient | PASS | A restriction overrides permission. No provider read or hold is needed. |
| Unknown recipient | PASS | Unresolved name requires clarification. An unknown address fails the directory check. |
| Wrong recipient in actual transaction | PASS | PTB, Service, Browser. A re-encoded transfer to another address fails even when a supplied inspection claims agreement. |
| Token substitution | PASS | Unsupported token, unauthorized balance type or non-native coin fails. |
| Amount manipulation | PASS | Changed pure amount, split size, computed destination or credit discrepancy stops eligibility. |
| Incorrect decimals | PASS | Excess precision, inconsistent decimal scale, zero, overflow and altered base units are rejected. |
| Spending limit exceeded | PASS | Individual, UTC and rolling limits fail with exact headroom. No unsupported opening time is shown. |
| Concurrent spending | PASS | Separate processes contend for overlapping capacity. Independent gas references can coexist. The same gas coin cannot be reserved twice. |
| Duplicate request | PASS | Same retry UUID and content return the existing draft. Changed terms, conflicting references and repeated recipient plus principal are blocked. |
| Replayed transaction | PASS | Previous executed digests, stale revisions and a second dispatch fail. Synthetic concurrent dispatch records one attempt. |
| Hidden transfer | PASS | Extra transfer, extra output and unused or altered command dependencies cannot satisfy the payment allowlist. |
| Unexpected Move call | PASS | Package, module, function and type references are decoded and reported. Direct payment eligibility stops. |
| Unexpected object transfer | PASS | Wrong owner, secondary gas mismatch, shared state, unexpected write, missing object type or duplicate object fails. |
| Unauthorized package interaction | PASS | Publish, upgrade, hidden package dependencies and non-payment commands remain inspection-only. |
| Stale price | PASS | Old or future observations lose current status. A prior cached answer cannot masquerade as a fresh quote. |
| Missing market data | PASS | Empty depth, absent comparator, absent LP attribution and missing reserve inputs produce bounded or unavailable results. |
| Simulation failure | PASS | Eighteen negative transport cases exercise raw effects, wrong asset, fee, digest, epoch, owner, hidden activity and missing evidence. Each prevents approval and releases unsigned capacity. |
| Actual effects differ | PASS on fixtures | A verified fee or coin divergence is counted and flagged. A gas-only failure releases principal. Unverified evidence preserves the hold. |
| Wallet rejection | PASS on modeled response | A refusal prevents re-signing and preserves the hold until verified non-execution. No real wallet prompt was issued. |
| Transaction expiration | PASS | Exact validity boundary, closed epoch, unchanged and changed gas references, clock rollback and late provider returns were checked. |
| Network mismatch | PASS | Unsupported network, incorrect genesis and stale or future claims halt review. |
| Provider outage | PASS | Missing responses produce safe errors before signing and unresolved holds after handoff. Failed model calls do not mutate payment state. |
| Partial execution | PASS for analysis | Incomplete sales preserve unsold amount and partial fees. Full-ticket proceeds remain unavailable. No order is placed. |
| Agent disagreement | PASS | A contrary role, missing evidence or altered inspection prevents complete reconciliation. One positive opinion cannot remove a block. |
| Malicious model output | PASS | Unknown fields, false authority, duplicate or wrong roles, downgraded severity, tool calls, invalid/oversized results and attempted partial panels are discarded. |
| Metadata prompt injection | PASS | Non-payment pure inputs stay opaque. Untrusted metadata and model text never enter transfer decisions. Tests compare the exact disclosed categories with the provider body. |
| Database inconsistency | PASS | Changed event, head or current projection, unauthorized payment mutation, failed write and missing command proof fail closed. Verified historical replay leaves the original database unchanged. |

## Additional coverage

- The parser suite checks every prefix and every one-bit change of a 227-byte payment, plus 1,024 generated frames. A bounded reader rejects oversized vectors, excessively nested type arguments and trailing bytes. These tests are regression coverage, not an exhaustive proof.
- The policy suite compares integer accounting with an independent calculation across 1,200 generated histories. It checks all 144 phase pairs. API tests race cancellation, rulebook changes, team withdrawal and provider completion.
- The checkpoint suite includes 15 membership variants, covering both supported versions, unexpected digest pairs, missing and duplicate membership, header binding, corruption and trailing data. No independent validator quorum is asserted.
- The service compares an approval's original maker and review receipts against its queue projection. Browser tests check maker, Risk, Treasury and auditor roles, signing separation, consent reset when model format changes, sign-out, page hiding, withdrawal and expired decisions.
- The world checks covered all six districts, five guardian close-ups, hover targets, keyboard focus, scroll and orbit takeover. Bounds were 145 draws, 150,000 visible triangles and 2,000 points. Separate measured maxima were 117 draws, 127,432 triangles and 1,970 points. The motion sweep measured 87 flight frames. These are software-rendered regression counts.
- The [PTB map tests](PTB_INSPECTION.md) cover 310–1,200 pixel widths, large graph grouping, lost contexts, retry, keyboard selection and non-WebGL fallback. The Sale Desk exercised manual pool assumptions, price-level and group withdrawal, 3D hover, paper output and a 200-row case.

## Public read evidence

At 11:33 UTC on 28 December 2026 the pinned Testnet service reported epoch 1327 and checkpoint 423032728. The check verified one historical transaction/effects pair against a version 2 checkpoint containing 19 entries. That historical item was independent of the subsequent simulation. One candidate lacked sufficient usable coins. A second 1 MIST instruction produced a 227-byte transaction and two matching checked dry runs. The estimated net fee was 1,988,099 MIST. The deterministic result was ALLOW, five findings were recorded and the case reached AWAITING_APPROVAL. It was cancelled before approval and its reservation was released. The run used 17 public read requests. No wallet credentials or signing request were involved.

## Problems found and corrections

| Observation | Correction and verification |
| --- | --- |
| Initial loopback requests failed with an access error in the earlier environment. | Repeated under working local networking. The complete final API suite passed. |
| Testnet sometimes omitted the outer digest of an otherwise fully bound dry run. | Accept only omission for a canonical byte echo and matching raw and decoded effect digests. The public dry run and negative fixture cases passed. Finality still requires the outer digest. |
| An older archive book, wallet status and service budget could imply unrelated state. | Bound them to the selected journal projection. The stopped simulation now keeps the wallet locked. Browser captures verify the changes. |
| Hidden or paused scenes could be sampled before the final frame settled. | Guard final rendering against hidden documents. Count actual draws after the Gate has settled and compare pixels. Repeated scene-load and world checks, full motion and timed background checks passed. |
| A sale comparison check waited on indirect text. A numeric queue search could match a generated ID. | Assert recalculated net in the preview and search for the full business reference. Both focused repeats and the complete run passed. |
| A file test reselected a duplicate button. The model-format selector included option text in its label. | Target the actual source switch and the labeled combobox. Final team and verification browser suites passed. |
| SQLite test cleanup originally ran before file handles closed. | Close the service first. Automatic approval review blocked deletion of two earlier ignored test databases. The earlier scratch data remains under `build/test-journals`. No application records were removed. |
| First-run Sui CLI initialization created an unused test wallet and printed recovery material. | The affected log was overwritten. No credential was used or copied into project documentation. Treat that test wallet as exposed and never fund it. The local Move tests used synthetic accounts only. |

Node emitted its experimental SQLite notice. React Three Fiber emitted the upstream Three.js Clock deprecation. Forced graphics-loss cases can produce an unavailable extension warning. No unhandled rendering errors were observed in the successful browser checks.

## Visual evidence

[All six districts](../build/mission-1227/world/citadel-districts.jpg) · [Five guardians](../build/mission-1227/world/citadel-guardians.jpg) · [Before and after](../build/mission-1227/world/citadel-comparison.jpg) · [Local preview](../build/mission-1227/preview/03-gate.png) · [Effect map](../apps/web/build/verify/08-effect-map.png) · [Private export check](../apps/web/build/verify/15a-verified-export.png) · [Mobile consent](../apps/web/build/verify/18-phone-consent.png) · [Five specialist priorities](../apps/web/build/team-review/04-priorities.png) · [Risk cases](../apps/web/build/sale-risk/02-risk-cases.png)

Captures and individual logs reside in ignored local build directories. Regenerate them using the test commands on a fresh checkout. The evidence above describes the tested local profiles, not a hosted deployment.
