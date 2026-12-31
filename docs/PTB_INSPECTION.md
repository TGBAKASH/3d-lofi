# Sui payment inspection and evidence

A programmable transaction block (PTB) is the sequence of commands and references inside a Sui transaction. Citadel checks the fully resolved transaction bytes, including the sender, gas payer, individual gas coin references and expiration. Each result describes a specific observation. The surrounding controller retains responsibility for permissions, reservations, freshness, approval and the wallet handoff.

## Components

| File | Role |
| --- | --- |
| [ptb.ts](../packages/policy/src/ptb.ts) | Public functions, limits and SDK read mask |
| [ptbTypes.ts](../packages/policy/src/ptbTypes.ts) | JSON-safe reports, inputs, commands, issues, object and balance changes, graph nodes and edges |
| [ptbWire.ts](../packages/policy/src/ptbWire.ts) | Bounded framing and canonical SDK BCS round-trip checks for transaction and effects bytes |
| [ptbInspect.ts](../packages/policy/src/ptbInspect.ts) | Typed argument resolution, package discovery, intent comparison and supported payment shape |
| [ptbEffects.ts](../packages/policy/src/ptbEffects.ts) | Checked simulation, object and balance reconciliation, finality and comparison with the dry run |
| [ptbGraph.ts](../packages/policy/src/ptbGraph.ts) | Display-only relationships between actual command arguments, recipients, objects and balance changes |
| [TransactionMap.ts](../apps/web/src/verify/TransactionMap.ts) | Digest binding, filtering, marker layout, exact technical fields and link traversal |
| [TransactionGraph.tsx](../apps/web/src/verify/TransactionGraph.tsx) and [transaction-graph.css](../apps/web/src/verify/transaction-graph.css) | React map, responsive controls, keyboard selection, list and recovery after graphics failure |
| [TransactionScene.ts](../apps/web/src/verify/TransactionScene.ts) and [TransactionArt.ts](../apps/web/src/verify/TransactionArt.ts) | Three.js scene, camera, picking, procedural geometry, contour shader and cleanup |
| [ptb-fixture.mjs](../tools/ptb-fixture.mjs) | In-memory test transport using real gRPC-web framing and the installed Sui SDK |
| [Inspection tests](../packages/policy/test/ptbInspection.test.ts) and [effects tests](../packages/policy/test/ptbEffects.test.ts) | Exact intent, malformed transaction, object, fee, status and receipt checks |
| [Graph tests](../apps/web/test/transactionGraph.test.ts) | SDK evidence, record grouping, label accuracy, geometry, ownership and mismatched results |

The inspection code uses the existing `@mysten/sui` 3.2 SDK, the local integer and address utilities and standard JavaScript. The browser component uses the existing React, Lucide and Three.js dependencies. These modules have no signer, storage, model client or network transport. The synthetic fixture is test-only and has no external fallback.

## Calling contract

1. Construct a `PaymentIntent` independently from the operator's instruction. `sender` and `recipient` are distinct, nonzero Sui addresses. `amount` is a positive canonical decimal string in MIST within the Move u64 range. One SUI is exactly 1,000,000,000 MIST. When supplied, `asset`, `decimals` and `network` must be `SUI`, `9` and `testnet`. Pass the independently observed epoch as a string in `epoch` to require an exact match.
2. Resolve a Testnet transaction with sender-owned native SUI coin references and an explicit `Epoch` expiration. Call `inspectPtb(bytes, expected)`. An inspection without an independent instruction can describe the PTB, but its `ok` flag stays false. Require `decoded` and `ok`, then run independent deterministic policy, gas and budget checks on that exact digest.
3. Request `client.simulateTransaction({ transaction: bytes, include: PTB_INCLUDE, checksEnabled: true, doGasSelection: false })` and pass the raw SDK result to `checkPtbSimulation(expected, bytes, result)`. Require a verified successful result. A simulation can become stale or differ from eventual execution. Keep the original evidence and revalidate the current account, provider, epoch, policy, reservation and exact bytes before any wallet prompt.
4. Following a separate human decision and wallet action, use an independent `client.getTransaction({ digest, include: PTB_INCLUDE })` lookup. Pass its result, the original intent with the reviewed epoch, the original bytes and the stored simulation to `checkPtbFinality(expected, bytes, result, simulation)`. A later lookup can occur in a new epoch. Check the receipt's execution epoch against the original payment.
5. Use `buildPtbGraph(report, effects)` to attach observed changes to the same transaction. The graph omits effects with a different digest. Unsupported or suspicious nodes remain visible. A missing or computed destination never becomes a guessed address.

Always use a pinned Testnet client and check its chain identity independently. `Epoch` contains a maximum valid epoch and carries no chain identifier. Expiration protects against future execution after that epoch. It cannot rule out a prior submission. An absent lookup or a wallet timeout leaves the outcome unresolved. A caller must also compare checkpoint times and heights with its own trusted observations. The pure checker validates the field shapes and the original review epoch.

