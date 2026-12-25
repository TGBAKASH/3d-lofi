# LOFI CITADEL

**Sui-Native AI Agent Security & Transaction Command Center**

> **AI can propose. Security controls decide. The wallet owner retains authority.**

LOFI CITADEL is a full-stack Sui Testnet security product with a custom **Blender 4.2 + GLSL Glacial Noir 3D world**, a deterministic policy firewall (`@citadel/policy`), a Sui Move on-chain vault (`citadel::citadel`), an optional Node 24 TypeScript API (`@citadel/api`) with Walrus Testnet integration, and a fast **Operations Mode** alongside the **Immersive 3D Citadel**.

---

## Architecture at a Glance

```mermaid
flowchart LR
    U[Wallet Owner] -->|Instruction / Approval| UI["Web App (@citadel/web)<br/>Immersive 3D + Operations Mode"]
    UI -->|Parse Instruction| P["@citadel/policy<br/>parser.ts + engine.ts (13 Rules)"]
    UI -->|Advisory Only| Y["Yeti Tribunal<br/>GLACIER · SENTINEL · ROUTER · RIPPLE · ARCHIVIST"]
    UI -->|Dry-Run & Sign| SUI["Sui Testnet (gRPC + GraphQL)<br/>citadel::citadel Vault"]
    UI -->|Optional Persist / AI / Walrus| API["API (@citadel/api)<br/>Port 8787"]
    API -->|PUT /v1/blobs| W["Walrus Testnet<br/>Decentralized Evidence Archive"]
```

---

## Monorepo Layout

| Path | Description |
| --- | --- |
| `packages/move/citadel/` | Sui Move 2024 vault & policy contract (`16/16` unit tests passing, live on Testnet) |
| `packages/policy/` | Deterministic 13-rule firewall engine, instruction parser & 9 red-team attack scenarios (`60/60` Vitest tests) |
| `apps/api/` | Optional Node 24 TypeScript REST API (evidence archive, optional OpenAI-compatible AI adapter, Walrus publisher) |
| `apps/web/` | React 19 + Vite 8 + React Three Fiber + Sui dApp Kit v3 frontend (6 interactive districts + Operations Mode) |
| `tools/blender/` | Python asset pipeline for Blender 4.2 LTS generating PBR textures, 5 Yeti GLBs, 9 architectural GLBs & Cycles OPTIX renders |
| `docs/` | Architecture, Security Model, Deployment Receipts, Demo Script & Development Log |

---

## Quick Start

**Prerequisites:** Node.js `>=20` (tested on `v24.14.0`), npm `>=10`. Optional: Sui CLI `1.86+`, Blender `4.2 LTS`.

```bash
# 1. Install dependencies
npm install

# 2. Run automated policy & parser tests (60 tests)
npm test

# 3. Typecheck all workspaces (@citadel/policy, @citadel/api, @citadel/web)
npm run typecheck

# 4. Run Move smart contract tests (16 tests, requires Sui CLI)
sui move test --path packages/move/citadel

# 5. Start the web app (http://localhost:5173)
npm run dev

# 6. Optional: start the backend API (http://127.0.0.1:8787)
npm run api
```

Copy `.env.example` to `.env` if you want to customize endpoints or attach an external OpenAI-compatible AI provider for advisory commentary. **Never put private keys or seed phrases in `.env` or AI contexts.**

---

## Live Sui Testnet Deployment

| Resource | Address / ID |
| --- | --- |
| Published Package (`citadel::citadel` v1) | `0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd` |
| Live Shared Vault | `0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d` |
| Verified DeepBook v3 `SUI_DBUSDC` Pool | `0x1c19362ca52b8ffd7a33cee805a67d40f31e6ba303753fd3a4cfdfacea7163a5` |
| Walrus Testnet Publisher | `https://publisher.walrus-testnet.walrus.space` |

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for exact transaction digests and upgrade instructions.

---

## Honest Limitations

- **Move v1 vs hardened source:** The live Testnet package is v1 (`0x4503...`). Local `citadel.move` includes additional hardening (`E_WRONG_VAULT` binding check and `record_audit` event emitter, 16/16 tests passing); a dry-run upgrade exceeded the current Testnet faucet wallet balance (`0.54 SUI` available vs `~1.03 SUI` estimated gas), so upgrade instructions are documented rather than fabricated.
- **Swap execution:** `"Swap up to 0.5 SUI for USDC"` parses into a structured swap proposal, runs through the Tribunal & deterministic firewall (catching substitutions and threshold approvals), and references the verified live DeepBook v3 Testnet pool. Direct wallet-signed swap execution is not enabled without funded `DBUSDC` pool routing; SUI transfers and Move Vault mutations execute live on Testnet.
- **AI advisory layer:** Without `CITADEL_AI_BASE_URL` / `CITADEL_AI_API_KEY`, the API runs transparently in `deterministic-local` mode. Even when configured, LLM output is strictly schema-validated and never determines allow/block verdicts.
