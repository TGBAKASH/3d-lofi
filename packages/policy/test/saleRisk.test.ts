import { describe, it, expect } from "vitest";
import { analyzeSaleRisk, residualExposure, saleEvidence, type SaleRiskInput, type SaleAssumptions, type SaleSource } from "../src/saleRisk.ts";
import { saleUnits } from "../src/executionCapacity.ts";
import assert from "node:assert/strict";

const now = Date.UTC(2026, 11, 27, 18, 30);
const SUI = 1_000_000_000n;
const base: SaleRiskInput = {
  bids: [
    {price:"2",size:"200000"}, {price:"1.997",size:"150000"}, {price:"1.989",size:"150000"},
    {price:"1.975",size:"120000"}, {price:"1.93",size:"120000"}, {price:"1.89",size:"150000"},
    {price:"1.8",size:"250000"},
  ],
  mandate: { quantity:"500000", lotSize:"1000", referencePrice:"2", maximumLossBps:100, exchangeFeeBps:10,
    fixedCostUSDC:"20", outsidePrice:"1.982", outsideCapacity:"100000" },
  stress: { removeBestLevel: true }, allocationSUI:"32000", source: { kind:"example" }, now,
};
const snapshot = {
  kind: "snapshot", midpoint: "2.01", bestAsk: "2.02", observedAt: now - 1000, fetchedAt: now,
  comparison: { price: "2.009", observedAt: now - 30_000 },
} satisfies SaleSource;

