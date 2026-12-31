# LOFI CITADEL acceptance checklist

Assessed 28 December 2026. **Local implementation and read-only Testnet verification are complete for the supported payment shape. Live signed execution and deployed enforcement remain unverified.** The supported payment is a sender-funded direct native SUI transfer on Sui Testnet. The broader inspector can visualize other PTBs but never pass them to the wallet. The Sale Desk is read-only.

[Open the local preview](http://127.0.0.1:5175/#verify) · [Inspect a transaction](http://127.0.0.1:5175/#verify/bytes) · [Visit the Citadel](http://127.0.0.1:5175/#citadel/gate) · [Study a sale](http://127.0.0.1:5175/#risk) · [Screenshots](../build/mission-1227/preview-pages.jpg)

**PASS** indicates an implemented requirement verified at the stated boundary. **PARTIAL** identifies a narrower scope or outstanding dependency. **FAIL** records an unmet requirement. **NOT TESTED** identifies a condition excluded or unavailable during this work. No aggregate score treats a limited or untested item as passing.

## Evidence index

- [Architecture and state transitions](CORE_MODEL_ARCHITECTURE.md) and [implementation, dependencies, API and replay](CORE_MODEL_IMPLEMENTATION.md)
- [Security invariants](SECURITY_INVARIANTS.md), [threat model](THREAT_MODEL.md) and [adversarial results with source and run logs](ADVERSARIAL_TEST_RESULTS.md)
- [PTB inspection](PTB_INSPECTION.md), [Sale Desk](SALE_DESK_RISK.md), [Move behavior](MOVE_BEHAVIOR.md), [historical deployment](DEPLOYMENT.md), [approval queue](APPROVAL_QUEUE.md) and [3D implementation](3D_EXPERIENCE_IMPLEMENTATION.md)

## Core brief 1–3 · Preservation, lifecycle and specialists

| Requirement | Status | Verification or limit |
| --- | --- | --- |
| Inspect the repository, pending work, current tasks, existing implementation and baseline | PASS | Original commit `aa76741`, 50 modified tracked files and substantial untracked work. Baseline tests and inventory retained under `build/mission-1227/initial`. Initial local connection failures are documented. |
| Preserve uncommitted work and create a recovery point | PASS | All 339 original files in the recovery manifest matched their SHA-256 hashes. All original paths remain present. No reset, checkout, commit or push. |
| Keep the separate project isolated | PASS | Project work and generated evidence stayed within this workspace. GLACIER here names the existing Citadel guardian only. |
| Structured user intent, normalized plan and construction | PASS | Bounded one-payment grammar and exact sender, recipient, asset, units, network, operation and reference. Unresolved or conflicting instructions require clarification. |
| Independent inspection and analysis before deterministic authority | PASS | Original bytes, canonical framing, object/command graph, a separate SDK reader, five typed findings and independent rule evaluation. |
| Policy, budget, checked simulation and effect comparison before human approval | PASS | Atomic service hold, rechecks and explicit human decision. Known violations can stop earlier without network access. |
| Signing, submission, finality and audit stages | PARTIAL | Implemented end to end. Offline integration verifies the post-wallet paths. No live signed outcome was permitted. |
| Explicit states, inputs, failure paths and invalid transitions | PASS | DRAFT, ANALYSING, POLICY_CHECK, SIMULATING, AWAITING_APPROVAL, APPROVED, SIGNED, SUBMITTED, CONFIRMED, FAILED, EXPIRED and CANCELLED. All 144 phase pairs exercised. |
| No specialist can skip a stage or authorize execution | PASS | No authority fields accepted. Conflicts or missing evidence block progress. One positive finding cannot lift another check. |
| GLACIER planner understands payment instructions and detects changed terms | PASS | Amount-first and recipient-first phrasing, aliases, direct addresses, punctuation, decimal limits and conflict checks. Unsupported open-ended instructions stop. |
| ROUTER decodes PTBs, Move targets, packages, objects, shared access and effects | PASS | All seven command kinds and actual balance, gas and ownership changes are inspected. Arbitrary Move behavior cannot be inferred and is ineligible. |
| SENTINEL checks permissions, restrictions, limits, duplicates, expiry and version | PASS | Independent advisory calculation. The authoritative decision is recomputed separately. |
| RIPPLE checks costs, exposure, large requests, freshness and concentration | PASS | Direct payment analysis uses owned balances and maximum gas. Market risk is calculated only in the separate evidence-based Sale Desk. |
| ARCHIVIST challenges the plan, command edges, destination, amount, replay and evidence | PASS | Independently reads SDK inputs and compares little-endian units, address bytes, network, epoch and dry-run credit. Shared SDK remains a dependency. |
| Five optional model contexts and an independent controller | PASS for implementation | Combined or explicitly selected five sequential isolated contexts. A local model adapter verified the exact disclosure, role isolation, two ranked questions per separate role, no partial panel and no authority. Deterministic specialists work by default. |
| Live model quality and availability | NOT TESTED | No real credential, hosted inference or paid service was used. Structured model contributions are limited to choosing supported review questions. |

## Core brief 4–5 · Deterministic rulebook and enforcement

| Requirement | Status | Verification or limit |
| --- | --- | --- |
| Version, audit history, policy validity, emergency pause and expiring recipient grants | PASS | Immutable versions, persisted history and invalidation of pre-wallet cases on replacement. |
| Recipient allowlist, denylist and exact address comparison | PASS | Denial takes precedence. Unknown, expired, substituted and self recipients stop. |
| Asset, operation, network, contract and package restrictions | PASS | Native SUI, exact decimal scale, one payment, pinned Testnet genesis and no package interactions. A permissive policy cannot expand the supported transaction shape. |
| Per-transfer, calendar-day, rolling and frequency limits | PASS | Integer MIST, UTC midnight, configured rolling periods, request count and earliest calculable openings. |
| Threshold and cumulative recipient exposure | PASS | Elevated exposure requires another acknowledgment. The team mandate independently requires ordered reviewer votes. |
| Settled, reserved, pending, failed, expired and concurrent accounting | PASS | Exact hold, locked budget and gas IDs. Independent processes cannot duplicate reservations. Unresolved obligations survive calendar resets. |
| Retries, duplicated requests and replay | PASS | Bound UUID, business reference, recipient and principal comparison, prior digest and single submission reservation. |
| ALLOW, DENY, REQUIRE_HUMAN_APPROVAL and INSUFFICIENT_DATA | PASS | Every evaluated rule carries a mark, evidence and explanation. The decision includes version, time, passing, failing and missing IDs. |
| Reject substitution, incorrect decimals, hidden transfers, object or permission changes and stale data | PASS | Actual PTB and effect allowlists, independent reader, malformed provider and disagreement tests. |
| Explain budget limits and avoid unsupported reset times | PASS | Reports remaining capacity, amount required and conditional time by window. Uncertain wallet exposure has no invented expiry. |

## Core brief 6 · Sale Desk

| Requirement | Status | Verification or limit |
| --- | --- | --- |
| Order-book depth and liquidity by level | PASS | Imported, manual and clearly labeled illustrative bids. Up to 200 user-entered levels, price grouping and visible fill trace. |
| Optional public book and trade adapters | PARTIAL | Data-source, timeout, validation and caching branches verified with fixtures. Live Mainnet and external exchange reads excluded. |
| AMM reserve liquidity, pool fees and LP withdrawals | PASS for declared model | Manual constant-product reserves, fee, source time, LP shares, adverse price and joint stress. |
| Independent live pool ownership or concentrated-liquidity discovery | NOT TESTED | No automatic LP discovery or owner verification. Manual attribution is labeled. |
| Depth changes, liquidity concentration and top provider departure | PASS | Case comparison, per-level removal, best/worst withdrawal bounds and optional ranked manual provider groups. |
| Impact, execution price, slippage, costs, minimum net and partial execution | PASS | Exact integer walk. A short fill preserves unsold inventory without claiming full net proceeds. |
| Normal, liquidity reduction, leading provider exit, adverse movement, partial execution and tolerance breach | PASS | All six scenarios plus joint shocks and a failed outside leg. Boundary calculations distinguish average slippage from fees. |
| Large-holder exposure, stale or missing information | PASS | Supplied holding and residual mark risk. Sources, timestamps, missing comparator and missing depth remain explicit. |
| Staged execution and other sources | PASS | 2–12 stages with explicit refill, extra per-stage cost, price path, manual pool and bounded outside allocation. |
| Transparent assumptions, reproducible export, no guarantees or automatic trading | PASS | A saved result is recalculated. Buyer access and future fills are never promised. No order or wallet path. |

## Core brief 7–9 · Approval, custody, simulation and evidence

| Requirement | Status | Verification or limit |
| --- | --- | --- |
| Real preflight, checked simulation and object effects | PASS | Public Testnet 1 MIST dry run, 227-byte PTB and identical repeat. Five findings, estimated net fee 1,988,099 MIST. Cancelled before approval. |
| Preview intended and actual transfer, recipient, spending, receipts, calls, coins, risks, fees and limitations | PASS | Browser comparison, simulation and gas panels, graph, technical detail and plain-language stops. |
| Revalidate before signing and submission | PASS on fixtures | Recheck network, epoch, policy, ownership, approvals, digest, simulation and held gas. Changed evidence blocks release. |
| Explicit human approval independent of ALLOW | PASS | Required review checkbox and additional threshold consent. The wallet button is separate and unavailable for fictional recipients. |
| User-controlled wallet, no automatic signer, exact returned bytes and sender | PASS for app controls | Sole wallet call in `useVerification.ts`, SDK offline verification and single delivery call in `testnet.ts`. No key in the application or model input. |
| Actual wallet display, signature, signed broadcast and a new receipt | NOT TESTED | No wallet was asked to sign. Synthetic post-wallet tests use a deliberately invalid marker accepted only by the isolated test adapter. |
| Independent finality verification and divergent receipts | PARTIAL | Local success, divergence, gas-only failure, missing receipt and closed-epoch checks passed. Public historical checkpoint membership verified. Validator certification depends on the fullnode. |
| Audit trail, explanation, health, times, policy and operation history | PASS | Linked events, original instruction, normalized intent, findings, decisions, simulation, approval, digest, holds, final effects and failures. Private JSON, local digest reproduction and read-only historical policy replay. |
| Sensitive information, logs and investigator recovery | PASS for application | Redacted errors, no persisted signatures, separate category-only consent and private downloads. Protect database, exports and operator host separately. CLI setup incident recorded below. |
| Local vault hardening | PASS locally | Owner-only execution, original proposal binding, grant revisions, expirations, anti-replay and period counters. 75 local Move tests passed. |
| Historical Testnet vault parity | NOT TESTED | No deployment or upgrade. The earlier package may allow agent execution. App administration controls stop at simulation. |

## Core brief 10–15 · Testing, product delivery and boundaries

| Requirement | Status | Verification or limit |
| --- | --- | --- |
| All 28 requested adverse cases and safe failure behavior | PASS at tested boundaries | [Case-by-case results](ADVERSARIAL_TEST_RESULTS.md#required-adverse-cases) identify each condition, including mock wallet refusal, replay, model disagreement, metadata and storage faults. |
| Unit, integration, end-to-end, property and parser tests | PASS | 691 workspace tests, 12 SDK fixture tests, one optimizer test, 75 local Move tests. Full browser sweep 36/36, then both affected review suites passed after the last AI option update. |
| Agent activity, inspection, rules, budget, recipient controls, risk, approval, audit, failure and health UI | PASS | Verified transfers, rulebook, byte and private file inspector, audit, Sale Desk and journal-backed 3D selection. Controlled examples stay labeled. |
| Coordinated work, rate limits and independent review | PASS | Distinct PTB, market and 3D work integrated into the controller. Requests are bounded. A failed or rate-limited review does not run indefinitely. |
| Six requested core documents and separate 3D guide | PASS | Linked above. Implementation tables cover files, dependencies, input/output contracts, enforcement, tests and limits. |
| No live signing, transfers, spending, deployment, upgrades, ownership changes, purchases or publication | PASS | Development, private fixtures, local browser tests, Testnet reads and unsigned simulation only. |
| No project data loss or unauthorized version-control action | PASS | Original archive rechecked, all original paths present, original commit preserved. Automatic approval blocked removal of two ignored test databases. They remain local. |
| No sensitive material in ordinary tooling output | FAIL | First-run Sui CLI setup unexpectedly generated an unused test wallet and printed recovery material. The affected log was overwritten. Treat that wallet as exposed. It was never used for signing, funded by this work or included in an artifact. |
| Original 12-hour deadline | FAIL | The requested time passed before integrated verification and the documentation were complete. Work resumed after interruptions. |

## 3D brief · Engineering and visual acceptance

| Requirement | Status | Verification or limit |
| --- | --- | --- |
| Audit existing assets, textures, shaders, animation, lights, navigation and actual rendered output | PASS | Original kit retained. [Rendered comparison](../build/mission-1227/world/citadel-comparison.jpg) and [technical record](3D_EXPERIENCE_IMPLEMENTATION.md). |
| Substantial environmental improvement and six distinctive districts | PASS | Original ten-part Blender kit, layered terrain, animated instruments, lighting, surface maps, reflections, snow, banners and furnace particles. [District sheet](../build/mission-1227/world/citadel-districts.jpg). |
| Five identifiable guardians, behavior, gestures and selection | PASS | Seven-joint runtime rigs, role props, lamps and selectable evidence. [Guardian sheet](../build/mission-1227/world/citadel-guardians.jpg). |
| World responds to decisions, simulation, approval, capacity and archived case | PASS for local journal | Selected service record drives the Tribunal, Execution, Treasury and Archive. Team data stays in the authenticated workspace. Animations never grant approval or invent a completed operation. |
| 3D transaction stages, transfers, Move calls, packages, dependencies, shared objects and unexpected changes | PASS | Real decoded graph, bound effects, flags, filters, grouping, orbit, zoom, hover, selection and linked 2D record list. |
| Hover, scroll, transitions, reduced motion and manual camera control | PASS on tested profiles | Paused and moving sweeps, pointer takeover, keyboard controls, responsive menus, loading states and motion preferences. No forced delay for simulated activity. |
| Original Blender workflow and material or geometry optimization | PASS | 35,084-triangle original kit, ten named parts, 1,268,844 packed bytes. Static mesh data with articulated runtime parts. Retained texture maps and vertex shading. |
| Camera and visual consistency | PASS on reviewed captures | Alpine identity, restrained functional colors, mechanical focus and matched screen typography. Screens were inspected. Independent artistic sign-off remains subjective. |
| Lighting, shadows, optics and atmosphere | PASS for chosen approach | PBR surfaces, reflection environment, fog, custom shaders and cadence-limited shadows. No full volumetric ray tracing or physically traced refraction. |
| Lazy loading, packing, LOD, instancing, culling, bounded draws and adaptive resolution | PASS | 18 assets validated. Separate maxima of 117 draws, 127,432 triangles and 1,970 points on measured stationary profiles. |
| Memory management, disposal, scene cleanup and hidden rendering | PASS for tested behavior | Context recovery, retries, idle draw counts, interrupted loads and timed hidden-tab tests passed. Resolved source assets are cached. |
| Desktop, mobile, narrow landscape, reduced motion and WebGL failure | PASS on emulation | Responsive screenshots, 320-pixel controls, compact landscape, list fallback, Operations access and retained draft. |
| Physical phone performance, long GPU soak, assistive-technology certification | NOT TESTED | Local Chrome used software WebGL. The seven-minute browser test measures release and paint behavior only. |
| Navigate every district, inspect clicks, hover, scroll, camera, loading, console and rendering | PASS | Full browser run, targeted motion sweeps and the local preview. No major rendering errors observed. Known dependency warnings appear in the test report. |
