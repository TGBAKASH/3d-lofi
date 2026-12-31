# LOFI CITADEL — Project Handoff

> **Historical handoff from 25 December 2026.** For the current implementation, run instructions, test counts and limitations see [the implementation guide](docs/CORE_MODEL_IMPLEMENTATION.md) and [acceptance record](docs/CORE_MODEL_ACCEPTANCE.md). The current app routes wallet signing through Verified transfers. Vault actions are simulation-only. The earlier Testnet package does not establish the protections in today's [local Move source](docs/MOVE_BEHAVIOR.md). The following material preserves the prior snapshot.

**Updated:** 2026-12-25  
**Workspace:** `c:\Users\tgbak\my-ai-project`  
**Local Servers:** Stopped (restart with `npm run api` and `npm run dev`)

---

## 1. Overview

**LOFI CITADEL** is a Sui-native AI agent security and transaction command center built on the principle:

> **AI can propose. Security controls decide. The wallet owner retains authority.**

It is an npm workspaces monorepo containing:
- A **Summit landing page** with an interactive 3D guardian portrait and **Transfer Lab** (24h rolling window forecast)
- A navigable **3D Citadel** (6 districts, 5 distinct Blender Yeti guardians, 9 architectural GLBs, custom GLSL sky/shield/conduit shaders)
- A practical **Operations Mode** dashboard
- A **deterministic 13-rule policy firewall**, instruction parser, rolling-window forecaster, and 9 red-team attack scenarios (`@citadel/policy`)
- A **Sui Move 2024 vault contract** (`citadel::citadel`) published on Sui Testnet
- An optional **Node 24 TypeScript API** (`@citadel/api`) with evidence persistence, optional external AI advisory adapter, and Walrus Testnet integration

---

## 2. Verification Status (Last Run: 2026-12-25)

| Check | Command | Result |
| --- | --- | --- |
| Policy, parser & forecast tests | `npm test` | **73/73 passed** (`policy.test.ts`: 55, `forecast.test.ts`: 13, `parser.test.ts`: 5) |
| Workspace typecheck | `npm run typecheck` | **Clean** (`@citadel/policy`, `@citadel/api`, `@citadel/web`) |
| Production build | `npm run build` | **Passed** in `1.29s` (`CitadelCanvas` chunk `287.59 kB`, main JS `1,776.80 kB`, CSS `23.32 kB`) |
| Move unit tests | `sui move test --path packages/move/citadel` | **16/16 passed** (`0` failed; 1 suppressed lint warning) |
| Live browser smoke check | `http://localhost:5173/` | **Clean** — Summit UI & `lofi.glb` rendered, `0` console errors, 50/50 requests `200 OK` (including `/api/health`) |
| Git status | `Test-Path .git` | **No `.git` repo initialized** |

---

## 3. Repository Structure

| Path | Contents |
| --- | --- |
| `packages/policy/` | Pure deterministic firewall engine (`engine.ts`), instruction parser (`parser.ts`), 24h rolling window forecaster (`forecast.ts`), canonical address/fingerprint helpers (`canonical.ts`), amount math (`amounts.ts`), defaults (`defaults.ts`), 9 red-team scenarios (`scenarios.ts`), and 73 Vitest tests |
| `packages/move/citadel/` | Sui Move 2024 vault (`sources/citadel.move`), 16 unit tests (`tests/citadel_tests.move`), `Published.toml`, and Testnet tx receipts (`publish.json`, `vault.json`, `grant.json`, `deposit.json`) |
| `apps/api/` | Zero-native-dependency Node 24 TypeScript REST API (`server.ts`, `aiProvider.ts`, `archiveStore.ts`, `walrus.ts`) running on `127.0.0.1:8787` |
| `apps/web/` | React 19 + Vite 8 + TypeScript 5.9 + Zustand + R3F/Three.js + Sui dApp Kit v3 frontend running on `localhost:5173` |
| `apps/web/src/Summit.tsx` | Landing page with `Wordmark.tsx`, `summit.css`, guardian switcher (`01 / 05`), reduced-motion/full-body controls, and `TransferLab` trigger |
| `apps/web/src/TransferLab.tsx` | Local 24h rolling daily limit forecast modal with interactive SVG `WindowChart.tsx` scrubber (never signs or fakes dry runs) |
| `apps/web/src/world/` | `Portrait.tsx` (Summit `lofi.glb` hero), `CitadelCanvas.tsx` (lazy-loaded 3D viewport), `CitadelScene.tsx` (14 Blender GLBs + 5 Yetis), `GlacialSky.tsx`, `ShieldShader.tsx`, `ConduitShader.tsx`, `layout.ts`, `materials.ts` |
| `apps/web/src/components/` | `GatePanel.tsx`, `TreasuryPanel.tsx`, `TribunalPanel.tsx`, `RedTeamPanel.tsx`, `ArchivePanel.tsx`, `ExecutionPanel.tsx`, `WalletButton.tsx`, `ui.tsx` |
| `apps/web/public/models/` | **15 GLBs:** `lofi.glb` (`7,993.8 KB`), 5 distinct Yeti GLBs (`yeti_*.glb`), and 9 Glacial Noir architectural GLBs (`tribunal_monolith.glb`, `citadel_gate.glb`, 4 district stations, wall segment, alpine peak, crystal cluster) |
| `apps/web/public/textures/` | **6 PBR maps:** basalt & snow albedo/roughness/normal PNGs |
| `apps/web/public/*.webp` | `portrait.webp` (`118.6 KB`), `ridge.webp` (`770.9 KB`) |
| `tools/` | Blender 4.2 pipeline (`tools/blender/`), `guardian.mjs` (generates `lofi.glb`), `ridge.py` (generates `ridge.webp`), `verify-ui.mjs`, `summit-check.mjs`, and `screenshots/` |
| `docs/` | `ARCHITECTURE.md`, `SECURITY_MODEL.md`, `DEPLOYMENT.md`, `DEMO_SCRIPT.md`, `DEV_LOG.md` |

