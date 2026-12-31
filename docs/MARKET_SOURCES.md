# LOFI CITADEL · SUI sale rehearsal

At the visible SUI bids, how much of a proposed sale could meet the operator’s proceeds requirement? The desk starts with the **midpoint of the best DeepBook bid and ask** in USDC per SUI. An optional trade from another venue adds no liquidity. The operator can explicitly select its price as the reference while the book, retrieval time and trade are fresh. The desk checks all three times again on click. An imported trade is for context only.

## What leaves the browser

`GET /api/market/sui-usdc` requests a public snapshot. The [local route](../apps/api/src/server.ts) accepts no parameters or request body. [The reader](../apps/api/src/market.ts) sends only two fixed public HTTPS GETs in parallel. It sends no requested sale size, outside deal, fee assumption, wallet, address, evidence, API key or browser cookie. Each provider can see the API server’s network address and the requested public pair. The market data describes Mainnet liquidity. This route does not construct, sign or execute a transaction and has no effect on Testnet limits, vaults, browser activity or Archive records.

| Source and endpoint | Meaning | Failure handling |
| --- | --- | --- |
| [Mysten Labs DeepBook V3 Mainnet indexer](https://deepbook-indexer.mainnet.mystenlabs.com/orderbook/SUI_USDC?level=2&depth=100) | Level 2 order book. Depth 100 means at most 50 aggregated prices per side. Each pair is a price in USDC/SUI and size in SUI. The top bid and ask determine the reference. | Required. A malformed, unavailable or out-of-window book returns HTTP 502. A timeout returns 504. No fallback to a trade, stale book or example. |
| [Binance Spot market data](https://data-api.binance.vision/api/v3/trades?symbol=SUIUSDC&limit=1) | Single most recent SUI/USDC spot trade. The price and the trade's own timestamp are displayed separately. A trade may precede the book by many seconds. | Optional. Absent, old, ill-formed or unavailable data leaves out the entire `independent` property. No USD, USDT, derived FX conversion or synthetic price. |

### Market identity

On 26 December 2026 at 12:44 UTC, [the Mainnet pool listing](https://deepbook-indexer.mainnet.mystenlabs.com/get_pools) returned HTTP 200. The `SUI_USDC` row identified the following parameters.

| Parameter | Observed value |
| --- | --- |
| Pool ID | `0xe05dafb5133bcffb8d59f4e12465dc0e9faeaa05e3e342a08fe135800e3e4407` |
| Base | `0x2::sui::SUI` (normalized here to short package notation), 9 decimals |
| Quote | `0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC`, 6 decimals |
| Minimum order | 1,000,000,000 MIST = 1 SUI |
| Size increment | 100,000,000 MIST = 0.1 SUI |
| Tick parameter | 100 in the indexer's raw pool metadata |

The book endpoint contains the pair name in its URL and omits the pool ID in its response. The adapter pins this observed mapping. It does not continuously check pool metadata. Reconfirm the ID, asset types, decimals and order rules against the listing before relying on them after a protocol or indexer change. If they change, update the reader, the browser's [case validator](../apps/web/src/risk/case.ts), and the [venue rules](../packages/policy/src/executionCapacity.ts) together. An incoming order's minimum and the size remaining at a displayed level serve different purposes. The reader permits positive residual depth in lot increments below 1 SUI.

## What a snapshot proves

The response uses schema `citadel.market.v1`. It contains `poolId`, `observedAt` (DeepBook timestamp), `fetchedAt` (API server clock when the reads finish), sorted `bids` as `{price, size}` strings, `bestAsk`, and `referencePrice`. When present, `independent` includes the fixed source label, price and trade time in `observedAt`. All times are Unix milliseconds. The timestamp reflects the provider’s report. It does not identify a Sui checkpoint, prove finality or guarantee the book remained unchanged.

- The [shared provider reader](../apps/api/src/providers.ts) rejects redirects and oversized responses, including streamed bodies over 64 KiB. Book and comparison deadlines are 5 and 2 seconds respectively. The reader accepts a strict object shape, one to 50 levels per side, positive decimal strings, descending bids, ascending asks and a positive spread. It rejects duplicate prices, bad rows, malformed timestamps and invalid lots instead of repairing them.
- Prices use an integer scale of 10¹². The reference equals `(bestBid + bestAsk) / 2`. A midpoint requiring more than 12 decimals fails validation. Quantities have up to nine decimals and each must fit an unsigned 64-bit MIST value. Comparison prices use the same price scale. No binary floating point arithmetic determines a midpoint.
- At the time of a read, a timestamp can be at most 90 seconds old or 15 seconds ahead of the server clock. These bounds are local design choices. They allow small clock differences. Check the system clock when fresh provider data appears consistently outside the window.
- Concurrent requests share one in-flight read per server. A successful result can be reused for less than 10 seconds. The reader rechecks both timestamps before reuse, drops an expired comparison independently and preserves the original `fetchedAt`. Failures have a three-second cooldown. There is no polling or automatic retry. HTTP responses carry `Cache-Control: no-store`.
- Visible bids bound the scenario to the returned depth. Liquidity can change, cancel or fill first. The endpoints supply neither guaranteed fills, hidden depth, the operator's fee tier nor a binding outside quote. Local stress assumptions must be disclosed independently. Replaying a saved file can reproduce arithmetic without authenticating its claimed origin.
- A pinned comparison shows changes in visible size at each price before any modeled withdrawals. Prices outside the returned depth may drop out of view as the book moves. A decrease cannot establish whether a bid was filled, cancelled or simply outside the new sample. Once the freshness window closes, the snapshot remains available for historical comparisons.

## Verification on 26 December 2026

These are one-off observations from this workstation. They are historical evidence only and are never loaded as defaults.

| Check in UTC | Result |
| --- | --- |
| 12:44, DeepBook public book | HTTP 200, 50 bids and 50 asks. Best bid 0.56915, best ask 0.56961. |
| 12:45, Binance recent trades | HTTP 200, one SUIUSDC trade, price 0.56930000, about 63 seconds old. This illustrates why a last trade needs its own time. The [24-hour ticker](https://data-api.binance.vision/api/v3/ticker/24hr?symbol=SUIUSDC) also answered but its interval close time is unsuited to dating an individual trade. |
| 12:57:34.619, reader using public endpoints | 628 ms on this run. 50 bids. Best bid 0.56859, best ask 0.56906, midpoint 0.568825. Independent trade 0.56860000. DeepBook time was 4.290 seconds ahead of the API clock. |
| 13:09:14.024, local browser proxy to the API | HTTP 200, 614 ms, 50 bids. Best bid 0.57094, best ask 0.5714, midpoint 0.57117. Independent trade 0.57140000 at 13:08:05.402. An immediate second GET returned the same payload. |

Run `node --test apps/api/test/market.test.ts` for deterministic offline checks. The suite supplies public-response fixtures to the server and has no live-market dependency. These few manual observations do not establish a latency guarantee, service-level agreement, predictable availability by region or permission to redistribute an exchange feed. Review current provider terms and request limits before serving data beyond the local workstation.

## Primary references

All sources below were read on 26 December 2026. The endpoint links above are direct measurements rather than dated publications.

1. [Sui DeepBook V3 indexer reference](https://docs.sui.io/onchain-finance/deepbook/deepbookv3/deepbookv3-indexer), [official source revision dated 14 December 2026](https://github.com/MystenLabs/sui-docs/blob/a6c1108bafffa5b0e235cfb876bb231217f3b6b2/content/sui/onchain-finance/deepbook/deepbookv3/deepbookv3-indexer.mdx). Mainnet base URL, response time units, pool metadata, sort order, combined depth and level format.
2. [Binance official market-data-only documentation, 15 October 2026](https://github.com/binance/binance-spot-api-docs/blob/f0ee79c8ce24dbeda6645211b9504e237fddef19/faqs/market_data_only.md). Public host and available unauthenticated endpoints.
3. [Binance official Spot REST reference, 3 December 2026](https://github.com/binance/binance-spot-api-docs/blob/95ee7ad7cb206007aa11ff0326258ae2c2315cd8/rest-api.md#recent-trades-list). The recent-trade endpoint accepts symbol and limit, has documented request weight 25, and returns a price and per-trade time. The same reference describes millisecond timestamps by default and the separate 24-hour interval fields.
