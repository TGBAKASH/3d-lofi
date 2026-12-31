# Data source matrix

Measurements from small public requests on 28 December 2026 UTC. Latency is one observation in ms. A missing documented limit is not permission for unlimited calls. A fetch timestamp records receipt, never a claim that the vendor refreshed every underlying trade then.

| Source | Status and latency | Useful fields | Time and limits |
| --- | --- | --- | --- |
| [Mainnet GraphQL](https://graphql.mainnet.sui.io/graphql) | 200 · 680 for pool, vault candidate, margin pool and registry | chainIdentifier, checkpoint, object type/contents, previous transaction, owner, packageVersions, dynamic fields | Checkpoint time and object mutation time are separate. Bounded pages, service complexity limits. |
| [Testnet GraphQL](https://graphql.testnet.sui.io/graphql) | 200 · 598 for five positions | Exact CLMM type, AddressOwner, ticks and liquidity | Use its own genesis and packages. |
| [Cetus stats](https://api-sui.cetus.zone/v2/sui/stats_pools?order_by=-tvl&limit=3&offset=0) | 200 · 451 for 3, 781 for 50 | Address, pair, tier, TVL, rolling USD turnover, gross fee, emission arrays | No reliable per-row market timestamp. 45,569 total reported. Offset pagination verified. No published quota found. |
| Cetus dev stats | 503 · 563 | Unavailable | Use Testnet chain state only. The legacy pools_info and guessed v3 pools paths returned 404 and are excluded. |
| [GeckoTerminal Turbos](https://api.geckoterminal.com/api/v2/networks/sui-network/dexes/turbos-finance/pools?page=1) | 200 · 699 | DEX, token IDs, reserve_in_usd, volume_usd.h24 | Public rate-limited service. Bounded pages, cache. Confirm IDs on chain. |
| [Pool candles](https://api.geckoterminal.com/api/v2/networks/sui-network/pools/0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105/ohlcv/day?limit=91) | 200 · 732 for token-denominated daily and 846 for hourly USD | Base/quote metadata, timestamp, OHLC and volume | Historical index, gaps possible. No historical TVL implied. |
| [Aftermath](https://aftermath.finance/api/openapi/spec.json) | POST prices 200 · 1106, trade-route 200 · 677 | Exact type keyed price, raw route amounts, routes, trade fees | Retrieved time only. Validate network, amounts, freshness and types. |
| [DeepBook indexer](https://deepbook-indexer.mainnet.mystenlabs.com/get_pools) | 200 · 757 for pools, 1541 for summary, 789 for SUI_USDC hourly candles | Pool IDs, decimals, market rules, volume, prices, depth | Endpoint-specific timestamps. The spelling ohclv is the indexer's. A margin_supply aggregate is not an individual's position. |
| [Suilend market](https://suiscan.xyz/mainnet/object/0x84030d26d85eaa7035084a057f2f11f701b7e2e4eda87551becbc7c97505ece1) | GraphQL 200 · 1775 | 335,722 response characters including nested reserve data | Check reserve timestamps individually. Market version 9 at observation. |
| Pyth Hermes public latest prices | 401 · 696 | No usable update | No silent peg or substitute collateral value. |
