import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { analyzeExecution, saleUnits, type Bid, type ExecutionMandate } from "../src/executionCapacity.ts";

const sui = 1_000_000_000n;
const priceUnit = 1_000_000_000_000n;
const plain: ExecutionMandate = {
  quantity: "10", lotSize: "1", referencePrice: "1", maximumLossBps: 0, exchangeFeeBps: 0,
  fixedCostUSDC: "0", outsidePrice: "1", outsideCapacity: "10",
};

describe("Sale negotiation limits", () => {
  it("chooses the first eligible size on a plateau caused by rounding the required price up", () => {
    const sale = analyzeExecution([{ price: "1", size: "10000000" }], {
      ...plain, quantity: "10000000", lotSize: "1000000", outsideCapacity: "10000000", fixedCostUSDC: "0.000002",
    });
    const one = 1_000_000n * sui;
    assert.equal(sale.allocation(one).requiredQuote, priceUnit + 2n);
    assert.equal(sale.allocation(2n * one).requiredQuote, priceUnit + 1n);
    assert.equal(sale.allocation(10n * one).requiredQuote, priceUnit + 1n);
    assert.deepEqual(sale.minimumPrice, { outside: 2n * one, price: priceUnit + 1n });
  });

  it("identifies an already covered target without requiring zero as a user quote", () => {
    const sale = analyzeExecution([{ price: "2", size: "10" }], plain);
    assert.deepEqual(sale.minimumPrice, { outside: sui, price: 0n });
    assert.equal(sale.allocation(5n * sui).requiredQuote, 0n);
    assert.equal(sale.allocation(6n * sui).requiredQuote, 333_333_333_334n);
    assert.equal(sale.allocation(0n).requiredQuote, null);
    assert.throws(() => analyzeExecution([], { ...plain, outsidePrice: "0" }), /positive/);
  });

  it("keeps an out-of-range target intact without pretending a supported price can achieve it", () => {
    const sale = analyzeExecution([], {
      ...plain, quantity: "0.1", lotSize: "0.1", outsideCapacity: "0.1",
      fixedCostUSDC: "18446744073709.551615", outsidePrice: "1000000000000",
    });
    const needed = (100_000n + (2n ** 64n - 1n)) * 10_000_000n;
    assert.deepEqual(sale.minimumPrice, { outside: sui / 10n, price: needed });
    assert.equal(sale.best?.requiredQuote, needed);
    assert.ok(needed > priceUnit * priceUnit);
    assert.equal(sale.minimumPassingAllocation, null);
    assert.deepEqual(sale.bands, []);
  });

  it("optimizes unrounded proceeds before breaking exact ties by smaller outside size", () => {
    const book = [{ price: "1", size: "10" }];
    const tie = analyzeExecution(book, plain);
    assert.equal(tie.best?.outside, 0n);
    const better = analyzeExecution(book, { ...plain, outsidePrice: "1.000000000001" });
    assert.equal(better.best?.net, better.exchangeOnly.net);
    assert.equal(better.best?.outside, 10n * sui);
  });
});

describe("Uniform depth cuts", () => {
  it("matches the last passing lot release for book-only and negotiated sales after other shocks", () => {
    // Work in individual 0.1 SUI lots. The last cut retaining k of n lots
    // is floor(10000 * (n - k) / n). Enumerating all these points plus
    // 100% covers the end of every distinct book, without a binary search.
    const units = (lots: number) => (lots / 10).toFixed(1);
    const den = 100_000_000_000n;
    let seed = 87023;
    const draw = (n: number) => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 8) % n;
    for (let trial = 0; trial < 300; trial++) {
      const increment = 1 + draw(5), quantity = increment * (1 + draw(8)), cap = draw(42);
      const minimum = 1 + draw(12), withdraw = draw(8), remove = draw(2) === 1;
      const fee = draw(2000), loss = draw(5000), fixed = BigInt(draw(3));
      const scale = [1_000_000n, 1_000_000_000_000n][draw(2)]!;
      const price = () => BigInt(1 + draw(9)) * scale + BigInt(draw(2));
      const reference = price(), quote = price();
      const target = (BigInt(quantity) * reference * BigInt(10000 - loss) + den - 1n) / den;
      const bids: Bid[] = [], lots: bigint[] = [];
      for (let row = 0; row < 6; row++) {
        const p = price(), count = 1 + draw(10);
        bids.push({ price: saleUnits(p, 12), size: units(count) });
        lots.push(...Array(count).fill(p));
      }
      lots.sort((x, y) => x === y ? 0 : x > y ? -1 : 1);
      const remaining = lots.filter(p => !remove || p !== lots[0]).slice(withdraw);
      const rows = [...new Set(remaining)].map(p => remaining.filter(q => p === q));
      const cuts = new Set([0, 10000]);
      for (const row of rows) {
        for (let lost = 0; lost < row.length; lost++) cuts.add(Math.floor(lost * 10000 / row.length));
      }
      let book: number | null = null, combined: number | null = null;
      for (const cut of [...cuts].sort((a, b) => a - b)) {
        const available = rows.flatMap(row => row.slice(0, Math.floor(row.length * (10000 - cut) / 10000)));
        for (let x = 0; x <= Math.min(cap, quantity); x += increment) {
          const need = quantity - x;
          if (need > available.length || (need > 0 && need < minimum)) continue;
          const gross = available.slice(0, need).reduce((sum, p) => sum + p, 0n);
          const net = (gross * BigInt(10000 - fee) + BigInt(x) * quote * 10000n) / den - fixed;
          if (net < target) continue;
          if (x === 0) book = cut;
          combined = cut;
          break;
        }
      }
      const sale = analyzeExecution(bids, {
        quantity: units(quantity), lotSize: units(increment), outsideCapacity: units(cap),
        referencePrice: saleUnits(reference, 12), outsidePrice: saleUnits(quote, 12),
        exchangeFeeBps: fee, maximumLossBps: loss, fixedCostUSDC: saleUnits(fixed, 6),
      }, {
        removeBestLevel: remove, withdrawnSUI: units(withdraw), depthHaircutBps: draw(10001),
      }, { sizeStep: "0.1", minimum: units(minimum) });
      assert.deepEqual([sale.lastExchangeCut, sale.lastCombinedCut], [book, combined], "trial " + trial);
    }
  });
});