describe("sale evidence and assumptions", () => {
  it("labels prices by origin, clock and measurement and does not authenticate replays", () => {
    expect(analyzeSaleRisk(base).evidence).toMatchObject({ origin: "example", age: "missing", currentBook: false });
    const real = analyzeSaleRisk({ ...base, source: snapshot });
    expect(real.evidence).toMatchObject({ origin: "snapshot", currentBook: true, currentComparison: true });
    expect(real.snapshot).toMatchObject({
      matches: "custom", tradeVsMidpointPpm: -497n, referenceVsMidpointPpm: -4975n, spreadPpm: 9951n,
    });
    const io = { source: snapshot, hasBids: true };
    expect(saleEvidence(io, now + 60_000).currentComparison).toBe(true);
    expect(saleEvidence(io, now + 60_001)).toMatchObject({ currentComparison: false, currentBook: true });
    expect(saleEvidence(io, now + 89_001)).toMatchObject({ age: "stale", currentBook: false });
    expect(saleEvidence(io, now - 15_001)).toMatchObject({ age: "future", currentBook: false });
    expect(saleEvidence({ ...io, imported: true }, now)).toMatchObject({
      age: "current", origin: "file", currentBook: false, currentComparison: false,
    });
    expect(saleEvidence({ ...io, hasBids: false }, now)).toMatchObject({ origin: "empty", currentBook: false });
    expect(saleEvidence({ hasBids: true }, now)).toMatchObject({ origin: "unverified", currentBook: false });
    const elapsed = analyzeSaleRisk({ ...base, source: snapshot, now: now + 1_000_000 });
    expect(elapsed.evidence.age).toBe("stale");
    expect(elapsed.book.selected).toEqual(real.book.selected); // Historical arithmetic is reproducible.
  });

  it("rejects malformed sources and settings instead of silently replacing bad values", () => {
    for (const patch of [
      { kind:"other" }, { bestAsk:"1.98" }, { midpoint:"2.1" }, { fetchedAt:now+90_000 },
      { observedAt:now+16_000 }, { comparison:{ price:"2", observedAt:now-100_000 } },
      { comparison:{ price:"0", observedAt:now } }, { comparison:null },
    ]) {
      expect(() => analyzeSaleRisk({ ...base, source: { ...snapshot, ...patch } as SaleSource })).toThrow();
    }
    expect(() => analyzeSaleRisk({ ...base, source: snapshot, bids: base.bids.slice().reverse() })).toThrow();
    for (const bad of [{depthCutBps:0}, {providerExitBps:10_001}, {moveBps:10_000}, {partialFillBps:0},
      {partialFillBps:10_000}, {stages:1}, {stages:13}, {refillBps:-1}, {moveBps:1.1}, {moveBps:NaN},
      {moveBps:null}, {inventorySUI:"-1"}, {inventorySUI: "1e9"}, null, false]) {
      expect(() => analyzeSaleRisk({ ...base, assumptions: bad as SaleAssumptions })).toThrow();
    }
    expect(() => analyzeSaleRisk({ ...base, allocationSUI:"1.1" })).toThrow();
    expect(() => analyzeSaleRisk({ ...base, now: NaN })).toThrow();
  });

  it("checks both directions of price divergence on unrounded values at the chosen loss tolerance", () => {
    const test=(referencePrice:string, price:string)=>analyzeSaleRisk({
      ...base, mandate:{...base.mandate,referencePrice},
      source:{...snapshot,comparison:{...snapshot.comparison,price}},
    }).snapshot;
    expect(test("2.0301","1.9899")).toMatchObject({tradeBeyondTolerance:false,referenceBeyondTolerance:false});
    expect(test("2.030100000001","1.989899999999")).toMatchObject({tradeBeyondTolerance:true,referenceBeyondTolerance:true});
    expect(test("1.989899999999","2.030100000001")).toMatchObject({tradeBeyondTolerance:true,referenceBeyondTolerance:true});
    const missing=analyzeSaleRisk({...base,source:{...snapshot,comparison:undefined}});
    expect(missing.snapshot?.tradeBeyondTolerance).toBeNull();
  });

  it("computes residual exposure only for a known, sufficient holding", () => {
    expect(analyzeSaleRisk(base).position).toBeNull();
    expect(analyzeSaleRisk({ ...base, assumptions:{ inventorySUI:"600000" } }).position).toEqual({
      inventory:600_000n*SUI, ticketSharePpm:833_334n, remaining:100_000n*SUI, short:0n, markLoss:4_000_000_000n,
    });
    expect(analyzeSaleRisk({ ...base, assumptions:{ inventorySUI:"0" } }).position).toMatchObject({
      ticketSharePpm:null, remaining:null, short:500_000n*SUI, markLoss:null,
    });
    expect(analyzeSaleRisk({ ...base, bids:[], assumptions:{ inventorySUI:"500000" } }).position).toMatchObject({
      remaining:468_000n*SUI, short:0n, markLoss:18_720_000_000n,
    });
    const study=analyzeSaleRisk({...base,assumptions:{inventorySUI:"600000"}});
    const partial=study.book.scenarios.find(r=>r.id==="partial")!;
    expect(residualExposure(study,partial.unfilled)).toEqual({remaining:334_000n*SUI,markLoss:13_360_000_000n});
    expect(residualExposure(analyzeSaleRisk(base),partial.unfilled)).toBeNull();
    expect(()=>residualExposure(study,study.quantity+1n)).toThrow();
    expect(()=>residualExposure(study,-1n)).toThrow();
  });
});

