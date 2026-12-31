# Where the rate comes from

Method version `glacier.yield.1` lives in packages/liquidity/src/yield.ts. Data inputs and risks are described in [the sources register](RESEARCH_REGISTER.md).

## End-to-end arithmetic

- A rolling indexed 24-hour pool fee, when present, takes precedence over the turnover estimate. Otherwise gross fees equal USD turnover times fee parts per million divided by 1,000,000. This treats reported volume as fee-bearing input. Multi-hop volume, routing, exemptions and changing terms can affect the estimate.
- Divide Cetus's global protocol rate by 10,000 or Turbos's fee_protocol by 1,000,000. LP fees equal gross fees times one minus this share. The observed cuts were 20% and 30% respectively on 28 December. The adapter reads them each time configuration is refreshed.
- For each configured reward slot divide the raw emissions by 2^64 and 10^coinDecimals. Multiply by remaining seconds in the coming 365 days and its Aftermath USD mark. Sum same-type slots without losing individual schedule records. Exclude expired or unstarted schedules. Unknown expiry assumes a year of funding and displays a caveat. Missing nonzero reward prices or incomplete slots suppress a combined rate.
- Annualized rate in percent equals period income × 36,500 divided by capital and days. Paused pools or zero active liquidity have no modeled current flow. A missing positive denominator suppresses the estimate. A gross estimate can remain visible when a component is unavailable.
- An active position uses its liquidity divided by current in-range liquidity, capped by rejecting inconsistent greater amounts. Out-of-range or paused positions accrue no new modeled fees or rewards. This static-share illustration cannot establish past participation. Divide by that position's priced deployed value. Vaults use the shareholder fraction of the wrapped position and exclude manager costs and harvest buffers. Current observations of unpaid counters and unsigned fetcher events stay separate from cash received. Turbos excludes unposted growth.
- Annual costs are explicit user assumptions in USD. Net simple income equals principal × gross rate minus gas, rebalancing, compounding, swap fees and other costs. A blank cost suppresses net income. Gross APY uses ((1 + APR/100/n)^n − 1) × 100 and assumes full reinvestment with no costs. Extremely large or undefined outputs are withheld. These quantities exclude changes in capital value.

## History and reliability

24h, 7d, 30d and 90d estimates use distinct, completed UTC hourly or daily observations. Only USD candles contribute dollar volume. Period totals require every interval. Apply current fee terms to this volume, disclose the proxy and withhold annualization on known schedule changes. The preferred denominator is the time-weighted mean of local TVL observations carried forward to their next timestamp, with coverage at the start and gaps no larger than an hour, or two hours past the seven-day retention boundary. Otherwise the page explicitly uses current TVL. Rolling snapshots are never summed to form historical volume.

The local series records projected APR, prices, emissions by slot, source clocks and terms for later inspection. A gap reflects missing observation. Subsidy dependence of at least half gives an incentive-led classification. Compare a sample 24–48 hours old to flag shrinking capital of at least 15%, demand declines of at least 30%, reward mark moves of 20% and known expiry within seven days. The weekly comparison is indicative because the underlying index sources and clocks differ. These are deterministic diagnostics. They offer no prediction or guarantee.

## Reproduction

In Yield intelligence select a pool, enter annual costs and export the results. The period panel has a separate export with all candles. Run `node tools/replay-yield.mjs <file.json>` locally. Both live-data export paths reproduced their arithmetic on 28 December. Recalculation verifies arithmetic equality only. Public JSON may be modified and does not prove on-chain authenticity.

The synthetic case in packages/liquidity/test/yield.test.ts has $100,000 turnover, 0.25% fee and 20% protocol cut. That gives $200 per day to LPs, or 7.3% on $1 million. A hypothetical 0.001 tokens per second at $2 produces $63,072 annually, or 6.3072%. No example value populates a wallet.
