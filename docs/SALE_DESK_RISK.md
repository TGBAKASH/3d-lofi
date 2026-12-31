# Sale Desk risk analysis

The [Sale Desk](http://127.0.0.1:5175/#risk) is a read-only SUI/USDC execution study. It models bids, optional manual pool reserves and an optional negotiated allocation. It has no wallet, order entry, swap, routing or automatic trade path. A passing case is a mathematical result conditional on the inputs.

## Reproduce a decision

1. Start the local preview and open the desk. The illustration sells 500,000 SUI at a reference of 2 USDC per SUI. The allowed shortfall is 100 basis points, the assumed book fee is 10 basis points and the fixed reserve is 20 USDC. Removing the best price leaves 988,290.70 USDC against a floor of 990,000.00. Pin the case.
2. Choose **Test minimum**. The illustrative outside price is 1.982 USDC net per SUI. In steps of 1,000 SUI, allocating 32,000 to this assumed buyer clears the floor by 16.46 USDC. The previous step misses by 37.47 USDC. No buyer has been found or verified.
3. Choose **Use book only** and change the tolerance to 120 basis points. Net proceeds are unchanged. The floor drops by 2,000 USDC. The comparison identifies that the improvement came from a looser constraint.
4. Inspect the execution risk scenarios, select a loss of liquidity and follow the fills on the depth chart or in the list. Compare the first individual bid below tolerance with the first failing average. Inspect the remaining inventory, or enter a holding to model the loss on unsold SUI.
5. In **Staged**, compare several slices with no refill and with an explicit refill fraction. In **AMM**, enter independently sourced reserve amounts, fee and time. For a pool-only case, start without bids. Absent reserve data provides no pool estimate.
6. Export a private JSON case or print. A file preview recomputes from validated inputs. Replayed observations remain unverified even when their timestamps are recent.

## Evidence and calculation contract

The main service, [analyzeSaleRisk](../packages/policy/src/saleRisk.ts), accepts a `SaleRiskInput`. Supply decimal bid rows, a mandate with quantity, allocation increment, reference, maximum loss, book fee, fixed reserve, buyer price and capacity, an exact outside allocation, optional initial depth shocks, optional study assumptions, source metadata and current time in UTC milliseconds. It returns a `SaleRisk` containing the evidence classification, reference and target, book scenarios and fill traces, position, staged alternatives and optional pool analysis. Results are advisory. Numerical fields use integers and may be null where the evidence is insufficient. A failed parse stops calculation.

| Source | Accepted evidence | Limits |
| --- | --- | --- |
| Bundled illustration | Fixed, labeled example inputs | No observation about current liquidity |
| Manual bids | Up to 200 prices and quantities | User supplied. An untouched illustration clears its buyer assumptions on entry to the bid editor. An edited allocation can be retained deliberately. |
| DeepBook adapter | User-initiated read of the pinned SUI/USDC level-2 indexer, up to 50 returned levels per side. Optional recent Binance SUI/USDC trade for comparison | Historical source mapping in [market sources](MARKET_SOURCES.md). Public Mainnet market reads and external trade reads were excluded from this engineering run. The adapter and its failure branches were exercised with local fixtures. |
| Provider groups | Anonymous group numbers, prices and size allocations within surviving bids | Optional manual evidence, with residual unassigned depth. The price ladder alone reveals no owner identities. |
| AMM | Manual SUI and USDC reserves, input fee, allocation fraction, additional cost, observation time and optional largest provider shares | Constant product only. No automatic pool discovery, LP verification or concentrated-liquidity reconstruction. |
| Outside buyer | Net price and bounded capacity entered or explicitly kept | No bilateral quote, commitment, reservation or private access is established. |
| Holding | An optional quantity of SUI | An estimate of the supplied holding, with no claim about wallet balance or supply ownership |

The server rejects invalid pairs, crossed prices, malformed precision, impossible book order, unsupported lots and stale responses. Its cache lasts at most ten seconds. A time older than 90 seconds or more than 15 seconds ahead of the evaluation clock loses current status. The browser tracks book, fetch, comparator, group and pool ages separately. A stale observation can support a labeled historical sensitivity. A missing independent comparison stays missing. Replacing the book requires preview. Changing the mark leaves the distinction between benchmark and executable depth visible.

## Risk model

Quantities are in MIST, prices have up to 12 decimal places and USDC settles to six places. Allocation steps are separate from the 0.1 SUI book lot and the 1 SUI minimum incoming order. The execution solver uses integers, checks bounds and rounds proceeds down and required targets up. It handles zero depth, shortfalls, exact equality, subminimum legs and non-monotone feasible regions. It does not quote a full-ticket net value for an incomplete fill. See [executionCapacity.ts](../packages/policy/src/executionCapacity.ts) for the exact rounding order.

| Scenario | Calculation and interpretation |
| --- | --- |
| Original and selected book | Walk bids in price order. Apply any removal of the best bid, specified front withdrawal and proportional haircut before additional scenarios. Keep both baselines. |
| Additional depth cut | Reduce each remaining level by the chosen fraction and round available lots down. Default loss is 50%. |
| Provider exit | Model a 25% withdrawal by default, bounded by best-first and worst-first removal. Optional attributed entries allow ranked groups to withdraw their actual entered sizes across prices. Show price-level concentration separately. |
| Adverse price movement | Reprice surviving bids with an editable decline, initially 200 basis points. Combine an exit and decline in the joint case. |
| Partial fill | Stop after the selected fraction of the exchange leg, initially 50%. Preserve gross, fees, amount filled and unsold quantity. |
| Slippage and floor crossing | Compare average execution with the reference and price impact with the best bid. Trace the first failing 0.1 SUI lot and distinguish fee-inclusive mandate failure. Flag a pre-existing breach or a boundary that cannot be reached. |
| Buyer failure | Remove the outside leg and test the available book. Report an unfilled amount if the book cannot absorb the sale. |
| Stage plan | Divide the book order into 2–12 slices, initially four. Consume available lots, restore only an explicit share of missing depth, charge the fixed reserve per stage and compare a declining path. Zero refill is the default. |
| Pool and mixed alternatives | For input q, reserves x in SUI and y in USDC and effective fraction f after the fee, the constant-product output is y × q × f ÷ (x + q × f). Apply integer rounding, costs and any book remainder. Compare LP withdrawal, lower spot at constant product, combined shocks and passing bands. |
| Holder exposure | Estimate the ticket's share of the holding, any shortfall and the mark loss on the residual amount. No assumed holding means no portfolio percentage. |

Price impact, average slippage, total loss after fees and an unfilled principal answer different questions. A high-priced partial fill can look attractive while most of the position remains unsold. The fill trace and sensitivity views keep these results separate. Future prices, latency, competition, order priority, rebates, gas conversion, replenishment and counterparty performance remain uncertain.

## Implementation and verification

| Layer | Files and responsibilities |
| --- | --- |
| Exact book calculations | `packages/policy/src/executionCapacity.ts`, `depthResilience.ts`, `saleMath.ts`, `saleStress.ts`, `saleTrace.ts` |
| Exposure, LPs and alternatives | `saleExposure.ts`, `saleProviders.ts`, `salePool.ts`, `salePoolStress.ts`, `saleStaging.ts`, `saleRisk.ts`. The transfer specialist uses `transferExposure` for payment principal, fee cap, balance age and concentration. |
| Sources and replay | `apps/api/src/market.ts` and `providers.ts`, `apps/web/src/risk/case.ts`, `study.ts`, `SourcePanel.tsx`. Files are limited to 128 KiB. Input fields are allowlisted and recalculated. |
| Interaction | `RiskDesk.tsx`, `SaleRiskStudy.tsx`, `ScenarioStudy.tsx`, `ProviderStudy.tsx`, `FillTimeline.tsx`, `DepthInstrument.tsx`, `depthScene.ts`, `SaleAlternatives.tsx`, `PoolProfile.tsx`, `PoolStressView.tsx`, `CaseComparison.tsx`, `CaseReport.tsx`, `StudyReport.tsx` |
| Tests | Policy sale, execution-capacity and depth tests, API market tests, web case, risk, comparison, curve and depth tests. Independent walks and high-precision checks cover rounded boundaries, sparse depth and pool repricing. |

Browser checks include `test:sale-risk`, `test:desk`, `test:depth-resilience`, `test:depth-instrument`, `test:sale-comparison` and `test:case-print`. The risk run exercised 3D hover and 2D fill views, provider exits, reserve pressure, staged alternatives, file origin, empty depth, keyboard controls and widths down to 320 CSS pixels. The comparison preview verified 993,792.68 USDC on the edited two-price case despite an intentionally changed saved outcome. The print check includes a 200-row case. Captures live under `apps/web/build/sale-risk` and the matching suite directories. See [test results](ADVERSARIAL_TEST_RESULTS.md) for the run record.
