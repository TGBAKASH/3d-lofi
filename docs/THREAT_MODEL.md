# LOFI CITADEL threat model

Scope reviewed on 28 December 2026. This is a defensive design and validation record. It does not certify production readiness. Read [security invariants](SECURITY_INVARIANTS.md) alongside [test results](ADVERSARIAL_TEST_RESULTS.md).

## Assets and principals

The operator must retain exclusive control of the wallet and independently recognize the intended sender, recipient, amount, network, commands and costs. The system must preserve remaining allowance, reviewer identity, pending obligations, exact unsigned bytes, receipt integrity, policy history, private business terms and the distinction between observed evidence and assumptions.

- **Local operator** controls a private loopback instance. Local processes on that host are trusted. The browser origin alone cannot identify a human.
- **Team maker** requests a payment and remains the only operator eligible to initiate its wallet review. Risk and Treasury decide in order when both are required. Treasury can publish verified transfer policy revisions. An auditor reads records. An eligible non-auditor may reconcile an uncertain outcome through provider evidence.
- **Five specialists** have access only to inputs needed by their functions. They produce findings. The independent controller computes eligibility and the service controls durable transitions.
- **Wallet** is external. It must show the transaction, authenticate its controller and protect private keys. An application cannot prove a human understood a prompt.
- **Testnet provider** supplies chain data. Local checks enforce consistency, identity, freshness and inclusion. Validator quorum signatures are outside this client's checks.
- **Optional providers** supply market data, constrained review topics or public receipt storage. They are outside the trust boundary. Each integration has separate authority and disclosure.

## Trust boundaries and exposures

| Boundary | Information crossing | Protection and residual exposure |
| --- | --- | --- |
| Operator → web app | Instructions, public addresses, references, imported files, optional register and market assumptions | Typed parsers, length bounds, exact units and local file handling. An operator can still enter a wrong address or trust an incorrect source. Browser extensions and screen capture can see displayed data. |
| Browser → local or team API | Structured commands, selected IDs, team tokens when applicable, transient proofs after wallet consent | Loopback checks or authenticated team roles, explicit origin checks, no-store JSON and restricted command shapes. Production exposure requires trusted TLS and sanitized proxy logs. Local mode has no user authentication. |
| Service → SQLite | Original accepted instruction, plan, policy, inspection, unsigned bytes, evidence, timeline and status | Strong write serialization and hash-linked events. Database contents are sensitive plaintext. Restrict host and backup access. A complete rewrite or rollback can evade a co-located head. |
| Service → Testnet | Public sender, coin and transaction IDs, unsigned simulation and, only on a separate authorized submission, transaction and signature | Fixed endpoint, no redirects, digest and object checks, deadlines and independent checkpoint read. The provider sees these requests and can correlate them. A compromised provider could fabricate an internally consistent view. |
| Service → model | Only a separately authorized category summary and a fixed question glossary for Verified transfers | One consented review per case, with a single combined call or up to five separately scoped requests. Disclosure matching, typed response validation and no authority. The provider can infer risk categories. The separate legacy Tribunal has its own disclosure. |
| Browser → Sale Desk adapter | Explicit request for the fixed SUI/USDC source and optional reference trade | Operator size, negotiated quote, position and manual reserve data stay in the browser. Price quotations and visible bids can change or be withdrawn. |
| Operator → public archive | A deliberately selected separate legacy receipt, when publication is configured and explicitly requested | Public data can be copied or retained. A public receipt is a statement, never chain proof. Verified review exports are private downloads with no automatic publication. |

## Failure analysis

