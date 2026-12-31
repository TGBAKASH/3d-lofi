import { MAX_U64 } from "../../../packages/policy/src/amounts.ts";
import { ApiError } from "./http.ts";
import { providerJson, type ProviderOptions } from "./providers.ts";

// The order book response has no pool ID. Pin the pair and its verified
// /get_pools mapping together. No user-supplied URL, headers or order size.
const POOL_ID = "0xe05dafb5133bcffb8d59f4e12465dc0e9faeaa05e3e342a08fe135800e3e4407";
const BOOK_URL = "https://deepbook-indexer.mainnet.mystenlabs.com/orderbook/SUI_USDC?level=2&depth=100";
const TRADE_URL = "https://data-api.binance.vision/api/v3/trades?symbol=SUIUSDC&limit=1";
const TRADE_SOURCE = "Binance spot · last SUI/USDC trade";
const PRICE_SCALE = 1_000_000_000_000n;
const MIST_PER_LOT = 100_000_000n;
const CACHE_MS = 10_000;
const COOLDOWN_MS = 3_000;

type Bid = { price: string; size: string };
type Comparator = { source: typeof TRADE_SOURCE; price: string; observedAt: number };
export interface MarketSnapshot {
  schema: "citadel.market.v1";
  poolId: string;
  observedAt: number;
  fetchedAt: number;
  bids: Bid[];
  bestAsk: string;
  referencePrice: string;
  independent?: Comparator;
}

function fresh(observedAt: number, now: number) {
  return Number.isSafeInteger(observedAt) && now - observedAt <= 90_000 && observedAt - now <= 15_000;
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new ApiError(502, "The SUI/USDC order book failed validation. No market estimate is available.");
}

function fields(value: unknown, names: string[]): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value) &&
    names.length === Object.keys(value).length && names.every(name => Object.hasOwn(value, name)));
}

// Never coerce floating point numbers or scientific notation. Integer scales
// also distinguish adjacent price levels that would round to the same Number.
function decimal(value: unknown, places: number) {
  check(typeof value === "string" && /^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/.test(value));
  const [whole, fraction = ""] = value.split(".");
  check(fraction.length <= places);
  const units = BigInt(whole + fraction.padEnd(places, "0"));
  check(units > 0n);
  return { value, units };
}

function bookSide(value: unknown, side: "bids" | "asks") {
  check(Array.isArray(value) && value.length > 0 && value.length <= 50);
  let previous: bigint | undefined;
  const levels: Bid[] = [];
  let best = 0n;
  for (const pair of value) {
    check(Array.isArray(pair) && pair.length === 2);
    const price = decimal(pair[0], 12);
    const size = decimal(pair[1], 9);
    // The minimum *new* order size is checked separately by the rehearsal.
    check(size.units <= MAX_U64 && size.units % MIST_PER_LOT === 0n);
    if (previous === undefined) best = price.units;
    else check(side === "bids" ? previous > price.units : previous < price.units);
    previous = price.units;
    levels.push({ price: price.value, size: size.value });
  }
  return { levels, best };
}

function snapshot(data: unknown, fetchedAt: number): MarketSnapshot {
  fields(data, ["timestamp", "bids", "asks"]);
  check(typeof data.timestamp === "string" && /^[1-9]\d{12}$/.test(data.timestamp));
  const observedAt = Number(data.timestamp);
  if (!fresh(observedAt, fetchedAt)) {
    throw new ApiError(502, "The SUI/USDC order book time is outside the freshness window. Check the clock and refresh.");
  }
  const bids = bookSide(data.bids, "bids");
  const asks = bookSide(data.asks, "asks");
  const sum = bids.best + asks.best;
  // A half tick beyond 12 decimal places cannot be represented by v1.
  check(bids.best < asks.best && sum % 2n === 0n);
  const midpoint = sum / 2n;
  const fraction = String(midpoint % PRICE_SCALE).padStart(12, "0").replace(/0+$/, "");
  return {
    schema: "citadel.market.v1", poolId: POOL_ID, observedAt, fetchedAt,
    bids: bids.levels, bestAsk: asks.levels[0]!.price,
    referencePrice: String(midpoint / PRICE_SCALE) + (fraction ? "." + fraction : ""),
  };
}

function comparator(data: unknown): Comparator {
  check(Array.isArray(data) && data.length === 1);
  const trade: unknown = data[0];
  fields(trade, ["id", "price", "qty", "quoteQty", "time", "isBuyerMaker", "isBestMatch"]);
  check(typeof trade.time === "number" && typeof trade.id === "number" && Number.isSafeInteger(trade.id) && trade.id >= 0 &&
    typeof trade.isBuyerMaker === "boolean" && typeof trade.isBestMatch === "boolean");
  decimal(trade.qty, 9);
  decimal(trade.quoteQty, 12);
  return { source: TRADE_SOURCE, price: decimal(trade.price, 12).value, observedAt: trade.time };
}

function marketGet(options: ProviderOptions, url: string, deadline: number) {
  return providerJson(options, "Market source", url, {
    method: "GET", headers: { accept: "application/json" }, credentials: "omit", cache: "no-store",
  }, deadline);
}

/** Per-server, demand-only reader. No timers refresh it and nothing is written
 * to the evidence archive. A missing comparator never replaces the book. */
export function createMarketReader(options: ProviderOptions, now: () => number = Date.now) {
  let cache: MarketSnapshot | undefined;
  let pending: Promise<MarketSnapshot> | undefined;
  let failure: { at: number; error: ApiError } | undefined;

  async function load() {
    const [book, trade] = await Promise.all([
      marketGet(options, BOOK_URL, 5_000).catch(error => {
        const timeout = error instanceof ApiError && error.status === 504;
        throw new ApiError(timeout ? 504 : 502, timeout
          ? "The SUI/USDC order book timed out. Try again later."
          : "The SUI/USDC order book is unavailable. Try again later.");
      }),
      marketGet(options, TRADE_URL, 2_000).then(comparator).catch(() => undefined),
    ]);
    const result = snapshot(book, now());
    if (trade && fresh(trade.observedAt, result.fetchedAt)) result.independent = trade;
    return result;
  }

  return async function read(): Promise<MarketSnapshot> {
    if (pending) return pending;
    const t = now();
    if (cache && t >= cache.fetchedAt && t - cache.fetchedAt < CACHE_MS && fresh(cache.observedAt, t)) {
      if (cache.independent && !fresh(cache.independent.observedAt, t)) {
        const { independent: _expired, ...book } = cache;
        cache = book;
      }
      return cache;
    }
    if (failure && t >= failure.at && t - failure.at < COOLDOWN_MS) throw failure.error;
    cache = undefined;
    pending = load().then(result => {
      cache = result;
      failure = undefined;
      return result;
    }).catch(error => {
      const safe = error instanceof ApiError ? error : new ApiError(502, "The SUI/USDC order book is unavailable.");
      failure = { at: now(), error: safe };
      throw safe;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
