import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "../src/http.ts";
import { createMarketReader } from "../src/market.ts";
import { createCitadelServer } from "../src/server.ts";

const now = 1_800_000_000_000;
const path = "/api/market/sui-usdc";
const bookUrl = "https://deepbook-indexer.mainnet.mystenlabs.com/orderbook/SUI_USDC?level=2&depth=100";
const tradeUrl = "https://data-api.binance.vision/api/v3/trades?symbol=SUIUSDC&limit=1";
const pool = "0xe05dafb5133bcffb8d59f4e12465dc0e9faeaa05e3e342a08fe135800e3e4407";
const source = "Binance spot · last SUI/USDC trade";
const book = {
  timestamp: String(now - 100), bids: [["0.56915", "3514"], ["0.56906", "0.1"]],
  asks: [["0.56961", "3514"], ["0.56974", "97.3"]],
};
const trade = { id: 42, price: "0.56930000", qty: "1.00000000", quoteQty: "0.56930000",
  time: now - 2_000, isBuyerMaker: true, isBestMatch: true };
const invalid = (error: unknown) => error instanceof ApiError && error.status === 502;

function fixture(data: unknown, extra: unknown = [trade]) {
  const calls: string[] = [];
  let time = now;
  const read = createMarketReader({
    env: {}, fetcher: async url => {
      calls.push(String(url));
      const body = url === bookUrl ? data : extra;
      return body instanceof Response ? body : Response.json(body);
    },
  }, () => time);
  return { calls, read, set: (value: number) => { time = value; } };
}