## What the bytes can establish

The inspector accepts the complete `TransactionData::V1` programmable transaction encoding. It bounds the frame before calling the SDK and requires the reserialized bytes to match exactly. The SDK computes the transaction digest from those bytes. The inspector understands all seven PTB command kinds, including Move target packages, modules, functions, generic type packages, published module counts, upgrade tickets and package dependencies. It identifies owned or immutable object references, receiving objects, shared access and initial versions, funds withdrawals, gas inputs and argument dependencies.

Pure bytes only acquire a type when a command gives them a known interpretation. The amount is read as an eight-byte little-endian u64 and the recipient as a 32-byte Sui address. An arbitrary Move argument stays opaque. A transfer value is attributed only to intact outputs of the immediately preceding gas split. A computed value, intervening Move operation or different coin source can preclude determining the transferred asset or amount.

The only eligible operation uses exactly two pure inputs and two commands.

- `SplitCoins` takes the gas coin and an array containing input 0.
- `TransferObjects` sends only nested result `[0, 0]` to input 1.

Every additional input, transfer, Move call, shared interaction, package write, object substitution, self-payment, asset mismatch or unsupported expiration blocks this payment path. Multiple sender-owned gas coins are allowed when each reference is distinct and verified. Sponsored gas, address balances, coin-reservation references and substitute gas stop the review. More general PTBs are inspectable without gaining payment eligibility. No arbitrary Move function is interpreted as safe because of its name or package.

The product limits are 128 KiB per BCS frame, 512 transaction inputs, 256 commands, 2,048 command arguments in total, 256 gas coin references, 16 KiB per pure input, 512 type tags and 16 nested type levels. These are inspection limits. Some valid Sui transactions exceed this supported scope. Unknown variants, inconsistent lengths and incomplete frames return structured issues. The effects reader independently limits vector lengths and work before the SDK processes them.

## Simulation and finality

`PTB_INCLUDE` requests transaction BCS, effects, object types, balance changes and events. The checker binds the echoed transaction, digest, effects digest reference, sender, status and epoch. It reconciles the decoded `TransactionEffects::V2` with canonical raw effects BCS and vetoes unexpected events, unchanged shared objects, inconsistent dependencies and incomplete gas or object information.

A Testnet simulation can omit the outer transaction digest. The dry-run checker accepts only an absent field with a byte-for-byte canonical echo and the correct transaction digest in the decoded and raw effects. A null, changed or missing finality digest remains ineligible. A successful public Testnet dry run reproduced this case.

A final transaction lookup by itself cannot release a service hold. The [Testnet adapter](../apps/api/src/testnet.ts) verifies current chain identity and checkpoint bounds. It separately reads the checkpoint, [checks typed digests and raw contents](../apps/api/src/checkpoint.ts) and requires the transaction and effects to be present together exactly once. Both checkpoint content formats are covered locally. Validator certification still depends on the fullnode.

The primary gas coin must begin with the selected owner, version and digest and remain with the sender. Each additional gas coin must be consumed in the gas merge. A successful payment creates exactly one new native SUI coin owned by the intended recipient. Every write must use the expected Lamport version. Unexpected objects, shared ownership, object-owned outputs, amount changes and unsupported asset types stop verification.

Net gas in MIST is computation cost plus storage cost minus the storage rebate. The non-refundable amount is already excluded from the rebate. Negative net gas can occur. The recipient's credit must equal the full payment, and the sender's delta must equal the negative of principal plus net gas. A failed checkpoint can establish only a gas-only sender change with no payment coin or recipient credit. The checker rejects duplicate balance rows, missing evidence and unrelated assets.

| Result | Meaning and handling |
| --- | --- |
| `ok=true`, `verified=true`, `status=success` in simulation | The dry run matched the selected payment. Continue to the controller's remaining checks. |
| `ok=true`, `matchesSimulation=true` in finality | The checkpoint matches the principal, fees, balance rows and object identities, versions, digests and owners from the simulation. |
| `verified=true`, `status=success`, `ok=false` in finality | The checkpoint independently supports the intended payment but the stored simulation is absent or differs. Preserve the observed spend and escalate the discrepancy. Do not automatically retry. |
| `verified=true`, `status=failed` in finality | The checkpoint confirms a failed payment with gas-only effects. Account for fees separately. |
| `verified=false` | No conclusive matching evidence. Before signing, stop. After a possible handoff, preserve the unresolved reservation pending reconciliation. |

The checker trusts the client's selected fullnode as an observation source. It cannot authenticate an arbitrary exported JSON report, attest the node's honesty or independently verify validator consensus. Capture SDK responses inside the trusted controller, protect stored evidence, and never accept a model or browser assertion as an observed chain result. Reports omit signatures, raw transaction payloads, module bodies, provider error text and opaque pure values. Addresses, amounts and object identifiers remain sensitive business information.

## Interactive transaction map