| Event or threat | Control and expected safe outcome | Remaining dependency |
| --- | --- | --- |
| Ambiguous, conflicting or deceptive instruction | Consume one complete, plain-text payment sentence. Require asset, amount, network scope, exact address or known alias. Ask for clarification before any draft when resolution fails. | Independent address verification. A directory maintained by an untrusted operator is unsafe. |
| Recipient, asset, amount, object, fee payer or operation changes | Reconstruct the exact native payment. Check raw BCS framing, canonical bytes, argument edges, payment coin, effects and another reader's findings. A mismatch blocks review. | Both decoders depend on the same Sui version and type definitions. |
| A model attempts to authorize, suppress evidence or change a command | Never supply a model result to the rulebook. Verify complete five-role findings, reject contradictory advice or extra fields, and drop stale responses. Imported metadata never becomes a model instruction. | A selected question can still be unhelpful. The user sees the underlying evidence. |
| Simultaneous makers, request retries or duplicate tabs | Bind retry identity and reference, lock exact budget and coin checks, compare versions after each external wait and reserve a single dispatch. A second request can fail, never silently consume the first hold. | Separate databases and wallet activity outside Citadel cannot share this protection. |
| Queue withdrawal, role change, pause or deadline during review | Check the current proof again inside the write transaction. Expire pre-wallet cases. After handoff prevent further authorized service actions while preserving exposure. | Once a transaction has been released, a pause cannot recall bytes already held by an independent wallet or a network request already in flight. |
| Provider timeout, old checkpoint, wrong chain or inconsistent simulation | Use pinned Testnet identity and bounded reads, exact bytes, explicit coin selection, canonical gas and change checks. Reject weak evidence before approval. Keep uncertain post-handoff holds. | Data can change after any successful check. A simulation cannot guarantee the future. |
| Wallet refusal, changed account, lost response or closed tab | Clear transient signature, prohibit repeat handoff, keep the original digest and reconcile. A refusal does not release uncertain exposure. | An unchanged-coin proof may never be available after unrelated wallet activity. The operator may need independent investigation. |
| Wrong returned bytes, forged signature or wrong signer | Compare exact returned bytes and use the SDK's offline verification for the expected sender. Stop on any failure. A submitted digest alone cannot finalize a case. | A compromised wallet or operating system can act outside this workflow. Unsupported signature kinds cannot progress. |
| Failed execution, altered fees or incomplete finality | Verify checkpoint membership and reconcile the asset and gas separately. Count a verified success even when the dry run differs. Release only proven gas-only failure or proven non-execution. Mark an unresolved result pending. | A single fullnode is trusted for validator certification, historical availability and chain truth. |
| Partial database edit, restored snapshot, clock skew or crash | Compare event chain, head and projection, reject impossible timelines and retained coin mismatches, check server time and recover from the same persistent file. Stop new actions on detected inconsistency. | Backups and an independent trusted head are needed against wholesale rollback. Scanning the entire ledger has a growing cost. |
| Copied or edited private file | Recompute the transaction and retained effect arithmetic in the browser. Compare the separate SHA-256 fingerprint if available. Use the original journal for historical replay. A file can never create a payment or clear a hold. | A self-consistent file is not proof of origin. Exported data is readable by anyone who obtains it. |
| Misleading market depth, stale prices, unverified LP or assumed buyer | Label source and age. Recalculate from bounded inputs, test bid removal and adverse scenarios, distinguish partial execution, and withhold missing estimates. No automatic trade or reservation. | A public book cannot prove beneficial ownership, future fill, quote priority or negotiated access. Pool analysis assumes a constant product. |
| Stale scene, disabled WebGL or distracting activity | Mark stale projections explicitly, retain equivalent controls and inspection lists, stop animations when hidden, and offer retry or Operations. Selection never signs. | Software WebGL checks do not establish physical mobile thermal behavior or assistive-technology conformance. |
| Confusion between historical vault and current source | Display legacy limitations. Keep app vault actions simulation-only. In local Move code a current proposal binding, owner execution, current grant and both budgets are required. | The published Testnet package has not been upgraded and may grant broader rights. Direct wallet transfers are outside the vault. |

## Incident response

1. Stop initiating new reviews and submissions when evidence conflicts. If the service is healthy, apply its emergency pause. A local rehearsal pause, service pause and vault pause govern different systems.
2. Preserve the case ID, original digest, UTC timeline, policy version, head and private export. Keep fingerprints in separate trusted storage. Do not transmit tokens, private files or signatures to a support channel.
3. For a wallet or provider interruption, use the recorded digest. Do not create a replacement request until the existing outcome has been independently established. A missing lookup is inconclusive.
4. For journal inconsistencies, isolate writers, preserve the database with its SQLite sidecars and compare with a trusted backup. Verify the clock and original configuration. Use the read-only replay process in [implementation](CORE_MODEL_IMPLEMENTATION.md). An edited projection is insufficient evidence for release.
5. For identity or wallet compromise, secure that account using its own trusted controls and investigate other access. Do not rely on pausing Citadel to prevent actions through other software.
6. Reconcile independently observed payments at their actual checkpoint times. Escalate unresolved discrepancies before resuming. Never suppress a failed check by editing the journal or loosening the inspection.

## Residual deployment work

No production credentials, signed wallet transaction, deployed contract change, hosted model call or live market trade was needed for these checks. Before operating with valuable assets, independently review the wallet integration and deployment, rehearse backup restoration and identity revocation, evaluate provider diversity or certified checkpoints, benchmark history growth, and validate the exact deployed package. The local system does not claim those external guarantees.
