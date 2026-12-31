# LOFI CITADEL implementation guide

Reviewed 28 December 2026. See the [architecture](CORE_MODEL_ARCHITECTURE.md) for the transition table, [security invariants](SECURITY_INVARIANTS.md) for release conditions, [threat model](THREAT_MODEL.md) for trust boundaries and [acceptance checklist](CORE_MODEL_ACCEPTANCE.md) for scope. The [test record](ADVERSARIAL_TEST_RESULTS.md) includes failures and fixes.

## Run the integrated application

Use Node.js 24 or later and npm from the repository root. With a fresh copy install the lockfile dependencies using `npm ci`. The following commands build the workspaces and start one loopback preview.

```powershell
npm run build
npm run preview:local
```

The preview serves the production web build on `127.0.0.1:5175` and proxies the API on a separate loopback port. It ignores configured team identities and external AI credentials. Its practice queue is ephemeral. Its separate local verification journal persists in `apps/web/build/local-preview/verified.sqlite`. Keep this directory private. A normal development API uses `apps/api/data/reviews.sqlite` in local mode. Authenticated team mode shares `apps/api/data/control.sqlite` with its queue.

| Open | Safe first check |
| --- | --- |
| [Inspect bytes](http://127.0.0.1:5175/#verify/bytes) | Select the matching example and then change the recipient. Follow the flagged transfer on the 3D map or its list. These examples use fictional inputs. |
| [Verified transfers](http://127.0.0.1:5175/#verify) | Enter a full public address, a unique reference and one payment instruction. With default rules, `Send 10 SUI to Bob` fails the per-payment cap before a provider read. Bob is an illustrative address with disabled approvals. |
| [Rulebook](http://127.0.0.1:5175/#verify/rules) | Inspect daily, rolling and frequency limits, directory intervals, denylist and pause. Publishing a change invalidates open pre-wallet reviews. |
| [Audit](http://127.0.0.1:5175/#verify/audit) | Select a reference, inspect policy and evidence, and download the private record. Newer snapshots can be compared with the saved file. |
| [Citadel](http://127.0.0.1:5175/#citadel/gate) | Use a local rehearsal or select an actual local journal entry first. Open the Tribunal and choose a guardian. Execution, Treasury and Archive show different portions of that same selection. |
| [Sale Desk](http://127.0.0.1:5175/#risk) | Walk the labeled example or enter real bids manually. Compare stresses, partial fills, staged execution and pool reserves. |
| [Approval queue](http://127.0.0.1:5175/#control) | Compare an example register and switch practice actor. Fictional approvals can never supply a team proof. |

The public read test is optional and uses the pinned Testnet provider. `npm run test:public-read` looks for public coin evidence, tests checkpoint inclusion and attempts an unsigned dry run. It makes a bounded number of reads. An unavailable provider or unsuitable recent samples can prevent a complete run. It never asks a wallet to sign. All other checks below can use local evidence.

## Implementation map

In the table, P is [packages/policy/src](../packages/policy/src), A is [apps/api/src](../apps/api/src) and W is [apps/web/src](../apps/web/src). PASS refers to the stated scope. Live wallet, live AI and deployed code have separate entries in [acceptance](CORE_MODEL_ACCEPTANCE.md).

| Subsystem and status | Entry points and dependencies | Input → output and controlling invariant | Verification and limits |
| --- | --- | --- | --- |
| Plan and scope · PASS | P/`rulebook.ts`, `amounts.ts`, `canonical.ts`. Native BigInt. W/`verify/Verification.tsx`. | One bounded instruction, sender, operator reference, directory and network → exact intent or clarification. Reject rounding, substitution and compound requests. | `rulebook.test.ts`, `verification.test.ts`, `test:verify` passed. English payment grammar only. Unsupported tokens and networks fail closed. |
| Construct and inspect · PASS | A/`testnet.ts`, P/`ptb.ts`, `ptbInspect.ts`, `ptbWire.ts`, `ptbTypes.ts`. Sui SDK 3.2. | Sender-owned coin references, price, epoch and intent → unsigned TransactionData and independent report with commands, objects, edges and digest. Only one native split and one exact transfer can pass. | PTB inspection tests, SDK fixtures, changed-recipient browser view and public dry run passed. [PTB inspector](PTB_INSPECTION.md) documents the wider read-only decoder. |
| Five specialists · PASS for local checks, PARTIAL for model use | P/`specialists.ts`, `saleExposure.ts`, `reviewAdvice.ts`. A/`aiProvider.ts`, `reviewAdvice.ts`, `providers.ts`. | The instruction, bytes, policy, prior exposure, observation and optional simulation → five typed findings, disagreement list and remaining risk. The optional model can rank one question per role in a combined review or two per specialist in separate contexts. | Rulebook, API, team browser and provider failure checks passed. No live model invocation. One combined request or up to five isolated requests per case, selected before consent. The local analyses work without credentials. |
| Authority and storage · PASS | P/`rulebook.ts`, `lifecycle.ts`. A/`verification.ts`, `reviewJournal.ts`, Node SQLite and SHA-256. | Current rules, case version, verified PTB, observation and locked history → four-state decision, named rules and atomic hold. Duplicate principal and gas holds cannot both commit. | Random histories, all phase pairs, multi-process contention, restart, stale rulebook, cancellation and SQLite integrity checks passed. One trusted host and ledger. |
| Team review · PASS | A/`control.ts`, `controlBook.ts`, `reviewJournal.ts`. P/`mandate.ts`. W/`control` and `lib/reviewLink.ts`. | Authenticated maker, business terms, command receipts and ordered votes → expiring team proof for the same maker, reference, amount and recipient. A vote has no wallet capability. | Control, journal, HTTP and `test:team-review` passed. [Queue configuration](APPROVAL_QUEUE.md) uses distinct bearer credentials. Identity provisioning and MFA remain external. |
| Simulation · PASS | A/`testnet.ts` and P/`ptbEffects.ts`, `ptbWire.ts`. Checked SDK gRPC with explicit gas. | Canonical bytes and observation → exact debit, credit, fee, ownership and gas coin movements. Missing, inconsistent or stale evidence cannot reach approval. | SDK transport and integrated public Testnet dry run passed. The provider can change its answer. The app checks again before wallet release and dispatch. |
| Human review and wallet · PARTIAL | W/`verify/useVerification.ts`, `CaseEvidence.tsx`, `Verification.tsx`, `lib/walletAction.ts`, Sui dApp Kit and SDK. A/`verification.ts`. | Exact revision, required acknowledgments and digest → recorded approval. Separate consent → wallet prompt for identical bytes. Offline signature verification binds sender and bytes. Separate submission action. | Browser checks reached the enabled wallet button without pressing it. SDK rejected invalid proof. Local service tests exercised modeled post-wallet outcomes. Real wallet prompts, signatures and submissions remain untested. |
| Delivery and finality · PARTIAL | A/`verification.ts`, `testnet.ts`, `checkpoint.ts`, P/`ptbEffects.ts`. Sui gRPC and `@noble/hashes`. | Single reserved attempt → transaction lookup and independent checkpoint lookup → exact effects, membership, failure or unresolved hold. No automatic retry. | Local delivery and recovery fixtures and public historical checkpoint membership passed. No live submitted case. The fullnode remains trusted for certification. |
| Private audit and independent replay · PASS | P/`reviewFile.ts`, A/`replayReview.ts`, `tools/review-export.mjs` and W/`verify/ByteInspector.tsx`. SDK BCS, Web Crypto and read-only SQLite. | Selected history and original policy → private file plus separate fingerprint. Original journal optionally reproduces rule and specialist outputs at the saved head. Import has no authority. | Ten replay tests, alternate payment, historical policy, damaged storage and browser import at 320 px passed. A file alone cannot authenticate origin, votes or chain state. |
| Risk and liquidity · PASS for calculations, PARTIAL for live attribution | P/`executionCapacity.ts`, `depthResilience.ts`, `sale*.ts`. A/`market.ts`. W/`risk`. | Bids, quantities, explicit costs, time and optional reserve, holding and attribution evidence → fills, scenarios, constraints, storage and private reports. Incomplete fills cannot claim full-ticket proceeds. | Sale, depth, print, replay, source and comparison tests passed. [Model and limitations](SALE_DESK_RISK.md). Manual LP estimates, no guaranteed proceeds, no trading. |
| 3D and accessible controls · PASS on tested profiles | W/`world`, `lib/verifiedScene.ts`, `components/SelectedReview.tsx`, `verify/TransactionGraph.tsx` and `risk/DepthInstrument.tsx`. React 19, Zustand, Three.js, R3F, GLSL, Blender and meshoptimizer. | Actual findings, phases, capacity and decoded dependencies → selectable scenes and equivalent controls. A 3D action can inspect or navigate only. | Six district and five guardian sweeps, adaptive rendering, reduced motion, narrow layouts, fallback and seven-minute soak passed. [Production assets and performance](3D_EXPERIENCE_IMPLEMENTATION.md). Physical hardware remains untested. |
| Move vault · PASS locally | [Local module](../packages/move/citadel/sources/citadel.move), Sui Move and dynamic fields. W/`components/vault`. | Owner policies and agent proposals → owner-only payout under bound revisions, expiry, shared and per-agent accounting. App administration surfaces stop at simulation. | 75 local Move tests passed. [Behavior and layouts](MOVE_BEHAVIOR.md). No publication, upgrade or migration. The older public package may permit wider authority. |

## API and lifecycle

`GET /api/verify` reads the permitted snapshot. `POST /api/verify` accepts exactly one JSON command. Both use no-store responses. Local mode checks host and socket loopback. A configured team requires the operator bearer token. A credential-free team GET requests sign-in. Practice headers and URL parameters are refused. Each successful response carries `authorizesExecution: false`. The UI shows the latest 120 records plus every active case and can select an older ID. The snapshot includes active rules, policy history, budget, health, selected evidence and the verified head.

Use the wire definitions in [lifecycle.ts](../packages/policy/src/lifecycle.ts) and the parser in [verification.ts](../apps/api/src/verification.ts). Commands with an ID and revision use the server's exact current version. A stale page must refresh. A successful create retry with identical terms returns the original case.

| Action | Required fields beyond the action | Effect |
| --- | --- | --- |
| `rules` | Current version, complete next policy | Local operator or team Treasury updates the version and expires pre-handoff cases. |
| `create` | Retry UUID, policy version, sender, instruction, reference | Maker opens a draft. In team mode a matching live approval is mandatory. |
| `select` | Case ID | Read the redacted case, original rules and advisory status. |
| `check` | ID and revision | Preflight, build, inspect, reserve, simulate and compare. |
| `approve` | ID, revision, digest, reviewed flag and threshold flag | Explicit human decision on the displayed transaction. |
| `wallet` | ID, revision and digest | Revalidate, make the hold pending and return the unsigned payload once. |
| `reject` | ID, revision and digest | Record reported wallet refusal. Further signing stops. Confirm non-execution separately. |
| `signed` and `submit` | ID, revision, digest, signature and explicit confirmation | Verify offline at each step. Submission requires the separate SIGNED state and another recheck. Signatures never enter the journal. |
| `cancel` | ID and revision | End a pre-wallet case and release its hold. |
| `reconcile` | ID and revision | Query the original digest. A verified checkpoint or proof of epoch closure with unchanged coins can resolve a pending hold. |
| `advice` | ID, revision, consent and identical provider disclosure | One optional review by the maker. The disclosure selects a combined request or five separate contexts. Failure or a late answer cannot modify payment state. |

Invalid shape, forbidden role, missing entry, stale terms, excessive body, unsupported media and storage failures use HTTP 400, 403, 404, 409, 413, 415 and 503 respectively. A denied payment is also a valid recorded result. Read the selected phase, rule outcomes and failure reason even when the HTTP request itself succeeded.

## Optional model review

The standard preview is entirely deterministic. A separately configured API can use an OpenAI-compatible endpoint via the three `CITADEL_AI_` settings in [.env.example](../.env.example). The operator sees the origin, model, categories and potential cost before choosing a format. Switching formats clears the consent checkbox.

**Combined** uses one request to select a follow-up per role. **Separate specialists** issues at most five bounded sequential requests to the configured model. Each receives its own role prompt, three evidence categories, only its relevant rule IDs and marks, and a fixed glossary. No prior model response, user text, address, amount, object ID or metadata is forwarded. Each reviewer must select two different questions in order of supported severity. The controller validates the selections, orders the panel and supplies the displayed explanations. A malformed response, rate limit, provider change, cancellation or changed review stops later calls. Partial results are discarded. Each case allows a single consented run, recorded separately from payment decisions.

## Reproduce the private audit

1. Select a case, expand the audit trail and choose **Export private JSON**. Retain the SHA-256 fingerprint independently. The file contains full addresses, terms, evidence, timeline and policy. It omits the wallet signature and encoded transaction field.
2. In **Inspect bytes** choose **Private review file**. Supply the untouched file and the separately saved fingerprint. The application re-parses the instruction and timeline, reconstructs the supported payment directly with SDK BCS fields, compares the complete inspection and redoes retained fee, balance and coin checks. An unsupported or mismatched construction cannot produce a positive reconstructed payment. A blocked preflight may have no transaction at all.
3. For a stronger local audit, use the original trusted SQLite file and the same software version. Paths below illustrate a private export already saved under `build` and the loopback journal.

```powershell
npm run review:check -- build/review.json --journal apps/web/build/local-preview/verified.sqlite
```

Optionally append `--sha256` followed by the separately retained fingerprint. This command requires an explicit file. It opens the database read-only, validates sequence numbers and links, replays the selected case using the concurrent exposure history at each decision, matches the saved case, policy and advice at the exported head, and checks the complete current projection. A newer head is allowed. No service, provider or wallet is invoked. File inspection has a 2 MiB limit and requires the original export formatting. A journal comparison cannot establish the integrity of a maliciously replaced database and its head together. Back up the original database and checkpoint trusted heads outside the service.

## Operation and recovery

- Local mode trusts local users and processes. Keep it off public proxies. For shared operation follow the [team instructions](APPROVAL_QUEUE.md). Secure transport, identity rotation and backups are operator responsibilities.
- The review service checks the chain during a request. **Unchecked** means there has been no successful read in this process. **Recent read** describes that process's last observation. The selected review separately shows its own timestamp and validity.
- If the wallet reply, tab or network disappears, retain the hold. Open the same review and use its checkpoint lookup. An uncertain outcome cannot safely be retried. If the original gas references changed and finality is unavailable, preservation of capacity takes precedence over automatic release.
- A storage inconsistency requires an isolated verified backup and reconciliation with independent evidence. No endpoint erases history, changes the current head by hand or frees a disputed pending payment.
- Run `npm test`, `npm run build`, `npm run test:fixtures`, `npm run test:models`, `node --test tools/optimize-models.test.mjs` and `npm run test:browser`. The browser suites use fresh profiles and local fixtures. [Results and reproduction](ADVERSARIAL_TEST_RESULTS.md) separate deterministic fixtures from the public read.
