# Glacier in this checkout

Audited 28 December 2026 UTC, before implementation. The selected root is `C:\Users\tgbak\my-ai-project`. Its product calls itself LOFI CITADEL. This is the only project being changed.

## Recovery point

- Original branch `main`, HEAD `aa76741ba8f05612a094279aa6b8d4c517743e13`. The index was clean. There were 56 modified and 316 untracked files. A branch alone would have missed most of this application.
- Created local branch `glacier/liquidity-intelligence-20261228` without staging or discarding changes. Copied and individually SHA-256 checked 438 files, 42,767,124 bytes, in ignored `build/glacier-baseline-20261228/files`. The adjacent inventory records the original status and hashes. The local copy excludes ignored files, the example environment file and two compiled Python caches. Keep the backup if cleaning build output. Recover an individual file only after comparing it with its current version.
- The inventory included 269 files in apps, 67 in packages, 78 in tools, 21 in docs and six at the root. This includes the existing untracked work. No other project was imported.

## Runtime and storage

| Layer | Inspected behavior |
| --- | --- |
| Root | npm workspaces, Node 24.14.0, npm 11.9.0, Windows PowerShell, Sui CLI 1.86.1. TypeScript 5.9.3. `npm ls --depth=0` initially reported a missing local @citadel/api junction even though the lock and folder contained it. |
| Web | Vite 8.4.5 proxies /api to loopback 8788. React 19.3.1, Zustand 5.1.1 hash routing and ledger, TanStack Query 5.108.9, Inter and Space Grotesk. App.tsx and lib/store.ts own Summit, Operations and Citadel, with separate lazy views for #risk, #verify and #control. |
| Wallet | @mysten/sui 3.2.0 and @mysten/dapp-kit-react 3.0.6. Extension wallet only, no auto-connect or stored session. lib/sui.ts binds Testnet. lib/chain.ts uses gRPC for balances, dynamic fields, objects, simulation and receipt lookup, GraphQL for recent events. |
| Rendering | Three 0.188.0, R3F 9.8.2, 18 GLBs and six textures. Portrait and CitadelCanvas use demand rendering, motion controls, failure handling, camera and scene budget. ConduitShader, ShieldShader and GlacialSky have separate shader logic. RiskDesk uses an interactive WebGL depth instrument with a 2D fallback. |
| API | Node HTTP, native TypeScript stripping, bounded JSON, origin checks, no-store responses. server.ts serves health, evidence, propose/evaluate, tribunal, redteam, Walrus publication, market/sui-usdc, control and verify. The market reader requests a fixed public DeepBook L2 book and optional independent trade. |
| Identity and storage | Browser ledger and recovery copies, JSON evidence capped at 500 records, SQLite control book and review journal. Local practice actors are loopback only. Team mode verifies a bearer token against a configured operator digest. Direct local review also checks Host. A signed-in team operator and a wallet owner are distinct. |
| Policy and Move | @citadel/policy implements exact fixed-point sale and transfer arithmetic, rules, forecasting and PTB interpretation. One Move 2024 package, citadel, with vault, limits, grants, proposal binding, pause, audit and tests. Earlier Testnet receipts cannot establish current source behavior. |
| External services | Deterministic advice with optional disclosed OpenAI-compatible advice. Explicit Walrus publication. CITADEL_* and WALRUS_* configure the server, VITE_CITADEL_* supplies public object IDs. Git ignores local secrets, opencode.json, runtime data and build output. No credentials needed for the baseline. |
| Delivery | tools/preview-local.mjs serves an isolated built preview on 5175. Existing deployment docs describe Testnet artifacts. No managed production database or cloud deployment pipeline is defined here. Tests use Vitest, node:test, browser scenarios through playwright-core and Move tests. |

## Baseline verification

`npm test` passed 277 policy, 177 API and 237 web cases (691 total). `npm run typecheck` passed in all three workspaces. Local transcripts are in `build/glacier-qa/baseline-*.log`. The existing README and CORE_MODEL_* docs match the more recent Testnet restriction. The earlier HANDOFF describes older behavior. See [feature map](EXISTING_FEATURE_MAP.md) and [implementation risks](KNOWN_TECHNICAL_DEBT.md).
