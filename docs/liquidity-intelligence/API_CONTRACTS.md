# Service contracts

The design extends `createCitadelServer` under `/api/liquidity`. A public catalog, detail and history have no authorization effects. Public address reads use a JSON body to avoid address-bearing URLs. No externally supplied provider URLs. See [security](SECURITY_ARCHITECTURE.md).

Each adapter declares the protocol, supported networks, product type and capabilities. Market, vault, position, reward, fee, snapshot and operation paths use typed results or explicit unsupported status. Partial data carries warnings and sources. Cached timestamps stay fixed on hits. Clients should not retry malformed input. Responses use the existing no-store and nosniff headers.

The HTTP surface and tested failure behavior are tracked as adapters land. The original `/api/market/sui-usdc` retains the strict two-provider contract documented in [Market sources](../MARKET_SOURCES.md). Existing `/api/verify` accepts direct Testnet SUI transfers only.

## Cetus Testnet fee preview

`POST /api/liquidity/fee-preview` accepts an `application/json` object containing exactly `owner`, `network`, `protocol`, `position` and `pool`. Use 32-byte Sui addresses for the owner and both object IDs. `network` must be `testnet` and `protocol` must be `cetus`. The route rejects query parameters and additional fields. The caller supplies only public identities. The server constructs the single supported operation.

A successful response contains `operation: "cetus-collect-fees"`, `network`, `owner`, `position`, `pool`, two `fees` holdings in pool-token order, `gasMist`, `maximumGasMist`, `source` and `expiresAt`. Amounts in base units are decimal strings. `gasMist` is the estimated net charge in the simulation. The simulation budget is 10,000,000 MIST. The `estimated` source includes the observation time and checkpoint. The result expires within 30 seconds and no later than 45 seconds after the Testnet checkpoint. The API returns no transaction bytes, signatures, digests, or execution authority.

Invalid input returns 400, changed ownership, a paused pool or insufficient sender-owned Testnet gas (scanning up to 5 pages / 250 SUI coins) returns 422, an exhausted rate limit returns 429, and missing or inconsistent upstream evidence fails the preview. This endpoint has its own limit of eight previews per minute per peer within the shared POST budget. Concurrent identical requests may share an in-flight simulation. Successful responses are neither cached for later requests nor written to market history.

## DeepBook Margin

The [lending methodology](LENDING_METHODOLOGY.md) describes the Mainnet pool allowlist, integer scaling, coverage and limitations. No lending route accepts transactions or signatures.

| Endpoint | Input | Result |
| --- | --- | --- |
| `GET /api/liquidity/margin-pools` | No parameters | Up to seven verified pool records, coverage warnings and registry size. Each record carries an asset, clock, checkpoint, stored balances, configuration and calculated metrics. Public cache lifetime is 30 seconds. |
| `GET /api/liquidity/margin-history?id=…` | One supported pool object address | Up to 2,016 public samples from the past seven days ordered by time. Each sample includes asset type, cash, borrowing, supply, rates, utilization and shared withdrawal room. |
| `GET /api/liquidity/margin-prices?id=…` | One supported DeepBook pool ID only | Fixed Cetus market, requested side, canonical coin and counter, USD currency, UTC daily interval, source and up to 31 completed positive-volume closes in chronological order. Times are interval starts in milliseconds. Price and volume are decimal strings. Public cache lasts ten minutes and rolls at UTC midnight. |
| `POST /api/liquidity/margin-supply` | Exactly `owner` and `network` in JSON. The network must be `mainnet`. | Address, checkpoint, number of caps checked, verified positive-share positions, warnings and partial flag. Each item contains the cap ID, pool, shares, stored and accrued value and withdrawal bound. No persistent server-side wallet cache. |
| `POST /api/liquidity/margin-accounts` | JSON with `owner`, `network: "mainnet"` and optional `manager` object ID. No query parameters. | Registered accounts, assets, order book, debt side, shares, source and warnings. A selected manager adds `health` with balances, accrued debts, threshold and optional validated valuation. |

