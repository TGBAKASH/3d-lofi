# LOFI CITADEL · Continuing development

Reviewed 28 December 2026. The [implementation guide](CORE_MODEL_IMPLEMENTATION.md) and [acceptance checklist](CORE_MODEL_ACCEPTANCE.md) describe this revision. The [earlier work log](OVERNIGHT_WORK_LOG.md) is historical.

## Run the local workspace

Use Node.js 24 or later. On a fresh install run `npm ci` at the repository root. Start `npm run api` and `npm run dev -- --host 127.0.0.1` in separate terminals. The API and development proxy both default to port 8788. If overriding `CITADEL_API_PORT`, set the same port for both processes. An explicit `CITADEL_CORS_ORIGIN` must match the browser origin.

Check that [the API](http://127.0.0.1:8788/api/health) and [the web proxy](http://127.0.0.1:5173/api/health) both identify `lofi-citadel-api`. Open [Transfer Lab](http://127.0.0.1:5173/#ops/gate), [the 3D Gate](http://127.0.0.1:5173/#citadel/gate), [the Execution desk](http://127.0.0.1:5173/#risk) or [Glacier](http://127.0.0.1:5173/#glacier). Reuse the same browser origin to see the same local history.

For a production-build preview on one loopback origin, use `npm run build` and `npm run preview:local`. Open [Verified transfers](http://127.0.0.1:5175/#verify), [Inspect bytes](http://127.0.0.1:5175/#verify/bytes) or [Glacier](http://127.0.0.1:5175/#glacier). Practice queue data and the verified review journal are distinct.

## Remaining limitations and useful checks

| Area | What to verify next |
| --- | --- |
| Glacier (Liquidity intelligence) | Phases 0–6 and 8 are tested; Phase 7 (Cetus Testnet fee review `fee-prepare`/`fee-receipt`/`FeeSettlement.tsx`) is verified offline with dual opt-in flags off by default (`GLACIER_TESTNET_FEE_REVIEW` and `VITE_GLACIER_TESTNET_FEE_REVIEW`). Live Testnet wallet signing/settlement, Phase 9 broader Citadel/3D integration, Phase 10 final QA and Phase 11 handoff remain. See [Glacier log](liquidity-intelligence/IMPLEMENTATION_LOG.md). |
| Market estimates | Reconfirm the pool, token decimals, tick, lot and minimum after a provider change. A snapshot covers visible quantities at a specific time. Execution, fee tier and the private quote are uncertain. Inspect [market sources](MARKET_SOURCES.md) before changing the adapter. |
| Replay and storage | Sale files supply inputs only. A fresh calculation cannot authenticate the source. Export each case privately before reload. Browser activity can omit transfers from other devices. Keep unresolved wallet requests when recovering a ledger. |
| Payment verification | Automated wallet checks use synthetic accounts and responses. A real wallet and live signed transfer have not been tested in this work. Check exact commands, resolved bytes, effects, gas, checkpoint time and duplicate handling again after SDK changes. A missing receipt leaves the result unknown. |
| Vault | The published Testnet package predates some [local Move checks](MOVE_BEHAVIOR.md). Vault and grant reads can represent different instants. The new local implementation tracks per-agent spend and requires owner execution. Those protections have not been deployed. Verify the actual package before relying on a capacity estimate. |
| 3D and accessibility | Test touch scrolling, keyboard navigation, screen readers, WebGL recovery and battery impact on physical devices. Local Chromium used software rendering and simulated phone dimensions. Repeat a longer background run if changing time or visibility handling. |
| Dependencies | Track the upstream React Three Fiber use of the deprecated Three.js clock. Forced WebGL loss can produce an extension warning. The local Move run passed with no reported compiler warnings. Check SDK and runtime changes against captured BCS and checkpoint cases. |
| Service trust | Rehearse restore and independent head retention. Benchmark history growth and check authenticated hosting controls. Current fullnode evidence still relies on that provider's certification. |

## Verification

The [verification report](ADVERSARIAL_TEST_RESULTS.md) includes the latest workspace, SDK, optimizer, local Move, browser, model compression and real-clock results. Its public read is separate from offline fixtures and simulated post-wallet outcomes.

```powershell
npm test
npm run build
npm run test:fixtures
npm run test:models
node --test tools/optimize-models.test.mjs
sui move test --path packages/move/citadel
npm run test:browser
npm run test:soak -- --minutes=7
```

The browser suite uses a local Chromium installation. Set `CITADEL_CHROMIUM_PATH` if automatic discovery fails. For a focused run, pass suite names after `npm run test:browser --`. See the [test runner](../tools/browser-suite.mjs). Captures, PDFs and logs under `apps/web/build` are private generated output.
