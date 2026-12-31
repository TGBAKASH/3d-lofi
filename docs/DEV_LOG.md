# Development Log

> This is the initial development history. The current [verified controller](CORE_MODEL_ARCHITECTURE.md), [deployment limitations](DEPLOYMENT.md) and [acceptance checklist](CORE_MODEL_ACCEPTANCE.md) supersede earlier signing instructions and test counts below.

## Initial State Audited
- Inherited partial workspace (`@citadel/policy`, `packages/move/citadel` v1 deployed on Testnet, `@citadel/web` primitive-geometry 3D prototype).
- `apps/api/src` and `tools/blender` were empty; no GLB assets or Yeti models were rendered in the scene; `TribunalPanel` ignored the text instruction input; `ArchivePanel` only logged wallet executions; on-chain vault mutation calls were missing in the UI.

## Completed Upgrades
1. **Move Contract Hardening (`packages/move/citadel`)**
   - Fixed UTF-8 mojibake comments, enforced `E_WRONG_VAULT` binding on `execute_proposal` and `cancel_proposal`, activated `E_NO_AGENT_GRANT`, added non-zero deposit check and `record_audit` event emitter.
   - Expanded unit tests from 10 to **16 passing Move tests** covering replay blocking, cancellation, cross-vault rejection, daily rollover, over-spend blocking, and audit recording.
   - Verified Testnet upgrade gas via `--dry-run` (~1.03 SUI needed vs 0.54 SUI available) — kept v1 package active cleanly without draining wallet.
2. **Deterministic Parser & Backend API (`packages/policy`, `apps/api`)**
   - Added `parseInstruction()` handling transfers, swaps (`SUI_DBUSDC` verified live on Testnet), prompt-injection quarantine, and fail-closed ambiguous inputs (**60/60 Vitest tests passing**).
   - Built zero-native-dependency Node 24 TypeScript API server with `/api/health`, `/api/evidence`, `/api/propose`, `/api/evaluate`, `/api/tribunal`, `/api/redteam/*`, and `/api/archive/walrus`.
   - Verified Walrus Testnet publisher returns HTTP `200` and Sui Testnet GraphQL returns live `citadel::citadel` events.
3. **Blender 4.2.2 LTS + Cycles OPTIX 3D Asset Pipeline (`tools/blender/`)**
   - Generated **16 procedural tileable PBR maps** (basalt ashlar, glacial snow, brushed titanium, crystalline ice, shaggy fur, jagged granite cliff).
   - Modeled & exported **5 distinct heroic Yeti agent GLBs** (`GLACIER`, `SENTINEL`, `ROUTER`, `ARCHIVIST`, `RIPPLE`) and **9 Glacial Noir architectural GLBs** (`tribunal_monolith`, `citadel_gate`, 4 district stations, curtain wall, alpine peak, ice crystal cluster).
   - Visually inspected Cycles OPTIX renders and completed a second polish pass fixing bracer clipping, double-terminated crystal waist pinching, mountain brick-texture bleed, camera framing, and AgX emission saturation.
4. **3D Engine & GLSL Shaders (`apps/web/src/world/`)**
   - Replaced bare primitives with all 14 Blender GLBs, mounted all 5 Yetis on the Tribunal pedestals, added procedural `<Environment>` reflections, `OrbitControls`, aurora twilight `GlacialSky` shader, hexagonal Fresnel `ShieldDome` shader, and directional `EnergyConduit` beams driven by live firewall/vault state.
5. **Full Product Wiring (`apps/web/src/`)**
   - Connected live `parseInstruction`, demo presets, real `simulateTransaction` gas/balance readouts, replay-attack proof button, on-chain Move Vault mutations (create, deposit, pause/resume, sync limits, grant/disable/revoke agent), Archive filters + JSON export + Walrus upload + live Sui GraphQL events tab, Operations Mode security posture panel, and `.gitignore` + `.env.example`.