Margin checks allow 12 requests per minute per peer within the shared POST budget. Identical requests can share in-flight reads. Wallet data stays out of public history. Registry evidence lasts at most 60 seconds and selected health lasts at most 30 seconds. Recheck expired results. Amounts are decimal strings in raw asset units. Ratios use nine decimal places. Each oracle price carries its own decimal scale. An absent valuation with positive debt means risk is unknown. A debt-free account has no ratio. Inconsistent manager or price evidence fails the read.

## Suilend

`GET /api/liquidity/suilend-reserves` accepts no parameters. This 30-second public cache serves Mainnet MAIN_POOL reserves matched to the seven supported DeepBook assets. The response includes `items`, `total` (all market reserves), `warnings` and `partial` (missing supported reserves). A missing match does not imply zero supply. An unverified market version, duplicate identity, stale checkpoint or complete failure yields no comparison.

Each item includes the shared market ID, reserve ID, index, coin metadata, chain source, millisecond clock, stored state, curve and recomputed metrics. Cash and shares use integer base units. Fields ending in `Wad` use base units scaled by 10¹⁸. APRs, utilization, cumulative rates and share ratios use fractions scaled by 10¹⁸. The curve inputs are integer percentages and basis points. The stored update time is in seconds. See [lending methodology](LENDING_METHODOLOGY.md).

## DeepBook supplier concentration

`GET /api/liquidity/margin-concentration?id=<pool>` begins or resumes a public scan for a registered Mainnet pool. Send `checkpoint` from the first response on subsequent calls. A mismatch or expired continuation fails. Requests sharing a pool reuse in-flight work. Each call advances at most 400 records, up to 6,400 per scan. The local limit is 18 requests per peer per 30 seconds within the shared GET quota. No owner, capability, table ID, cursor or network override is accepted.

The response contains the network, protocol, pool, asset type, chain source, total entries, scanned entries, count of active entries, total shares, observed shares and up to five largest observed balances in descending order. Amounts are integer strings. Compare scanned with entries before interpreting the largest balances. Partial results require [bounds](LENDING_METHODOLOGY.md#supplier-concentration-evidence). A completed snapshot is valid only through its source expiry. No rows, referral data or capability IDs appear in the response.

## Direct position lookup

`POST /api/liquidity/position` accepts an `application/json` object with `owner`, `network` (`"mainnet"` or `"testnet"`) and `id` (the position NFT object ID). Query parameters and additional fields return 400. The server verifies ownership, supported Move type (Cetus on either network; Turbos on Mainnet only) and matching position/pool checkpoints, returning a single `Position` with `no-store` headers.

`POST /api/liquidity/activity` accepts `network`, `protocol`, `id` (pool object ID) and `position` (object ID) in JSON and returns `{ activity, source }`, where `source` reflects the checkpoint and timestamp of the activity query itself.

## Opt-in Cetus Testnet fee review and receipt verification

Wallet review for Cetus Testnet fee collection is gated behind two opt-in flags that default to off: `GLACIER_TESTNET_FEE_REVIEW=enabled` on the API and `VITE_GLACIER_TESTNET_FEE_REVIEW=enabled` in the web build. Neither endpoint accepts signatures or broadcasts transactions.

| Endpoint | Input | Result |
| --- | --- | --- |
| `POST /api/liquidity/fee-prepare` | Same body as `fee-preview` (`owner`, `network: "testnet"`, `protocol: "cetus"`, `position`, `pool`) | Returns 403 when `GLACIER_TESTNET_FEE_REVIEW !== "enabled"`. Otherwise returns `{ preview, plan }` containing the reconstructed fixed `collect_fee` call terms (`digest`, `checkpoint`, `observedAt`, `table`, object refs, gas price and epoch). No encoded bytes or signatures are returned. Shares the `8 / min` fee preview rate limit per peer. |
| `POST /api/liquidity/fee-receipt` | `{ plan }` matching `validatePlan` | Reconstructs the expected bytes locally, reads the transaction and verifies checkpoint membership (version 2) plus exact `CollectFeeEvent`/balance/gas effects (or gas-only failure effects). Returns a `FeeReceipt` (`outcome: "collected"` or `"failed"`), or HTTP 200 `{ outcome: "unconfirmed", digest, network: "testnet" }` when finality cannot yet be confirmed. Rate limited to `12 / min` per peer. |