---

## 4. Live Sui Testnet References

| Resource | Value |
| --- | --- |
| Package ID (`citadel::citadel` v1) | `0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd` |
| Shared Vault Object ID | `0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d` |
| UpgradeCap Object ID | `0xe3d5e2903ecda747f39dae106c82e18cc688bc7fd205a7e960425f3ec3246130` |
| DeepBook v3 `SUI_DBUSDC` Pool | `0x1c19362ca52b8ffd7a33cee805a67d40f31e6ba303753fd3a4cfdfacea7163a5` |
| Walrus Testnet Publisher | `https://publisher.walrus-testnet.walrus.space` |
| Walrus Testnet Aggregator | `https://aggregator.walrus-testnet.walrus.space` |
| Sui Testnet GraphQL (events) | `https://graphql.testnet.sui.io/graphql` |
| Sui Testnet gRPC Fullnode | `https://fullnode.testnet.sui.io:443` |

---

## 5. Run Commands

```bash
# Start backend API (http://127.0.0.1:8787)
npm run api

# Start web frontend (http://localhost:5173)
npm run dev

# Run policy, parser & forecast tests (73 tests)
npm test

# Typecheck all 3 workspaces
npm run typecheck

# Build policy + web production bundle
npm run build

# Run Move smart contract unit tests (16 tests)
sui move test --path packages/move/citadel
```

Copy `.env.example` to `.env` only if you want to customize endpoints or attach an optional OpenAI-compatible AI provider (`CITADEL_AI_BASE_URL`, `CITADEL_AI_API_KEY`, `CITADEL_AI_MODEL`). Never store private keys or seed phrases in `.env` or AI contexts.

---

## 6. Known Gaps & Recommended Next Steps

1. **Security hygiene:** `opencode.json` still contains a plaintext API key on disk (it is listed in `.gitignore`, but rotate/remove it before sharing the folder). Initialize a `.git` repo when ready.
2. **Sync docs with Dec 25 additions:** `README.md` and `docs/DEV_LOG.md` still cite `60/60` tests and pre-date `Summit`, `TransferLab`, and `forecast.ts`. Update them to reflect `73/73` tests and the new landing/forecast flow.
3. **Move v2 Testnet upgrade:** Local `packages/move/citadel/sources/citadel.move` includes `E_WRONG_VAULT`, explicit `E_NO_AGENT_GRANT`, non-zero deposit check, and `record_audit` (`16/16` tests passing), while Testnet still runs v1. Fund the CLI wallet with `sui client faucet` (dry-run estimated `~1.03 SUI` gas) and run:
   ```bash
   sui client upgrade --upgrade-capability 0xe3d5e2903ecda747f39dae106c82e18cc688bc7fd205a7e960425f3ec3246130 packages/move/citadel
   ```
4. **Summit portrait vs Citadel models:** `Summit` (`Portrait.tsx`) renders one shared `lofi.glb` (`7.99 MB`) and lerps `Accent`/`Fold` material colors per guardian, while the 3D Citadel renders the 5 distinct Blender Yeti GLBs. Consider compressing `lofi.glb` (Draco/meshopt) to improve initial load time.
5. **Swap execution:** `"Swap up to 0.5 SUI for USDC"` parses, runs through the Tribunal/firewall, and references the verified DeepBook v3 pool, but direct wallet-signed swap execution is not yet wired (SUI transfers and Move Vault mutations execute live on Testnet).
6. **Cleanup & minor check:** Remove temporary scratch scripts (`tmp-grpc-test.mjs`, `tmp-sim.mjs`) before submission, and double-check the `ON-CHAIN TESTNET VAULT` readout inside `3D Citadel` (it showed `...` in the Dec 25 static screenshot `tools/screenshots/world-desktop.png` before the async read settled).
