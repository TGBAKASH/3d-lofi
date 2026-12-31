# DeepBook and Suilend lending

Open [Lending](http://127.0.0.1:5175/#glacier/lending) after starting the [local production preview](../../tools/preview-local.mjs). Select a pool to compare rates and withdrawal limits. Use the utilization slider to test demand scenarios. Connect a Mainnet wallet or inspect a public address in Portfolio to read supplier shares. These views are read-only.

## Provenance

The application reads seven Mainnet markets listed by [DeepBook SDK 3.5.0](https://www.npmjs.com/package/@mysten/deepbook-v3/v/3.5.0). The [registry and package IDs](SDK_AND_CONTRACT_MATRIX.md) are pinned. The reader checks the active package version, registry inner version, allowed package versions, type-to-pool mapping, shared pool identity, asset type, token decimals and Sui clock. The registry and every position lookup use the selected checkpoint. Token metadata and current package lineage are separate identity checks. An unavailable or inconsistent pool is omitted and reduces coverage. Unknown upgrades stop the read.

Glacier reads each address-owned SupplierCap, then checks its ID in each pool’s position table. A single cap can represent several assets. A position whose shares are zero does not contribute a balance. An address with more than 32 caps receives a partial result. Wrapped or delegated positions that do not belong directly to that address are outside this lookup. A public address grants no signing rights.

## Rates and balances

The [Move sources](https://github.com/MystenLabs/deepbookv3/tree/main/packages/deepbook_margin/sources) define the interest curve, share accounting and withdrawal bucket. See [margin accounting](../../packages/liquidity/src/margin.ts) for the exact integer operations. All token quantities start in raw units. Rates and ratios use a scale of one billion. Each multiplication or division floors its own result unless the protocol requires upward rounding.

1. Divide stored borrow by stored supply, capped at 100%. Zero borrow gives zero utilization. Positive debt against zero supply gives full utilization and an impairment warning.
2. Borrow APR equals the base rate plus the base slope times utilization up to the configured optimum, plus the excess slope times utilization above the optimum. For debt below supply, multiply borrow APR by utilization, then by one minus the protocol spread to obtain supplier APR. At or above full utilization, the protocol applies spread first and scales by the uncapped ratio of debt to supply. Zero supply earns zero.
3. Multiply stored debt by borrow APR, then by elapsed chain milliseconds divided by 31,536,000,000. Add gross interest to debt. Add interest less the floored spread fee to supply. This calculation estimates the change since the last pool update. It does not assume rates will persist.
4. Divide accrued supply by outstanding shares, then multiply the resulting ratio by the cap's shares. For debt, divide accrued debt by outstanding borrow shares and round the final share multiplication upward. Rounding only after combining all terms changes results for some positions.
5. Compare a cap’s stored value with its accrued value to isolate the change since the pool update. No lifetime return or original principal is inferred. Deposits, transfers, withdrawals and earlier accrual can all affect the observed balance.

## Liquidity and risk

Withdrawal room is bounded by cash in the vault and the protocol's withdrawal bucket. When enabled, add the refill per millisecond times elapsed chain time to the stored allowance, up to capacity. A supplier's bound is also limited to their accrued balance. All suppliers compete for the same cash and allowance. Adding these bounds across accounts or capabilities can double-count liquidity. The per-asset borrowing ceiling is separate from the withdrawal limit.

High utilization can raise the cost of borrowing sharply and reduce available cash. The shaded region of the rate chart starts at the configured borrowing ceiling. The chart is hypothetical after moving the slider. It does not simulate an actual order or forecast the next rate. Token losses and uncollectible debts can outweigh interest. Pool rates alone cannot establish concentration, individual collateral values or liquidation eligibility.

## Borrower checks

Choose **Check margin accounts** for a Mainnet address, then choose a registered manager. [The reader](../../apps/api/src/liquidity/borrower.ts) checks the owner, shared manager, balance manager, pair, supported margin pools, debt side and shares. It checks registration again in the unsigned simulation that reads balances and accrued debt. Unsupported accounts produce a coverage warning. USDSUI has no supported pair in this reader.

The upgraded Move `manager_state` view alone may use unchecked oracle values. A priced result requires a successful `margin_manager_upgraded::risk_ratio` call using the same inputs in the same simulation. Both views and the [independent calculation](../../packages/liquidity/src/borrower.ts) must agree. A failed priced simulation permits one unpriced read. Inconsistent results are rejected. Debt-free managers have no risk ratio.

Convert the other asset into the debt asset via nine-decimal USD, matching both rounds of upward conversion in the oracle. Add assets already held in the debt currency. Divide by debt and floor the ratio at nine decimal places, capped at 1,000×. The displayed distance subtracts the pair’s registry threshold from this ratio. The protocol tests strictly below the threshold. Liquidation may be permissionless without a grace period. A scenario changes only the base price. Orders, debt accrual, oracle updates and liquidation itself can change actual outcomes.

Selected evidence expires within 30 seconds. The displayed time is the simulated chain clock. It does not identify the publication time of each price. Refresh manually or opt into the monitor below.

## Margin monitoring

Choose **Monitor margin account** after checking a manager. Glacier saves the manager ID and a separate local alert journal for that Mainnet address. The journal contains the pair, ratio and threshold when relevant, without the full balance or price response. Switching addresses or networks hides the previous records and stops polling that manager. **Stop margin monitoring and clear alerts** removes this selection and its incident history. LP and supply history have separate controls.

While Glacier is visible, Guardian requests fresh evidence every 20 seconds for the active address’s selected manager. Focus and reconnect can trigger a fresh check. Only one manager per address is supported. Neither closed-tab monitoring nor push delivery is provided. Request latency, browser suspension and a liquidation between observations can prevent or delay a warning.

The **Liquidation buffer** setting is a percent of the pair threshold. For a threshold of 1.1× and the default 15% buffer, warnings start at or below 1.265×. An observation at or below 1.1× is critical. Actual liquidation requires the ratio to be strictly below 1.1× in this example. Escalation reopens review. Unpriced debt triggers a separate price warning and leaves an existing liquidation incident unconfirmed. Failed, expired and older reads cannot resolve it. Fresh recovery or confirmed zero debt can. A hypothetical slider change cannot trigger a Guardian incident.

## Suilend comparison

**Compare lending markets** pairs a DeepBook pool with the same coin in Suilend’s Mainnet MAIN_POOL market. The [identity list](../../packages/liquidity/src/lendingMarkets.ts) covers SUI, USDC, DEEP, WAL, suiUSDe, xBTC and USDSUI. The reader verifies the latest package at version 27, the shared market at internal version 9, the reserve’s ID, index, parent, coin type and mint decimals, and the chain clock. Only these seven of 46 observed reserves are in scope. Unverified matches and comparisons more than 60 seconds apart or past expiry are withheld. The two reads can have different checkpoints.

The [reserve calculation](../../packages/liquidity/src/suilend.ts) follows Suilend's [decimal](https://github.com/suilend/suilend/blob/d5ba83a617bb0778b48b0c3b1e77a87be81258ca/contracts/suilend/sources/decimal.move), [reserve](https://github.com/suilend/suilend/blob/d5ba83a617bb0778b48b0c3b1e77a87be81258ca/contracts/suilend/sources/reserve.move) and [rate curve](https://github.com/suilend/suilend/blob/d5ba83a617bb0778b48b0c3b1e77a87be81258ca/contracts/suilend/sources/reserve_config.move) arithmetic. The public repository's market constant is 7. The current market uses 9. We checked the deployed behavior separately.

1. Scale raw cash by 10¹⁸. Deduct unclaimed spread fees, then add stored debt to obtain supplier assets. Divide debt by those assets to obtain utilization, using zero if the denominator is zero. The SDK 19.0.1 display helper omits the fee deduction. At checkpoint 361062156 this alternative produced different simulated interest in five of seven reserves. The fee-adjusted calculation agreed with all seven on-chain simulations.
2. Find the adjacent utilization percentages. Floor the linear weight to 18 decimal places, multiply it by the difference between the two APRs in basis points converted to fixed point, and add the lower APR. Multiply by one minus the spread, then by utilization, flooring each step to obtain supply APR.
3. Accrue debt over whole chain seconds. Raise one plus the floored per-second rate to elapsed seconds using fixed-point exponentiation by squaring. Multiply the excess factor by debt, then calculate the protocol spread on that interest. Subtract accrued fees from cash plus accrued debt to get supplier assets. Divide by cToken supply to estimate underlying units per share. A new empty reserve starts at one.
4. Compare rates after the protocol spread and before incentives. The supply APR gap is in percentage points. Available cash can include amounts reserved for fees and can be limited by withdrawal rules, collateral requirements and other users. It is not an individual withdrawal quote. No Suilend obligation, wallet balance or liquidation risk is inferred from a reserve.

## Operation review

All four lending operations remain disabled. No lending signing payload is returned. The [DeepBook SDK 3.5.0](https://www.npmjs.com/package/@mysten/deepbook-v3/v/3.5.0) and [Suilend SDK 19.0.1](https://www.npmjs.com/package/@suilend/sdk/v/19.0.1) contain the following transaction builders. Inspection of SDK code does not establish settlement or authorize a transaction.

| Operation | DeepBook | Suilend | Checks still needed before enabling |
| --- | --- | --- | --- |
| Supply | `supplyToMarginPool` uses a SupplierCap and optional referral | `depositLiquidityAndMintCtokens`, optionally followed by placing cTokens in an obligation | Exact coin amount, capacity, resulting shares and custody |
| Withdraw | `withdrawFromMarginPool` accepts an optional amount. Omitting it requests all | `withdrawCtokens` for collateral and `redeemCtokensAndWithdrawLiquidity` for redemption | Explicit partial or full amount, current permissions, outflow limits, post-withdrawal health and destination |
| Borrow | `borrowBase` or `borrowQuote` with pair oracles | `borrow` with obligation owner capability | Updated prices, debt side, new interest and debt, adverse scenarios, liquidation conditions and explicit leverage review |
| Repay | `repayBase` or `repayQuote` on the manager | `repay` with obligation ID and repayment coins | Exact target, maximum spent, residual debt, change and post-repayment health |

Each also needs transaction inspection, a current simulation, wallet review, signed-byte and receipt verification, and a fresh read after settlement. Suilend's SDK requires an older Sui peer range. Glacier uses the existing Sui client for reads.

## Utilization monitoring

Choose an asset in the comparison panel to monitor both markets. Guardian saves the public DeepBook pool ID in this browser. It uses a fixed registry of pool and reserve IDs, coin types and decimals. Symbols are only labels. Each venue has its own incident and evidence. Opening the alert leads to the asset’s lending page.

The foreground interval is 90 seconds. An asset requires no wallet and shares the two public market reads with other selected assets. Mainnet monitoring pauses on Testnet. The browser verifies each venue’s identity, checkpoint, clock and maximum two-minute lifetime, then recomputes utilization from stored balances. The default warning starts at 90%, including equality. The setting accepts whole percentages from 5 to 100. DeepBook compares the raw fraction to the percentage times 10⁷. Suilend uses 10¹⁶. Display rounding cannot trigger a warning.

Missing or expired evidence and failed reads leave a previous incident open and unconfirmed. Earlier checkpoints cannot clear it. A fresh, below-threshold reading closes it. Changing the threshold also re-evaluates current evidence. Marking an alert reviewed keeps it open. Stopping an asset deletes that asset’s incidents for both venues. High use can leave less cash for withdrawals and raise borrowing costs. The threshold is a user preference independent of protocol borrow limits.

## Supplier concentration evidence

Choose **Scan supplier shares** on a DeepBook pool page. Each SupplierCap controls one position in that pool. The same owner can have several capabilities. This measures the distribution of raw supplier shares across capabilities. The protocol updates user shares and total shares together on supply and withdrawal. Accrual changes the value of shares. Empty entries can remain in the table.

GraphQL allows 50 rows per page on this field. The scanner walks both ends at one checkpoint. It validates the table identity, key and value types, distinct capability IDs, page counts and cursors. A final adjacent-row check confirms that the two sides meet. A completed scan must also reconcile the sum of all shares with the pool’s stored supply shares. Concentration uses the supply share total as denominator. A zero denominator leaves percentages unavailable. The scan has its own dated source and can differ in time from the rate chart.

Each request checks at most 400 new entries. The browser continues up to 6,400 entries while the view is open. It can stop between requests. Earlier partial results remain labeled if a request fails. At most five observed balances are needed to bound the largest capability and the top five. The smallest possible top-k sum splits the unseen shares equally across the remaining records, assigning one extra share to each of the first remainder records. The largest possible sum assigns all unseen shares to one record. Merge each case with the five observed leaders, sort and sum the largest k. These limits do not assume a representative sample. Coverage is measured by shares as well as records. Partial endpoints are rounded outward. A large redemption could reduce withdrawal room, but this distribution cannot establish common control or predict a redemption.

### Verified public scans on 29 December 2026 UTC

| Asset | Sui checkpoint | Records | Nonempty | Total shares | Largest | Top five |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| SUI | 361078532 | 6,114 | 4,181 | 191083123859248 | 74.185% | 82.834% |
| USDC | 361078793 | 2,418 | 808 | 141810912540 | 66.858% | 94.601% |
| DEEP | 361078954 | 5,519 | 4,271 | 2470385939067 | 20.146% | 58.671% |
| WAL | 361078793 | 2,995 | 2,016 | 153674827138673 | 13.469% | 43.331% |
| suiUSDe | 361078532 | 82 | 24 | 293628084 | 37.806% | 89.889% |
| xBTC | 361078532 | 161 | 105 | 1677625 | 25.154% | 50.678% |
| USDSUI | 361078532 | 46 | 20 | 154229062 | 31.057% | 92.358% |

All seven totals reconciled. The two largest tables took about 34 seconds each on this connection. These observations supersede a preliminary 300-entry SUI sample. Only aggregate results are returned to the browser. Capability IDs used for deduplication are held in memory until completion or expiry, at most two minutes. This scan does not write supplier records into public market history.

## Daily asset prices

The [price registry](../../packages/liquidity/src/lendingPrices.ts) links each DeepBook pool to one Mainnet Cetus market. All six distinct shared pool objects and both exact coin types were checked at checkpoint 361086989. SUI and USDC use opposite sides of the same market. The [GeckoTerminal OHLCV endpoint](https://apiguide.geckoterminal.com/) takes a listing side and returns the requested coin in `meta.base` for either side. Glacier requires both returned coin types to match the requested orientation. These prices describe one indexed market. They have no role in the oracle checks used for margin valuation or liquidation.

The chart uses the 31 most recent completed UTC days, from oldest to newest. The daily price is the last reported USD price on that day. A missing or zero-volume day leaves a gap. Unordered or duplicate intervals, invalid prices, incorrect high or low ranges and unexpected pairs reject the response. No price is substituted for a stablecoin.

Each daily return is the next day's close divided by the previous day's close, less one. Only adjacent days count. Volatility is 100 times their sample standard deviation, with denominator n − 1. It requires 21 of 30 returns and a close on the last completed day. The 30-day change needs both endpoints. Maximum drawdown is the most negative percentage change from a running peak across all 31 closes. It is unavailable if a day is missing. The timestamp below the chart identifies the close instant. Labels identify the UTC trading day.

The volume check is a heuristic. A second calculation drops each day with less than $1,000 reported volume, including both adjacent returns. The view flags a Guardian threshold only if both estimates meet it and have enough observations. It creates no incidents. The raw estimate remains visible so a volatile observation is never silently discarded. The check cannot establish fair value, trading depth or a market-wide loss of peg.

### Public observations on 29 December 2026 UTC

The window covers 28 November through 28 December inclusive. A separate calculation using ordinary numeric percentage changes agreed with all seven decimal results to within 10⁻¹⁰ percentage points. The prices are from the indexer, independent of the checkpoint used to verify the underlying markets.

| Asset | Market | Returns | Daily volatility | 30-day change | Maximum drawdown |
| --- | --- | ---: | ---: | ---: | ---: |
| SUI | USDC / SUI | 30 | 3.987% | −15.111% | −21.479% |
| USDC | USDC / SUI | 30 | 0.275% | +0.283% | −0.645% |
| DEEP | DEEP / SUI | 30 | 5.326% | −15.911% | −23.435% |
| WAL | WAL / SUI | 30 | 4.666% | −17.135% | −21.758% |
| suiUSDe | suiUSDe / USDC | 28 | 16.059% | −0.838% | Unavailable |
| xBTC | hBTC / xBTC | 27 | 6.144% | Unavailable | Unavailable |
| USDSUI | USDSUI / USDC | 30 | 0.376% | +0.328% | −0.943% |

On 15 December the suiUSDe pool reported a $0.579632 close on about $37 of volume. Fifteen recorded days in this window had less than $1,000 of volume. This materially limits interpretation of the 16.059% result. The thin-day exclusion left insufficient data for a threshold comparison. The other six pools had no observed days below the volume screen.

## Records and verification

The API stores public observations in five-minute intervals. The demand comparison uses the oldest and newest observations available in the last seven days. No background polling is required for history, so gaps are expected. Device history is optional and scoped to a Mainnet address. It stores up to 384 snapshots over 120 days, combining balances of the same pool across capabilities. Only complete, fresh results qualify. Clearing supply history removes that address’s local record. Clearing LP history is a separate action.

On 28 December 2026 UTC, GraphQL checkpoint 360963769 supplied the seven pool inputs. One unsigned Mainnet simulation read the clock and eleven public Move view functions per pool. Stored supply, debt, shares and update time matched on both reads. The [captured comparison](../../apps/api/test/fixtures/deepbook-margin.json) includes the simulation clock and exact Move results. Recheck with `node --test apps/api/test/liquidityMargin.test.ts apps/web/test/supplyHistory.test.ts`. No real wallet was connected or charged. The comparisons establish agreement for those observations, subject to provider trust and protocol changes.
