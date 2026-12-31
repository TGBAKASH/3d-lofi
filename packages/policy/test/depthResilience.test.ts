import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  analyzeExecution, saleUnits, type Bid, type ExecutionMandate, type SaleOutcome,
} from "../src/executionCapacity.ts";

const SUI = 1_000_000_000n;
const LOT = SUI / 10n;
const book = [
  ["2", "200000"], ["1.997", "150000"], ["1.989", "150000"], ["1.975", "120000"],
  ["1.93", "120000"], ["1.89", "150000"], ["1.8", "250000"],
].map(([price, size]) => ({ price: price!, size: size! }));
const mandate: ExecutionMandate = {
  quantity: "500000", lotSize: "1000", referencePrice: "2", maximumLossBps: 100,
  exchangeFeeBps: 10, fixedCostUSDC: "20", outsidePrice: "1.982", outsideCapacity: "100000",
};

describe("A separate loss at each surviving price", () => {
  it("distinguishes the first failing venue lot from total loss at that price", () => {
    const sale = analyzeExecution(book, mandate, { removeBestLevel: true });
    const risk = sale.bidLosses(32_000n * SUI);
    assert.equal(risk.step, LOT);
    assert.equal(risk.levels.length, 6);
    assert.equal(risk.passing, 2);
    assert.deepEqual(risk.bands, []);
    const first = risk.firstFailure!;
    assert.equal(first.index, 1);
    assert.equal(first.price, 1_997_000_000_000n);
    assert.equal(first.size, 150_000n * SUI);
    assert.equal(first.boundary!.removed, 246n * SUI);
    assert.equal(first.boundary!.before.margin, 1175n);
    assert.equal(first.boundary!.after.margin, -5518n);
    assert.equal(first.after.net, 976_859_630_000n);
    assert.equal(first.after.margin, -13_140_370_000n);
    assert.equal(first, risk.worst);
    assert.equal(risk.levels[3]!.used, 48_000n * SUI);
    assert.equal(risk.levels[3]!.boundary!.removed, 72_412n * SUI);
    assert.equal(risk.levels[4]!.after.margin, 16_460_000n);
    assert.equal(risk.levels[4]!.boundary, null);
  });

  it("keeps the same outside quantity across every independent loss", () => {
    const sale = analyzeExecution(book, mandate);
    assert.equal(sale.bidLosses(0n).passing, 6);
    const bands = [{ from: 32_000n * SUI, to: 100_000n * SUI }];
    for (const outside of [0n, 31_000n, 32_000n, 100_000n]) {
      const result = sale.bidLosses(outside * SUI);
      assert.deepEqual(result.bands, bands);
      assert.equal(result.firstFailure === null, outside >= 32_000n);
    }
    const before = sale.allocation(0n);
    const changed = sale.bidLosses(0n);
    changed.bands[0]!.to = 0n;
    assert.deepEqual(sale.bidLosses(0n).bands, bands);
    assert.deepEqual(sale.allocation(0n), before);
    assert.throws(() => sale.bidLosses(1n), /off step/);
    assert.throws(() => sale.bidLosses(101_000n * SUI), /cap/);
  });

  it("groups duplicates before earlier shocks and leaves empty prices out of the count", () => {
    const sale = analyzeExecution([
      { price: "3", size: "8" }, { price: "2.0", size: "0.1" },
      { price: "2", size: "4.2" }, { price: "1.9", size: "3.9" }, { price: "1.8", size: "0.1" },
    ], { ...mandate, quantity: "3", lotSize: "1", referencePrice: "1", fixedCostUSDC: "0" },
    { removeBestLevel: true, withdrawnSUI: "0.3", depthHaircutBps: 5000 });
    const result = sale.bidLosses(0n);
    assert.deepEqual(result.levels.map(l => [l.index, l.size, l.used]), [
      [1, 20n * LOT, 20n * LOT], [2, 19n * LOT, 10n * LOT],
    ]);
    assert.equal(result.firstFailure!.index, 1);
    assert.equal(result.firstFailure!.boundary!.removed, SUI);
    assert.equal(result.firstFailure!.boundary!.before.passes, true);
    assert.deepEqual(result.firstFailure!.boundary!.after, {
      unfilled: LOT, reason: "depth", margin: null, net: null, passes: false,
    });
    assert.equal(result.worst!.after.unfilled, 11n * LOT);
    assert.deepEqual(result.bands, [{ from: 2n * SUI, to: 3n * SUI }]);
  });

  it("does not count an existing failure as a new break or an empty book as a proof", () => {
    const sale = analyzeExecution(book, mandate, { removeBestLevel: true });
    assert.equal(sale.bidLosses(0n).firstFailure, null);
    const tiny = analyzeExecution([{ price: "2", size: "1" }, { price: "1.99", size: "2" }], {
      ...mandate, quantity: "3", lotSize: "0.1", referencePrice: "1", fixedCostUSDC: "0",
    });
    const short = tiny.bidLosses(21n * LOT);
    assert.equal(short.firstFailure, null);
    assert.equal(short.worst!.after.reason, "minimum");
    assert.deepEqual(short.bands, [{ from: 2n * SUI, to: 2n * SUI }, { from: 3n * SUI, to: 3n * SUI }]);
    assert.equal(tiny.bidLosses(3n * SUI).passing, 2);
    for (const bids of [book, []]) {
      const cut = analyzeExecution(bids, { ...mandate, outsideCapacity: "500000" }, { depthHaircutBps: 10000 });
      assert(cut.allocation(cut.quantity).passes);
      assert.deepEqual(cut.bidLosses(cut.quantity), {
        step: LOT, levels: [], passing: 0, worst: null, firstFailure: null, bands: [],
      });
    }
  });

  it("handles more than u64 aggregate depth and MIST-sized changes without iterating the size grid", () => {
    const max = "18446744073.709551615";
    const maxMist = (1n << 64n) - 1n;
    const sale = analyzeExecution([{ price: "2", size: max }, { price: "2.0", size: max }], {
      ...mandate, quantity: max, lotSize: "0.000000001", outsideCapacity: max,
      referencePrice: "1", outsidePrice: "1.01", fixedCostUSDC: "0",
    }, {}, { sizeStep: "0.000000001", minimum: "0.000000001" });
    const risk = sale.bidLosses(0n);
    assert.equal(risk.firstFailure!.size, 2n * maxMist);
    assert.equal(risk.firstFailure!.boundary!.removed, maxMist + 1n);
    assert.equal(risk.firstFailure!.boundary!.after.unfilled, 1n);
    assert.deepEqual(risk.bands, [{ from: maxMist, to: maxMist }]);
  });

  it("finds an interior passing interval even when both old endpoints and the lower peak neighbor fail", () => {
    const sale = analyzeExecution([
      { price:"6", size:"8.9" }, { price:"4.5", size:"9.2" },
      { price:"3", size:"2.3" }, { price:"1.5", size:"9.4" },
    ], { ...mandate, quantity:"10", lotSize:"1", referencePrice:"4.4", maximumLossBps:0,
      exchangeFeeBps:0, fixedCostUSDC:"0", outsidePrice:"4.3", outsideCapacity:"10" });
    // Removing 6 USDC/SUI leaves 9.2 better-priced SUI. The unrounded
    // maximizer is 0.8 outside, so the first eligible passing size is 1.
    assert.deepEqual(sale.bands, [{ from: 0n, to: 9n * SUI }]);
    assert.deepEqual(sale.bidLosses(0n).bands, [{ from: SUI, to: 5n * SUI }]);
    assert.equal(sale.bidLosses(0n).firstFailure!.index, 0);
    assert.equal(sale.bidLosses(5n * SUI).worst!.after.margin, 0n);
    assert.equal(sale.bidLosses(6n * SUI).worst!.after.margin, -200_000n);
  });

  it("finds the limiting size across all 200 prices when the largest removal comes last", () => {
    const rows = Array.from({length: 200}, (_, i) => ({price: String(200 - i), size: String(i + 1)}));
    const sale = analyzeExecution(rows, {
      ...mandate, quantity: "20100", lotSize: "1", outsideCapacity: "20100", referencePrice: "1",
      outsidePrice: "1", maximumLossBps: 0, exchangeFeeBps: 0, fixedCostUSDC: "0",
    });
    const risk = sale.bidLosses(0n);
    assert.equal(risk.passing, 0);
    assert.equal(risk.firstFailure!.index, 0);
    assert.equal(risk.worst!.index, 199);
    assert.equal(risk.worst!.after.unfilled, 200n * SUI);
    assert.deepEqual(risk.bands, [{ from: 200n * SUI, to: 20100n * SUI }]);
    assert.equal(sale.bidLosses(199n * SUI).passing, 199);
    assert.equal(sale.bidLosses(200n * SUI).passing, 200);
  });

  it("matches an independent per-lot sweep for thresholds, ties, fees, gaps and every common size", () => {
    // Each visible 0.1 SUI lot is a separate array entry, priced in 10^-12
    // USDC/SUI. No book prefixes, interval solver or binary searches here.
    let seed = 8457;
    const random = (n: number) => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n;
    const den = 100_000_000_000n;
    const qty = (lots: number) => saleUnits(BigInt(lots) * LOT, 9);
    for (let trial = 0; trial < 450; trial++) {
      const step = random(4) + 1, n = (random(9) + 1) * step, cap = random(40), minimum = random(12) + 1;
      const priceScale = [1n, 1_000_000n, 1_000_000_000_000n][random(3)]!;
      const price = () => BigInt(1 + random(8)) * priceScale + BigInt(random(2));
      const ref = price(), quote = price(), fee = random(5000), limit = random(9900), fixed = BigInt(random(2));
      const floor = (BigInt(n) * ref * BigInt(10000 - limit) + den - 1n) / den;
      const bids: Bid[] = [];
      const lots: bigint[] = [];
      for (let k = 0; k < 6; k++) {
        const p = price(), s = random(8) + 1;
        bids.push({ price: saleUnits(p, 12), size: qty(s) });
        lots.push(...Array(s).fill(p));
      }
      lots.sort((a, b) => a === b ? 0 : a > b ? -1 : 1);
      const prices = [...new Set(lots)];
      const sale = analyzeExecution(bids, {
        quantity: qty(n), lotSize: qty(step), referencePrice: saleUnits(ref, 12), maximumLossBps: limit,
        exchangeFeeBps: fee, fixedCostUSDC: saleUnits(fixed, 6), outsidePrice: saleUnits(quote, 12), outsideCapacity: qty(cap),
      }, {}, { sizeStep: "0.1", minimum: qty(minimum) });
      function probe(outside: number, p: bigint, remove: number): SaleOutcome {
        const need = n - outside;
        const below = need > 0 && need < minimum;
        const remaining = lots.filter(price => price !== p || remove-- <= 0);
        const unfilled = BigInt(below ? need : Math.max(0, need - remaining.length)) * LOT;
        const gross = remaining.slice(0, need).reduce((a, b) => a + b, 0n);
        const net = unfilled ? null : (gross * BigInt(10000 - fee) + BigInt(outside) * quote * 10000n) / den - fixed;
        const margin = net === null ? null : net - floor;
        const passes = margin !== null && margin >= 0n;
        return { net, margin, unfilled, passes, reason: below ? "minimum" : unfilled ? "depth" : passes ? "passes" : "shortfall" };
      }
      const chosen = random(Math.floor(Math.min(n, cap) / step) + 1) * step;
      const result = sale.bidLosses(BigInt(chosen) * LOT);
      assert.equal(result.levels.length, prices.length);
      let smallest: bigint | null = null;
      for (const row of result.levels) {
        const p = prices[row.index]!;
        const full = lots.filter(v => v === p).length;
        const series = Array.from({ length: full + 1 }, (_, i) => probe(chosen, p, i));
        assert.deepEqual(row.after, series[full], "loss at trial " + trial);
        const first = series.findIndex(r => !r.passes);
        if (first < 1) assert.equal(row.boundary, null);
        else {
          const removed = BigInt(first) * LOT;
          assert.deepEqual(row.boundary, { removed, before: series[first - 1], after: series[first] });
          if (smallest === null || removed < smallest) smallest = removed;
        }
      }
      assert.equal(result.firstFailure?.boundary?.removed ?? null, smallest);
      assert.equal(result.passing, result.levels.filter(r => r.after.passes).length);
      for (let x = 0; x <= Math.min(n, cap); x += step) {
        const outside = BigInt(x) * LOT;
        const everyLossPasses = prices.every(p => probe(x, p, lots.length).passes);
        const inCommonRange = result.bands.some(b => b.from <= outside && outside <= b.to);
        assert.equal(inCommonRange, everyLossPasses, "fixed split " + x + " in trial " + trial);
      }
    }
  });
});