test("the market route is a fixed, explicit public GET and returns only the v1 fields", async t => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const server = createCitadelServer({
    env: {}, fetcher: async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json(url === bookUrl ? { ...book, timestamp: String(Date.now()) } : [{ ...trade, time: Date.now() }]);
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await once(server, "close"); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const origin = "http://127.0.0.1:" + addr.port;
  const ask = (suffix: string, init?: RequestInit) => fetch(origin + suffix, { signal: AbortSignal.timeout(5000), ...init });
  assert.equal((await ask("/api/health")).status, 200);
  assert.equal((await ask(path, { method: "OPTIONS" })).status, 204);
  assert.equal((await ask(path, { method: "POST" })).status, 405);
  assert.equal((await ask(path, { headers: { origin: "https://untrusted.example" } })).status, 403);
  assert.equal((await ask(path + "?size=1")).status, 400);
  assert.equal(calls.length, 0);
  const response = await ask(path, { headers: { "x-example": "local only" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = await response.json();
  assert.equal(data.schema, "citadel.market.v1");
  assert.equal(data.poolId, pool);
  assert.equal(data.referencePrice, "0.56938");
  assert.equal(data.independent.source, source);
  assert.deepEqual((await (await ask(path)).json()), data);
  assert.deepEqual(calls.map(c => c.url), [bookUrl, tradeUrl]);
  for (const { init } of calls) {
    assert.equal(init?.method, "GET");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.body, undefined);
    assert.deepEqual(init?.headers, { accept: "application/json" });
    assert(init?.signal instanceof AbortSignal);
  }
});

test("calculates only the best-bid/ask midpoint and exposes full visible bids", async () => {
  const f = fixture(book);
  const result = await f.read();
  assert.deepEqual(result, {
    schema: "citadel.market.v1", poolId: pool, observedAt: now - 100, fetchedAt: now,
    bids: [{ price: "0.56915", size: "3514" }, { price: "0.56906", size: "0.1" }],
    bestAsk: "0.56961", referencePrice: "0.56938", independent: { source, price: trade.price, observedAt: trade.time },
  });
});

test("fixed point midpoint preserves the twelfth decimal place even for prices above Number precision", async () => {
  const f = fixture({ ...book, bids: [["900719.925474099311", "18446744073.7"]], asks: [["900719.925474099313", "1"]] });
  assert.equal((await f.read()).referencePrice, "900719.925474099312");
  const integral = fixture({ ...book, bids: [["0.95", "1.000000000"]], asks: [["1.05", "0.100000000"]] });
  assert.equal((await integral.read()).referencePrice, "1");
  await assert.rejects(fixture({ ...book, bids: [["0.5", "1"]], asks: [["0.500000000001", "1"]] }).read(), invalid);
});

test("rejects crossed, locked, repeated, reversed, missing or oversized levels on either side", async () => {
  const fifty = Array.from({ length: 50 }, (_, i) => ["0." + (500 - i), "1"]);
  assert.equal((await fixture({ ...book, bids: fifty }).read()).bids.length, 50);
  const malformed = [
    null, [], {}, { ...book, symbol: "SUIUSD" }, { ...book, bids: [] }, { ...book, asks: null },
    { ...book, bids: [...fifty, ["0.450", "1"]] }, { ...book, asks: Array(51).fill(["1", "1"]) },
    { ...book, bids: [["0.59", "1"]] }, { ...book, asks: [book.bids[0]] },
    { ...book, asks: [["0.6", "1"], ["0.60", "2"]] }, { ...book, bids: [...book.bids].reverse() },
    { ...book, asks: [...book.asks].reverse() }, { ...book, bids: [book.bids[0], book.bids[0]] },
    { ...book, bids: [["0.1", "1", "extra"]] }, { ...book, asks: [["0.6"]] },
    { ...book, asks: [["0.61", "1"], ["0.62", "0"]] },
  ];
  for (const input of malformed) await assert.rejects(fixture(input).read(), invalid);
});

test("rejects noncanonical numbers, excessive precision, invalid lot sizes and MIST overflow", async () => {
  for (const invalidPrice of ["-1", "0", "0.0000", ".", "1e-3", "0.1234567890123", 0.125, "0.1 ", ".2", "00.12", "0.5\n", "9".repeat(1024)]) {
    await assert.rejects(fixture({ ...book, bids: [[invalidPrice, "2"]] }).read(), invalid);
  }
  for (const size of ["0", "1.1e7", "-5", "1.0000000000", "0.11", "0.000000001", 5, "18446744073.8", "1,000"]) {
    await assert.rejects(fixture({ ...book, asks: [["0.6", size]] }).read(), invalid);
  }
});

test("checks millisecond dates, inclusive age and clock skew both before and during reuse", async () => {
  for (const timestamp of [String(now + 15_001), String(now - 90_001), String(now / 1000), now, "0" + now, "NaN"]) {
    await assert.rejects(fixture({ ...book, timestamp }).read(), invalid);
  }
  for (const timestamp of [String(now - 90_000), String(now + 15_000)]) {
    assert.equal((await fixture({ ...book, timestamp }).read()).observedAt, Number(timestamp));
  }
  const f = fixture({ ...book, timestamp: String(now - 89_999) });
  await f.read();
  f.set(now + 2);
  await assert.rejects(f.read(), invalid);
  assert.equal(f.calls.length, 4);
});

test("omits malformed, stale, unavailable and mismatched comparators without substituting the midpoint", async () => {
  const bad = [
    [], [trade, trade], [{ ...trade, symbol: "SUIUSD" }], [{ ...trade, time: String(now) }],
    [{ ...trade, time: now - 90_001 }], [{ ...trade, time: now + 15_001 }], [{ ...trade, qty: "0" }],
    [{ ...trade, price: "1e-2" }], [{ ...trade, price: 0.8 }], [{ ...trade, price: "0" }],
    new Response("upstream error", { status: 503 }), new Response("<html>bad JSON</html>"),
  ];
  for (const data of bad) {
    const result = await fixture(book, data).read();
    assert(!Object.hasOwn(result, "independent"));
    assert.equal(result.referencePrice, "0.56938");
  }
  const f = fixture(book, [{ ...trade, time: now - 90_000 }]);
  const first = await f.read();
  assert.ok(first.independent);
  f.set(now + 1);
  assert(!Object.hasOwn(await f.read(), "independent"));
  assert.ok(first.independent, "Reading an older snapshot must not mutate it");
  assert.equal(f.calls.length, 2);
});

test("coalesces simultaneous reads, keeps the real fetch time and never polls in the background", async () => {
  const f = fixture(book);
  assert.equal(f.calls.length, 0);
  const all = await Promise.all(Array.from({ length: 25 }, f.read));
  assert(all.every(snapshot => snapshot.fetchedAt === now));
  assert.equal(f.calls.length, 2);
  f.set(now + 9_999);
  assert.equal((await f.read()).fetchedAt, now);
  assert.equal(f.calls.length, 2);
  f.set(now + 10_000);
  assert.equal(f.calls.length, 2);
  assert.equal((await f.read()).fetchedAt, now + 10_000);
  assert.equal(f.calls.length, 4);
  f.set(now);
  assert.equal((await f.read()).fetchedAt, now);
  assert.equal(f.calls.length, 6);
});

test("rejects malformed or oversized upstream responses without exposing provider data", async () => {
  for (const raw of [
    new Response("provider-trace"), new Response("provider-trace", { status: 429 }),
    new Response(JSON.stringify(book), { headers: { "content-length": "65537" } }),
    new Response(" ".repeat(65537) + JSON.stringify(book)), new Response(new Uint8Array([255,254,255])),
  ]) {
    await assert.rejects(fixture(raw).read(), error =>
      invalid(error) && error instanceof Error && !/provider-trace|429|https:/.test(error.message));
  }
});

test("a failed refresh cannot return expired data, retry automatically or reveal raw errors", async () => {
  let t = now, calls = 0;
  const read = createMarketReader({ env: {}, fetcher: async url => {
    if (url === tradeUrl) return Response.json([trade]);
    calls++;
    if (calls === 2) throw new Error("private upstream information");
    return Response.json(book);
  } }, () => t);
  await read();
  t += 10_000;
  const failures = await Promise.allSettled([read(), read(), read()]);
  for (const result of failures) {
    assert.equal(result.status, "rejected");
    assert(invalid(result.reason));
    assert.doesNotMatch(result.reason.message, /private upstream/);
  }
  t += 2_999;
  await assert.rejects(read(), invalid);
  assert.equal(calls, 2);
  t++;
  assert.equal((await read()).fetchedAt, t);
  assert.equal(calls, 3);
});

test("provider deadlines abort a hung GET and allow the independent trade to time out alone", async () => {
  for (const slow of [bookUrl, tradeUrl]) {
    const read = createMarketReader({ env: {}, timeoutMs: 20, fetcher: async (url, init) => {
      if (url === slow) await delay(1_000, null, { signal: init?.signal ?? undefined });
      return Response.json(url === bookUrl ? book : [trade]);
    } }, () => now);
    if (slow === bookUrl) await assert.rejects(read(), error => error instanceof ApiError && error.status === 504);
    else assert(!Object.hasOwn(await read(), "independent"));
  }
});