Pass the decoded `report: PtbReport`, an optional `effects: PtbEffects | null` and the app's `motion: boolean` preference to `TransactionGraph`. Supply fresh immutable observations. The component rebuilds relationships from the report fields, ignoring its cached graph. It withholds effects with a missing or different digest and displays a warning. A rejected frame produces an explanation without illustrative records. The map does not grant approval, invoke a provider or call the wallet.

For a direct payment, follow the central route from the sender through gas, split and transfer to the destination. The additional markers identify inputs, coin writes and account changes. An arrow represents a decoded dependency or observed relationship. The header distinguishes transaction bytes, simulation and receipt evidence. A failed checkpoint can still show the original intended transfer alongside the observed gas-only result. The original command by itself never proves a credit. When an observation fails verification, the entire effects set is marked for review, and an unexpected owner receives priority.

Select a miniature, its label or an entry in the record selector. The detail view exposes complete addresses, exact MIST values, gas components, Move targets, arguments, owner kinds, versions and digests as available. Connected-record buttons follow the original directed edges, including links outside the current filter. More than 15 visible records trigger grouping by kind. The first two commands and inputs stay independent. Repeated links between the same two groups share one arrow. Internal links in a group remain available through individual records. Group selection preserves the complete underlying records. The list shows up to 32 entries per page.

The procedural scene uses combined vertex-coloured surfaces, instanced shadows, snow ridges and an analytic contour shader. It loads near the viewport and renders on demand. Render resolution is capped at 1.75 device pixels per CSS pixel. Disabling motion makes camera changes immediate. Obscured or colliding labels may hide during orbit or magnification. Reset the camera or use the list to reach every record. Missing WebGL 2, a lost context or a failed scene import switches to the list. Retrying 3D creates a new context. The component releases observers, listeners, GPU resources and outstanding frames on close.

## Verification record

The focused run on 27 December 2026 UTC passed the policy TypeScript check and all 48 tests in the two PTB suites. On 28 December the web TypeScript check and all 11 graph tests passed. The fixtures exercise real SDK serialization and transport against a local synthetic ledger. No transaction was signed, submitted or deployed.

```powershell
npm run typecheck --workspace @citadel/policy
npm run test --workspace @citadel/policy -- ptb
npm run typecheck --workspace @citadel/web
node --test apps/web/test/transactionGraph.test.ts
```

| Check | Result | Coverage |
| --- | --- | --- |
| Direct SUI shape and exact intent | PASS | One MIST, u64 boundaries, wrong beneficiary, token, decimals, network, epoch, gas, extra actions and altered references |
| Generic PTB inspection | PASS | Seven command kinds, typed package dependencies, shared read and write inputs, receiving and owned object references, withdrawals, computed destination, unknown pure metadata |
| Bounded malformed input | PASS | Every prefix and every one-bit mutation of the 227-byte test payment, 1,024 generated frames, oversized vectors, recursive tags, trailing or truncated records |
| Simulation and finality through the SDK | PASS | Offline gRPC transport, gas selection, multiple coins, rebates, checkpoint, receipt replay, object ownership, unsupported events, mismatched raw effects, provider outage |
| Display evidence | PASS | Stable graph nodes, real edges, unexpected owners and parent objects, unverified and mismatched effects, omission of arbitrary error text |
| Graph data and geometry | PASS | All filters, every grouped record and link, exact negative fees, one MIST and above-safe-integer amounts, 761-record input, finite vertices, normals and colours |
| Isolated browser transaction map | PASS | Chrome with software WebGL 2, 310–1,200 px viewports, all 12 direct-payment labels at rest, 221 records grouped into 12 markers, selection, keyboard access, link traversal, orbit, zoom and reset |
| Failure and performance checks | PASS | Mismatched digest, flagged Move call, unexpected owner, forced context loss, retry, no WebGL, reduced motion, no offscreen or unchanged idle draws, zero browser errors or external requests |
| User wallet and live signed transfer | NOT TESTED | Outside the permitted test scope |
| Integrated route and read-only Testnet evidence | PASS | The separate [integrated checks](ADVERSARIAL_TEST_RESULTS.md) exercised the production route, historical checkpoint membership and a repeated public dry run. |
| Hosted deployment and physical devices | NOT TESTED | The integrated browser checks used local servers and software rendering. |

The local browser run used an isolated Vite production build and synthetic reports from the SDK fixture. At a 1,200 px viewport the initial eight-record view used 19 draw calls and 7,700 triangles. The 12-record simulation used 29 draws and 11,348 triangles. The 13-record ownership mismatch used 34 draws and 14,236 triangles. These are observed scene counts for particular inputs. They do not establish frame rates on physical mobile GPUs. The local verification folder `build/mission-1227/ptb/` contains the private runner and 17 captures, including `02-simulation.png`, `03-flagged.png`, `04-mobile.png`, `06-large.png`, `09-wrong.png`, `16-reduced.png` and `17-no-webgl.png`. These generated files are excluded from the source tree.