describe("independent execution scenarios", () => {
  it("reconciles the selected split and every shock exactly", () => {
    const study = analyzeSaleRisk(base);
    const { book } = study;
    expect(study.advisory).toBe(true);
    expect(study.target).toBe(990_000_000_000n);
    expect(book.concentration).toMatchObject({
      count:6, visible:940_000n*SUI, three:550_000n*SUI, threeSharePpm:585107n, eligible:300_000n*SUI,
    });
    expect(book.selected).toMatchObject({
      bookFilled:468_000n*SUI, unfilled:0n, net:990_016_460_000n, margin:16_460_000n,
      exchangeFee:927_540_000n, effectivePrice:1_980_032_920_000n, impactPpm:7550n, slippagePpm:9039n, lossPpm:9984n,
    });
    expect(book.firstBreach).toBe(1);
    expect(book.firstSlippageBreach).toBe(10);
    expect(book.priorSlippage?.exceedsSlippage).toBe(false);
    expect(book.prior?.margin).toBe(16_460_000n);
    expect(book.scenarios.map(s => [s.id, s.net])).toEqual([
      ["normal",996_721_748_000n], ["selected",990_016_460_000n], ["depth",958_907_600_000n],
      ["provider",967_284_215_000n], ["move",971_484_210_800n], ["partial",null],
      ["breach",989_923_798_754n], ["slippage",989_089_847_540n], ["buyer",988_290_700_000n], ["joint",949_206_610_700n],
    ]);
    expect(book.scenarios.find(s=>s.id==="partial")).toMatchObject({
      bookFilled:234_000n*SUI, unfilled:234_000n*SUI, effectivePrice:null, margin:null,
    });
    expect(book.removed).toBe(235_000n*SUI);
    expect(book.providerBack.net).toBe(book.selected.net);
    expect(book.stressDelta).toBe(-6_705_288_000n);
    expect(study.bookOnly).toBe(988_290_700_000n);
  });

  it("tests book slippage separately from the total loss floor, including exact equality", () => {
    const study = analyzeSaleRisk({ ...base, assumptions:{ slippageBps:90 } });
    expect(study.book.selected).toMatchObject({ passes:true, exceedsSlippage:true });
    expect(study.book.firstSlippageBreach).toBe(0);
    const flat = analyzeSaleRisk({ ...base, bids:[{price:"1.98",size:"500000"}], stress:{} });
    expect(flat.book.selected).toMatchObject({ passes:false, exceedsSlippage:false, slippagePpm:10000n });
    expect(flat.book.firstSlippageBreach).toBe(1);
    expect(flat.book.scenarios.find(s=>s.id==="slippage")?.exceedsSlippage).toBe(true);
    const noFill = analyzeSaleRisk({ ...base,bids:[] });
    expect(noFill.book.firstSlippageBreach).toBeNull();
    expect(noFill.book.selected.exceedsSlippage).toBeNull();
  });

  it("bounds every distribution of an aggregate anonymous withdrawal", () => {
    const r = analyzeSaleRisk({ ...base, stress:{}, allocationSUI:"0", mandate:{
      ...base.mandate, lotSize:"0.1", quantity:"1", fixedCostUSDC:"0", exchangeFeeBps:0,
    }, bids:[{price:"2",size:"0.5"},{price:"1.9",size:"0.6"},{price:"1.5",size:"0.9"}] });
    const lower = r.book.scenarios.find(s=>s.id==="provider")?.net!;
    const upper = r.book.providerBack.net!;
    expect(r.book.removed).toBe(500_000_000n);
    const outcomes:bigint[]=[];
    for(let first=0;first<=5;first++) for(let second=0;second<=5-first;second++) {
      const last = 5-first-second;
      const bids = [...Array(5-first).fill(200000n),...Array(6-second).fill(190000n),...Array(9-last).fill(150000n)];
      const net = bids.slice(0,10).reduce((sum,value)=>sum+value,0n);
      outcomes.push(net);
      expect(net >= lower && net <= upper).toBe(true);
    }
    expect(outcomes).toContain(lower);
    expect(outcomes).toContain(upper);
  });

  it("separates price-level concentration from unknown owner shares, with conservative lot rounding", () => {
    const r = analyzeSaleRisk({ ...base, stress:{}, allocationSUI:"0", mandate:{
      ...base.mandate, lotSize:"0.1", quantity:"1", fixedCostUSDC:"0",
    }, bids:[{price:"2",size:"0.3"},{price:"2.0",size:"0.2"},{price:"1.95",size:"0.6"}] });
    expect(r.book.concentration.count).toBe(2);
    expect(r.book.concentration.largest?.size).toBe(600_000_000n);
    expect(r.book.removed).toBe(300_000_000n); // 25% of 1.1 SUI, rounded up.
    const loss = r.book.scenarios.find(s=>s.id==="provider")!;
    expect(loss.levels[0]?.size).toBe(200_000_000n);
    expect(r.book.providerBack.levels[0]?.size).toBe(500_000_000n);
    expect(loss.unfilled).toBe(200_000_000n);
    expect(r.book.scenarios.find(s=>s.id==="depth")?.visible).toBe(500_000_000n);
  });

  it("handles no depth, a sub-minimum leg and a full buyer allocation with no invented price", () => {
    const empty = analyzeSaleRisk({ ...base, bids:[] });
    expect(empty.book.selected).toMatchObject({ bookAverage:null, impactPpm:null, lossPpm:null, net:null, passes:false });
    expect(empty.book.firstBreach).toBeNull();
    expect(empty.book.concentration.largestSharePpm).toBeNull();
    const mandate = { ...base.mandate, quantity:"1", lotSize:"0.1", fixedCostUSDC:"0" };
    const small = analyzeSaleRisk({ ...base, mandate, allocationSUI:"0.1" });
    expect(small.book.selected).toMatchObject({ belowMinimum:true, bookFilled:0n, net:null, unfilled:900_000_000n });
    expect(small.staging).toBeNull();
    const buyer = analyzeSaleRisk({ ...base, mandate, allocationSUI:"1", bids:[] });
    expect(buyer.book.selected).toMatchObject({ passes:true, bookAverage:null, impactPpm:null, slippagePpm:null, net:1_982_000n });
    expect(buyer.book.firstBreach).toBeNull();
    expect(buyer.book.scenarios.find(s=>s.id==="buyer")?.net).toBeNull();
  });

  it("finds the first failing whole bp against independent per-lot exhaustive walks, including tiny prices", () => {
    let seed = 6061;
    const draw = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
    const units = (lots:number) => (lots / 10).toFixed(1);
    for (let trial=0; trial<240; trial++) {
      const scale = draw(2) ? 10n ** 12n : 10n ** 6n;
      const price = () => BigInt(1+draw(11))*scale + BigInt(draw(10));
      const lots: bigint[] = [];
      const bids = Array.from({length:5}, () => {
        const p=price(), count=1+draw(14);
        lots.push(...Array(count).fill(p));
        return { price:saleUnits(p,12), size:units(count) };
      });
      lots.sort((a,b)=>a===b ? 0 : a>b ? -1 : 1);
      const quantity = 10+draw(50), outside=draw(quantity+1), quote=price(), fee=draw(1000), cost=draw(5);
      const reference=price(), loss=draw(5000), removed=draw(10), bookRequest=quantity-outside;
      const result = analyzeSaleRisk({
        bids, now, allocationSUI:units(outside), stress:{withdrawnSUI:units(removed)},
        mandate:{quantity:units(quantity), lotSize:"0.1", referencePrice:saleUnits(reference,12), maximumLossBps:loss,
          exchangeFeeBps:fee, fixedCostUSDC:saleUnits(BigInt(cost),6), outsidePrice:saleUnits(quote,12), outsideCapacity:units(quantity)},
      });
      const selected = lots.slice(removed,removed+bookRequest);
      if (selected.length<bookRequest || bookRequest>0&&bookRequest<10) {
        assert.equal(result.book.firstBreach,null);
        continue;
      }
      const raw = selected.reduce((total,p)=>total+p,0n)*BigInt(10000-fee);
      const q = BigInt(outside)*quote*100_000_000n;
      const min = (BigInt(quantity)*reference*BigInt(10000-loss)+99_999_999_999n)/100_000_000_000n;
      let first: number | null = null;
      for(let move=0; move<10000; move++) {
        const net = (raw*BigInt(10000-move)+q)/1_000_000_000_000_000n-BigInt(cost);
        if(net<min){ first=move; break; }
      }
      assert.equal(result.target,min);
      assert.equal(result.book.firstBreach,first,"trial "+trial);
      if (first) assert(result.book.prior?.passes);
      for (const row of result.book.scenarios) {
        assert.equal(row.bookFilled+row.unfilled+row.outside, BigInt(quantity)*100_000_000n);
        assert.equal(row.net===null,row.unfilled>0n);
        assert.equal(row.levels.reduce((s,l)=>s+l.used,0n),row.bookFilled);
        assert(row.levels.every(l=>l.used<=l.size));
      }
    }
  });
});
