# Protocol comparison and supported operations research

This is an inventory of protocol capabilities. The application allowlist is narrower. See [limitations](INTEGRATION_LIMITATIONS.md).

| Venue | What is owned or measured | Query and historical coverage | SDK or protocol actions | Decision |
| --- | --- | --- | --- | --- |
| Cetus CLMM | Address-owned Position NFT, pair, Q64.64 current sqrt price, signed ticks, active liquidity, emissions | stats_pools, getPositionList, fetchPosFeeAmount, fetchPosRewardersAmount, GraphQL dynamic fields, events, indexed candles | Open, add, decrease, collect fees and rewards, close | Primary range and LP read. Investigate Testnet collection first because no new principal or swap is needed. |
| Cetus vaults | Fungible share in a managed wrapped position | getVaultList, getOwnerVaultsBalance, registry, position field, balance, snapshots | Calculate then deposit or withdraw. Harvest, reinvest and rebalance require their own permissions | Separate share accounting. Do not infer depositor fees from pool APR. |
| Turbos | Address-owned NFT refers to distinct position and pool with fee type | SDK nft/pool, object reads and third-party indexed volume | Mint, increase/decrease, collect or burn | Useful second CLMM. Read only. |
| DeepBook V3 | Visible prices and size on a central limit order book | get_pools, summary, orderbook, ohclv and trades | Balance managers, orders, cancel, swaps, flash loans | Extend existing read-only SUI exit study. No AMM yield implied. |
| DeepBook Margin | SupplierCap shares or shared manager with debt | getMarginManagerIdsForOwner, getUserSupplyShares, margin pool and registry queries, liquidation events | Mint cap, supply, withdraw, borrow, repay, trade, liquidate | Prioritize supply and health. No leveraged trade flow. |
| Suilend | Main market reserves, obligation caps and cTokens | Market, reserve and obligation fields, events, per-reserve interest and oracle timestamps | Deposit, redeem, borrow, repay, claim, refresh | Independent comparison for suppliers. Avoid incompatible SDK peer dependency. |
| Aftermath | USD reference marks and split routing results | Price map, supported protocols and exact input route | Compose and execute swap transactions through its SDK | Use quotes only. No custody or exchange. |

A comparable dollar figure does not make an AMM TVL, book size and lendable balance interchangeable. Compare organic income, subsidies, depth, withdrawal rules and data age separately.
