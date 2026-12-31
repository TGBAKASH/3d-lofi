# Position and exit scenarios

Method `glacier.simulation.1` is implemented in packages/liquidity/src/simulation.ts, range.ts and ticks.ts. Run `node tools/replay-scenario.mjs <export.json>` to reproduce both the selected case and the alternatives. The replay reads only JSON and never requests a wallet. A match proves consistency with the inputs, not the identity of the source.

## Two models

A pair quotes units of B per A. Dollar value at each endpoint is (A × pair price + B) × the B dollar mark. Initial pool price takes precedence over an independent A dollar mark for arbitrage-consistent accounting. A missing B mark can be inferred from the A mark and spot. Unavailable market income is an explicit zero scenario assumption with a warning. Both marks and future returns can differ materially from these inputs.

For standard 50/50 liquidity, allocate half the opening value to each asset. Relative movement r equals (1 + A change) / (1 + B change). Terminal A amount divides by sqrt(r), terminal B multiplies by sqrt(r). Compare against holding the original amounts. The independently checked closed form is 2 sqrt(r) / (1+r) − 1.

For CLMM, normalize for token decimals and convert the spot to Q64.64. Generate powers of sqrt(1.0001) with 86-digit Decimal arithmetic, round each bit multiplication down at 96 bits for positive ticks or 64 for negative ticks, then use 64 fractional bits. The bounds are −443636 through 443636. Binary search finds the largest tick at or below a price. Custom lower and upper prices round outward to spacing. An existing position retains its ticks, liquidity and actual boundary status. The lower bound is inclusive and upper exclusive.

Clamp the integer square root x to [l, u]. For integer liquidity L and Q = 2^64, raw A equals floor(L × (u − x) × Q / (u × x)). Raw B equals floor(L × (x − l) / Q). Hypothetical liquidity is the floor of input capital divided by the dollar value of one unit of liquidity. Any initial rounding remainder stays idle in USD for both comparisons. Existing positions use recorded liquidity without scaling to a nominal budget. Outputs model a withdrawal with floor rounding. A different actual deposit or redemption may round differently.

## Assumptions and costs

The path has two equal-time linear segments in pair price. Multiply the midpoint of the start and end prices by the midpoint shock factor. On each segment the share of time in the band is the length of the overlapping interval divided by price travel. A stationary segment uses its in-range indicator. Count threshold crossings for review. No positions are automatically recentered. The rebalancing count is a cost budget.

In a verified pool with positive TVL and active liquidity, hold the total annual income budget at APR × TVL. Remove the original active position from other liquidity, apply the modeled withdrawal fraction to other LPs, add the scenario liquidity and take its resulting share. Hold that share constant when in range. Otherwise use an explicit capital-based estimate. Standard 50/50 uses the capital-based estimate. Scale by days / 365, active path fraction, volume and fee shocks for fees, incentive shock for rewards. The model cannot observe future order flow, incentive depletion, reinvestment or new competing LPs. Efficiency compares virtual full-range capital at entry with invested capital. It is not a return.

Exit sells A for B, charging the entered swap fee on A value followed by entered impact on the remainder. Impact scales inversely with remaining liquidity and is capped at 100%. Deduct gas and rebalancing once. Net return uses only new income. Previously collected and unpaid amounts are separately carried at the entered USD values. The existing execution desk can separately test a projected SUI leg on current Mainnet bids. It floors to 0.1 SUI lots, requires 1 SUI, shows the unsold residual and passes only an in-memory scenario. ASSET SALES ARE NEVER SUBMITTED.

## Checks

Nine unit and integration cases cover exact boundaries, decimals, single-sided exits, custom ranges, path shocks, constant-product reference, missing inputs, costs and 18 captured position projections against ClmmPoolUtil on Cetus and Turbos. The portable tick implementation matched the official SDK at over 1,850 sample ticks. A production browser export replayed including all strategies. One live read provided DeepBook bids for a 1,916.7 SUI scenario and handed it into the existing desk, with 0.091718424 SUI left unmodeled.
