# Canonical financial records

All public identities include network, protocol and normalized full Move identifiers. Symbols are display labels. Raw u64/u128 values cross JSON as strings. Normalized amounts use checked decimals. Only times, counts, bounded tick indices and display coordinates can use ordinary numeric arithmetic. Times are Unix milliseconds UTC.

| Record | Identity and meaning |
| --- | --- |
| Source observation | Source label, network, retrieval time, observation time where supplied, stale deadline, quality, optional checkpoint or digest. A stale indication overrides display confidence. |
| Token and price | Exact coin type, symbol, decimals, source and optional USD mark. No implicit one-dollar stablecoins. |
| Market | Pool ID, venue, product class, ordered assets, raw reserves, active liquidity, current Q64.64 price and tick, spacing, fee tiers, optional volume, TVL, rewards, package provenance and availability flags. Order books are separate. |
| Position | Observed address owner, NFT or cap ID, parent pool, underlying claim reference, liquidity, range, asset amounts, uncollected amounts and update evidence. Segregate vault LP shares from direct NFTs and distinguish supplied assets from borrowed amounts. |
| Vault | Vault object, share coin, treasury supply, wrapped position and strategy state. Share ratio and redeemable amounts are estimates, with rounding disclosed. |
| Credit | Market/reserve IDs, deposit and borrow shares, states, utilization, curves, caps, spread, oracle age, owner evidence, risk limits and available liquidity. Thresholds stay protocol-specific. |
| Yield | Observation window, denominator, fee accruals, emission rate and coin, eligible exposure, price source, assumed costs, interest, estimated APR, optional compounded APY and unknown components. |
| Scenario | Model, exact starting amounts or capital, range, price path, horizon, assumptions, time, ending assets, hold, LP, fees, incentives, costs and loss. |
| Risk and alert | Rule version, dimension, underlying inputs, weighting, coverage, severity, stable subject and event keys, first/last seen, resolution evidence. |
| Proposal and execution | Network, intent, exact bytes and digest, owner, objects, types, allowable changes, gas and expiry, simulation, explicit approval, execution result and verified receipt. No wallet secrets. |

Missing, zero and estimated values are distinct. Valued subtotals must expose incomplete coverage. Group by type and pool, never a ticker. Retain observed state separately from forecasts for replay.
