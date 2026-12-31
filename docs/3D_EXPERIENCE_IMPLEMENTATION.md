# LOFI CITADEL 3D experience

The six districts are live at [the Gate](http://127.0.0.1:5175/#citadel/gate). A request opened in [Verified transfers](http://127.0.0.1:5175/#verify) can be inspected by the Council, on the Execution console, at the Treasury gauge and in the Archive. The [transaction inspector](http://127.0.0.1:5175/#verify/bytes) and [Sale Desk](http://127.0.0.1:5175/#risk) have their own interactive 3D evidence views.

## Audit and direction

The original world included a gate, a clock, a tribunal monolith, separate station models, five detailed Yeti exports, an animated paper ledger, alpine scenery, snow and a sky shader. Inspection of the original renders showed an opportunity to strengthen the silhouette behind each instrument, clarify the council seats, bring the guardians into the review and give the map a stronger sense of scale. The original geometry, models, typography and instruments remain part of the application.

The new layer uses dark mineral stone, warm machined metal, snow, turquoise ice and a few strong colors tied to function. Each room frames a single reading. A register of bronze lanterns and path lights separates foreground figures from the dark horizon. The distant peaks, groves, enclosing wall, raised portals and near instruments give the camera several depth planes. Space Grotesk, Inter, engraved labels and the existing mountain emblem keep the world and the operational UI related.

The art and interaction work lives in `apps/web/src/world` unless otherwise specified. [CitadelScene.tsx](../apps/web/src/world/CitadelScene.tsx) assembles the environment. [Atelier.tsx](../apps/web/src/world/Atelier.tsx) and [courtyardLayout.ts](../apps/web/src/world/courtyardLayout.ts) place named Blender parts, batched scenery, the courtyard mosaic and distant trees.

## Districts

| District | Art and instrument | What a visitor can actually inspect |
| --- | --- | --- |
| Gate | ClockHall, brass clock, relief, pennants, glowing windows and crystal flanks | Select a time on the rolling local allowance dial, find the first opening, reset and inspect a draft. Example history stays labeled. |
| Tribunal | Pillared Cloister, council, threat dome, central crystal, five distinct mechanical seals and role lamps | Inspect independent findings for a selected journal case or a separate local review. Hover a seat, select it, orbit the guardian, change positions and read evidence. |
| Execution | Astrolabe, blue fins, mechanical frame and three raised keys | Select request, dry run or wallet status. A stopped simulation leaves the wallet locked. The keys focus information and cannot initiate signing or dispatch. |
| Treasury | TreasuryMint, articulated MintWheel, radial shader gauge and four latches | The hub distinguishes local 24-hour spending from the selected service journal. In the latter view it shows the lesser available daily or rolling amount before fees. Latches focus the separately labeled local settings and Testnet observations. |
| Red-Team | Foundry, split furnace, restrained red sparks and numbered rack | Inspect independent local scenarios and actual recorded checks. Choosing an example does not execute a chain transaction. |
| Archive | Scriptorium, bookshelves, parchment, warm sconces and bending page geometry | Inspect the selected journal amount, status, hold and revision on the book, then open the timeline or full evidence. Without a selected transfer the book navigates the browser ledger and distinguishes public events, reported wallet outcomes and verified lookups. |

## Blender and runtime asset pipeline

1. `tools/blender/build_citadel_atelier.py` constructs the reusable kit with deterministic proportions, lofts, cut stone blocks, rims, fins, shafts and frames in Blender 4.2.2 LTS. The script starts from an empty scene in its own headless process. Geometry positions use metre units and a consistent conversion between Blender and the browser.
2. The ten named parts are ClockHall, Cloister, TreasuryMint, MintWheel, Astrolabe, Foundry, Scriptorium, Lookout, PathLight and Spruce. Grouping by masonry, bronze and glazing limits material splits. Per-corner color, edge wear and ambient shading avoid a new large texture atlas. The original stone and snow material maps are shared. The kit uses static GLB geometry with articulated runtime parts.
3. The source GLB is `apps/web/public/models/citadel_atelier.glb`, 3,206,184 bytes and 35,084 triangles. The production asset is 1,268,844 bytes. Mesh packing happens at build time so the authoring export stays editable. The original guardians, stone, props, clock, ledger and portrait are retained.
4. `tools/optimize-models.mjs` and the Vite plugin prepare delivery assets. Meshoptimizer compression, repacked vertex streams and reused image maps reduce the verified 18-model set and added maps from 27,626,148 to 7,882,660 bytes. Total mesh triangles across these files are 216,311. Those totals describe the asset library, separate from a frame's visible geometry. The world requests 17 GLBs. The separate portrait is lazy.
5. [SceneLoader.tsx](../apps/web/src/world/SceneLoader.tsx) tracks models and six surface maps, caches resolved resources, aborts interrupted work and supports retry. The app checks WebGL availability before starting the world download.

Use a dedicated headless Blender process when intentionally regenerating the kit. Generation writes the authoring GLB. Preserve any hand edits first.

```powershell
blender --background --factory-startup --python tools/blender/build_citadel_atelier.py
npm run test:models
node --test tools/optimize-models.test.mjs
npm run build
npm run test:citadel-art
node tools/check-citadel-art.mjs --isolated --motion
```

The additional source generators are `build_yetis.py`, `build_citadel_assets.py`, `build_gate_clock.py`, `build_archive_ledger.py` and `textures.py` in the same directory. The model validation checks decoding, indices, bounds, topology, color and attribute reconstruction, including tolerances for packed fur. The numeric vertex errors and asset totals are in `build/mission-1227/models-recheck.log`.

## Five guardians

[guardianRig.ts](../apps/web/src/world/guardianRig.ts) finds connected physical pieces while preserving corner normals and UV seams. A seven-joint skeleton uses root, torso, head, shoulders and elbows with blended arm weights. Each character has measured rest pivots, shoulder width, lean and timing. Relics rotate around local bearings. The mantle and distant representation are built in `guardianMantle.ts` and `distantGuardian.ts`. Motion is procedural and uses the existing detailed models.

| Guardian | Role | Physical cue |
| --- | --- | --- |
| GLACIER | Intent and recipient resolution | Staff, gaze, head tilt and studying gesture |
| ROUTER | Command and object inspection | Raised arm, rotating astrolabe and counter-rotating jewel |
| SENTINEL | Compliance and restrictions | Paired braced forearms and locked prism panels on a block |
| RIPPLE | Financial exposure | Counterweighted arm movement and balance beam |
| ARCHIVIST | Independent verification | Gaze follows the inclined evidence tablets |

The role signal comes from `verifiedScene.ts`, `reviewSignals.ts` and `CouncilDesk.tsx`. A static mark reports an actual observation. Animated paths require an observed in-progress phase. A fast request can skip a visible intermediate animation. The application does not delay security checks to create activity. A transport failure alone never asserts a policy attack. Missing evidence, a pause, an expired observation, a decline or a final mismatch cannot be represented as a clear payment. The map does not store wallet secrets, authorization callbacks or raw transaction bytes.

A local case refreshes via an explicit selection of its journal ID while the district is visible. Failure marks that projection stale. The team workspace keeps its authenticated data inside the workspace and clears its session on exit. The shared scene is therefore intentionally limited to local recorded transfers and local rehearsals. The journal view itself provides the transaction graph for both modes.

## Movement, shading and performance

- `CameraRig.tsx` interpolates the eye and target over a bounded arc, with a quintic ease, lateral path and rise above architecture. Distance determines flight length up to 1.57 seconds of nominal animation. A pointer takeover ends the flight. Scroll on the district panel gently changes the camera's reading distance until manual orbit takes over. Reduced motion cuts directly to the selected framing.
- `Landscape.tsx` builds a local high-dynamic-range reflection environment, warm key light, cool rim and hemisphere fill. A 1536-square directional shadow map updates on view changes and at a limited cadence during animation. ACES filmic tone mapping, distance fog, the shader sky, translucent crystal surfaces and light scatter provide depth. The implementation uses inexpensive atmospheric approximations. Full volumetric ray marching and physically traced refraction are outside this build.
- `GlacialSky.tsx`, `ShieldShader.tsx`, `ConduitShader.tsx`, `Weather.tsx`, `LampScatter.tsx` and the ledger and dial shaders share the scene clock. The Gate banner and foundry sparks have independently checked, pausable uniforms. A GPU uniform reference defect found during testing was corrected.
- Asset loading, static batching, instancing, frustum culling, distant guardian meshes, grove LOD with hysteresis and responsive particle counts limit draw work. `sceneBudget.ts` detects sustained slow frames and allows recovery after sustained faster frames. The display pixel ratio is capped at 1.4, with 0.8 used during constrained flights and at least 1 at rest.
- The scene uses demand rendering and a visibility check at the final draw. A paused clock still allows edits and navigation. Geometry, cloned materials, skeletons, textures and camera listeners have cleanup paths. Resolved source resources are deliberately cached for recovery.
- Loading, unsupported WebGL, corrupted assets, timeouts and lost contexts expose retry and Operations access. The same draft remains available. Technical views include keyboard navigation, lists, labels and explicit motion controls. The desktop layout, phone portrait, narrow landscape and reduced-motion mode were exercised.

## Transaction map and Sale Desk

The [PTB viewer](../apps/web/src/verify/TransactionGraph.tsx) derives spatial nodes and dependencies from the actual decoded report. It filters all records, payment path, objects, effects and flagged evidence, and offers orbit, zoom, selection, hover, keyboard and list controls. Effects attach only to the same digest. Bounded grouping and progressive detail prevent one mesh per item in a large PTB. Final effects can be compared with simulation when present. See [PTB inspection](PTB_INSPECTION.md).

The [Sale Desk](SALE_DESK_RISK.md) draws real case depth and per-price fills. Selection synchronizes the 3D bid representation and the 2D trace. Manual quantities and the illustrative book are labeled. A missing market observation has no animated substitute.

## Browser evidence

Chrome ran with software WebGL 2 in fresh local profiles. The full art sweep covered six districts, five guardian close-ups, overview, direct geometry selection, center and rim hover, keyboard and pointer controls, scroll, takeover, paused and moving shots. The measured stationary sweep reached 117 draw calls, 127,432 visible triangles and 1,970 points as separate maxima. The enforced per-frame limits in the test are 145 calls, 150,000 triangles and 2,000 points. Two motion sweeps recorded 86 and 87 camera-flight frames and advancing banner and spark uniforms. Reduced motion reported no flight frames. These are regression measurements on this machine. They do not predict a physical phone's frame rate or battery cost.

| Evidence | Local location |
| --- | --- |
| Before and after, all districts, guardian studies | `build/mission-1227/world/citadel-comparison.jpg`, `citadel-districts.jpg`, `citadel-guardians.jpg` |
| Render budgets, visibility and shader data | `build/mission-1227/world/review/metrics.json` and `motion/metrics.json` |
| Real selected case in the Council, Execution, Treasury and Archive | `apps/web/build/verify/10-world-approval.png`, `10a-wallet-inspector.png`, `14a-execution-stop.png`, `14aa-journal-limits.png`, `14b-audit.png` |
| Phone, map, fallback and recovery | `apps/web/build/verify`, `apps/web/build/scene-load`, `apps/web/build/portrait` and `apps/web/build/sale-risk` |

A seven-minute two-tab Treasury check observed seven timed releases and zero repaints over 384,174 ms of idle intervals. The Gate check now measures settled draw counts and compares rendered pixels, allowing the initial texture and a lazy panel to complete before starting the idle interval. Both reduced-motion repeats and the moving sweep passed.

The first review identified an empty local book beside a selected service entry, a misleading wallet failure after a stopped simulation and one queued repaint after tab hiding. The book and console now match the selected event history, and the final draw checks visibility. Browser results and remaining warnings are tracked in [adversarial results](ADVERSARIAL_TEST_RESULTS.md). Physical-device frame pacing, long GPU-memory profiling, assistive-technology certification and artistic sign-off remain untested.
