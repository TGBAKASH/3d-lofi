# LOFI CITADEL

Inspect a Sui transaction, trace its effects and review a direct Testnet SUI payment under a versioned rulebook. The service reserves spending and gas coins, requires human approval and checks the exact bytes with a user-controlled wallet. The optional team queue adds independent business approvals. The six-district Citadel displays real local reviews and the Sale Desk models SUI/USDC execution risk.

> **Live Site:** [`https://citadel-desk.tgbakash64.workers.dev`](https://citadel-desk.tgbakash64.workers.dev) (isolated Cloudflare Worker + hardened Oracle ARM64 API behind `nftables` + systemd `1.3 OK` + shared edge secret)
> **Sui Mainnet Contract (`citadel::citadel`, upgradable):** [`0x578f539a59cfcf2ff42a79cefcaa81b7440b1ac8f69963a504852b0aa0d92309`](https://suiscan.xyz/mainnet/object/0x578f539a59cfcf2ff42a79cefcaa81b7440b1ac8f69963a504852b0aa0d92309) · Empty demo vault, `UpgradeCap`, tx digests, and audit caveats in [Deployment & receipts](docs/DEPLOYMENT.md).

[Open the implementation guide](docs/CORE_MODEL_IMPLEMENTATION.md) · [Acceptance checklist](docs/CORE_MODEL_ACCEPTANCE.md) · [Test evidence](docs/ADVERSARIAL_TEST_RESULTS.md) · [Security boundaries](docs/THREAT_MODEL.md)

## Try a treasury review

Use Node.js 24 or later. For a fresh install, run `npm ci` first. From the repository root run the following commands.

```powershell
npm run build
npm run preview:local
```

### Start without a wallet

Open [Inspect bytes](http://127.0.0.1:5175/#verify/bytes) and choose **Load matching example**. Try a changed recipient and follow the affected transfer on the 3D dependency map. The bytes are illustrative and stay in the tab.

Open [Verified transfers](http://127.0.0.1:5175/#verify). With the initial [rulebook](http://127.0.0.1:5175/#verify/rules), use a full public Sui address, a unique reference and `Send 10 SUI to Bob` to see the per-transfer refusal before a provider call. Bob is fictional. Inspect the five checks and decision, then open [Audit](http://127.0.0.1:5175/#verify/audit) and export the private record. The file check under **Inspect bytes** can compare its saved fingerprint. [Independent replay](docs/CORE_MODEL_IMPLEMENTATION.md#reproduce-the-private-audit) can re-evaluate the decision against the original journal.

The [3D world](http://127.0.0.1:5175/#citadel/tribunal) can focus a guardian, trace an execution stage, inspect the selected review's budget and open its archive. [Sale Desk](http://127.0.0.1:5175/#risk) models liquidity, execution, withdrawal, partial-fill, staging and pool scenarios. [Glacier](http://127.0.0.1:5175/#glacier) provides Sui Mainnet/Testnet liquidity intelligence (Cetus/Turbos pools and vaults, yield, range simulator, DeepBook Margin and Suilend lending comparisons, supplier concentration, USD price risk, Guardian alerts, and dual opt-in Cetus Testnet fee review). See [3D production and test captures](docs/3D_EXPERIENCE_IMPLEMENTATION.md), [risk calculations](docs/SALE_DESK_RISK.md) and [Glacier docs](docs/liquidity-intelligence/IMPLEMENTATION_LOG.md).

### Try independent approvals

Open the [approval queue](http://127.0.0.1:5175/#control). The preview starts a private practice service with fictional payments. No operator credentials or wallet are needed.

1. Open **Reconcile register** and choose **Try sample**. Two references match. The sample lists 235,001 SUI for `OPS-1048`, while the queue holds 235,000 SUI. **Open payment** brings the discrepancy to the reviewer. Clear the sample when finished.
2. Switch **Practice actor** to **Maker**. Create `OPS-1049` for **Validator operations** with 31,500 SUI and a purpose. An existing 68,500 SUI hold takes the recipient to the 100,000 SUI threshold.
3. Submit, switch to **Risk**, open the new request and approve with a note. Repeat as **Treasury**. **Auditor** can inspect both decisions. Approval keeps capacity reserved and cannot transfer funds.

The [operator guide](docs/APPROVAL_QUEUE.md) covers the authenticated team configuration, private exports, limitations and recovery. The practice queue resets on server restart. The separate local review journal persists under `apps/web/build/local-preview`. The preview has a separate browser origin from the development server.

## Start locally

Use Node.js 24 or later with npm. Run `npm ci` from the repository root for a fresh installation. Both services default to API port 8788. If you change that port, set the same value in both terminals. These PowerShell examples keep both services on the loopback interface.

```powershell
# Terminal 1
$env:CITADEL_API_PORT = "8788"
$env:CITADEL_API_HOST = "127.0.0.1"
npm run api
```

```powershell
# Terminal 2
$env:CITADEL_API_PORT = "8788"
npm run dev -- --host 127.0.0.1
```

Open [Summit](http://127.0.0.1:5173/) or [Transfer Lab](http://127.0.0.1:5173/#ops/gate). The [proxied health check](http://127.0.0.1:5173/api/health) should identify `lofi-citadel-api`. Local estimates work without the API. An offline provider can leave live data or optional services unavailable.

## Try it without funds

1. In **Sample history**, keep the 0.75 SUI draft. With the initial rules only 0.55 SUI is available. Select **Jump to opening** to see 1.35 SUI available two hours later.
2. Try the priority conflict. The smaller request fits now, loses priority at +2h and fits alongside the larger request at +8h. Use **Compare order** to explore different sequences. Save a plan or export its drafts privately. **Undo** recovers the last removed request, reset or replaced draft until you edit again, dismiss the option or reload.
3. Open the [3D Gate](http://127.0.0.1:5173/#citadel/gate). Use the clock or its keyboard controls. Select **Review in Tribunal** to check just the selected request against actual browser history at the current time. Sample recipients cannot proceed to signing.
4. Open [Archive](http://127.0.0.1:5173/#ops/archive) to compare reviews, or [Treasury](http://127.0.0.1:5173/#ops/treasury) to inspect local rules and the separate Testnet vault. [Execution](http://127.0.0.1:5173/#ops/execution) can rehearse a payment and pass its terms to a fresh verified review. Only Verified transfers can open a signing prompt.
5. Open **Rehearse a vault payment** in Treasury to compare the stored spend counter with a possible new period. The two upper bounds depend on fresh observations of older Testnet fields. They cannot establish grant expiry, remaining agent allowance or owner authorization. The UI only simulates vault actions.

## Reproduce a sale decision

Open the [Execution desk](http://127.0.0.1:5173/#risk). The illustrative book works offline. The desk has no wallet, signing or order submission controls.

1. Pin the initial case. It removes the best bid and models 988,290.70 USDC net against a 990,000 USDC floor.
2. Choose **Test minimum**. At a net quote of 1.982 USDC per SUI, assigning 32,000 SUI to the buyer clears the floor by 16.46 USDC. One step lower misses it by 37.47 USDC. The 3D and 2D views let you select a bid and see what happens if it disappears.
3. Choose **Use book only** to match the pinned allocation again. Change the loss tolerance to 120 bp. Net proceeds stay at 988,290.70 USDC. The sale passes because the floor fell by 2,000 USDC.
4. **Edit bids** accepts up to 200 price and size rows. **Load DeepBook** requests [public Mainnet market data](docs/MARKET_SOURCES.md) through the optional local API. Preview the incoming result before replacing the current case. You can pin it first if the comparison slot is empty.
5. Expand **Compare cases** after changing the book. **Inspect bid changes** shows exactly how much SUI appeared or disappeared at each price before stress assumptions. A separate estimate holds the pinned sale and terms fixed against the new bids.
6. Print a case or export JSON for local replay. Each action includes only the current case. Use **Swap cases** to make the other one current. Both cases stay in memory until reload. Imported results are recalculated from the inputs and their origin remains unverified.

## What the figures mean

- Browser history covers only activity recorded in this origin. The rolling allowance is a policy limit. Wallet funds, gas and the separate Move vault require independent checks.
- A plan holds up to eight drafts. Its estimates never reserve funds or schedule a payment. The local collection holds twelve plans. The Archive retains 120 recent records plus older unresolved wallet requests. Export important evidence before clearing browser data.
- Verified transfers require the API. A review uses a 90-second observation window, a simulation lifetime of at most two minutes and any earlier deadline. The service rechecks exact bytes, current policy, permissions, reservations, evidence and any team approval. After human consent, wallet signing and submission are separate. A model can only advise.
- The supported transaction is a single native SUI payment on pinned Sui Testnet from sender-owned gas coins. Other PTBs can be inspected without becoming signable. A verified payment counts even when observed network costs differ from simulation.
- An unanswered wallet request can survive a reload. Inspect its digest and explicitly look up the Testnet receipt before considering another payment. A missing receipt does not establish failure. Recording a verified result uses its checkpoint time and excludes gas.
- The [local Move source](docs/MOVE_BEHAVIOR.md) and [earlier Testnet deployment](docs/DEPLOYMENT.md) can differ. The vault uses a shared period counter. Its rules do not cover a direct wallet transfer.

## Verify a build

```powershell
npm test
npm run build
npm run test:fixtures
npm run test:models
node --test tools/optimize-models.test.mjs
sui move test --path packages/move/citadel
npm run test:browser
# Or rerun just the requested checks
npm run test:control
npm run test:verify
npm run test:team-review
npm run test:citadel-art
npm run test:sale-risk
npm run test:workflow -- --mobile
npm run test:browser -- workflow draft-undo receipts vault-capacity
npm run test:browser -- desk sale-comparison depth-instrument case-print
```

The build typechecks the policy, liquidity, API and web workspaces first. The Move tests require a preconfigured Sui CLI. On a new machine, check for first-run wallet initialization before collecting any output. Do not store wallet setup text in ordinary logs. Browser checks use an installed Chrome, Edge or Chromium, or a path in `CITADEL_CHROMIUM_PATH`. Build first. The default suites use synthetic inputs, local temporary servers and fresh browser profiles. Files under `apps/web/build` are ignored verification output. `npm run test:soak -- --minutes=7` uses two tabs and the real clock. An optional `npm run test:workflow -- --live-reads` run contacts public Testnet services.

The optional `npm run test:public-read` checks the pinned Testnet provider, historical checkpoint membership and an unsigned simulation when suitable public inputs exist. No wallet is used. Live signing, delivery and deployment were excluded from this verification. See [core architecture](docs/CORE_MODEL_ARCHITECTURE.md), [security invariants](docs/SECURITY_INVARIANTS.md), [product direction](docs/PRODUCT_DIRECTION.md), [architecture](docs/ARCHITECTURE.md), [security model](docs/SECURITY_MODEL.md), [work log](docs/OVERNIGHT_WORK_LOG.md) and [remaining work](docs/NEXT_STEPS.md).

## License

**All Rights Reserved** — Copyright (c) 2026-2027 TGBAKASH (LOFI CITADEL Contributors). See [LICENSE](LICENSE) for full terms. Public viewing and CLAY Hackathon judging evaluation are permitted; copying, redistribution, modification, or commercial use requires prior written permission.
