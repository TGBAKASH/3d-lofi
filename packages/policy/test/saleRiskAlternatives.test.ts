import assert from "node:assert/strict";
import { describe, it, expect } from "vitest";
import { analyzeSaleRisk, type SaleRiskInput, type PoolAssumptions } from "../src/saleRisk.ts";
import { saleUnits } from "../src/executionCapacity.ts";

const base: SaleRiskInput = {
  bids:[{price:"2.15",size:"4"},{price:"2",size:"3"},{price:"1.95",size:"2"},{price:"1.7",size:"10"}],
  mandate:{quantity:"10",lotSize:"0.5",referencePrice:"2",maximumLossBps:100,
    exchangeFeeBps:10,fixedCostUSDC:"0.001",outsidePrice:"1.99",outsideCapacity:"5"},
  source:{kind:"manual"}, allocationSUI:"0", now:12345678,
};
const pool: PoolAssumptions = {
  reserveSUI:"1000", reserveUSDC:"2000", feeBps:30, shareBps:5000, extraCostUSDC:"0.1",
};
const SUI = 1_000_000_000n, USDC = 1_000_000n;
const model = (assumptions:Partial<PoolAssumptions>={}) =>
  analyzeSaleRisk({ ...base, assumptions:{pool:{...pool,...assumptions}} }).pool!;

describe("constant-product pool alternative", () => {
  it("never constructs a pool from bids and keeps the order book independent", () => {
    expect(analyzeSaleRisk(base).pool).toBeNull();
    const input = analyzeSaleRisk({ ...base, assumptions:{pool} });
    expect(input.evidence.pool).toBe("missing");
    expect(input.book).toEqual(analyzeSaleRisk(base).book);
    const alt = model();
    expect(alt.spot).toBe(2_000_000_000_000n);
    const netPool = 2000n*USDC*5n*997n/(1_000_000n+5n*997n);
    const netBook = 10_600_000n*999n/1000n;
    expect(alt.current).toMatchObject({
      poolAmount:5n*SUI, bookAmount:5n*SUI, poolOutput:netPool, bookNet:netBook,
      net:netPool+netBook-101_000n, feeEffect:2000n*USDC*5n/1005n-netPool, curveImpactPpm:4976n,
    });
    expect(alt.full.bookNet).toBe(0n);
    expect(alt.stressed?.poolOutput).toBe(1500n*USDC*5n*997n/(750000n+5n*997n));
    expect(alt.stressed?.bookNet).toBe(netBook);
    expect(alt.current?.passes).toBe(true);
    const required = alt.current!.requiredReserve!;
    expect(model({reserveUSDC:saleUnits(required,6)}).current?.margin).toBe(0n);
    expect(model({reserveUSDC:saleUnits(required-1n,6)}).current?.margin).toBe(-1n);
    expect(alt.boundary?.before.passes).toBe(true);
    expect(alt.boundary?.after.passes).toBe(false);
    expect(alt.boundary!.after.exitBps).toBe(alt.boundary!.before.exitBps+1);
  });

  it("applies user-supplied aggregate LP loss including a complete withdrawal", () => {
    const supplied = model({ topSharesBps:[4000,3000,3000] });
    expect(supplied.providerCount).toBe(3);
    expect(supplied.exitBps).toBe(10_000);
    expect(supplied.stressed).toMatchObject({reason:"withdrawn", poolOutput:null, net:null, passes:false, unfilled:5n*SUI});
    expect(supplied.stressedSearch).toMatchObject({best:null, least:null, tested:0});
    expect(model({shareBps:1}).current).toBeNull(); // Rounds below one desk step.
    expect(model({shareBps:9999}).current).toMatchObject({reason:"minimum", unfilled:500_000_000n, net:null});
    expect(model({reserveUSDC:"0.000001"}).current).toMatchObject({reason:"dust", poolOutput:null, net:null});
    const capped = model({reserveSUI:"18446744073.709551615"});
    expect(capped.current).toMatchObject({reason:"capacity", poolOutput:null, net:null});
    expect(capped.normalSearch.tested).toBe(0);
    const empty = analyzeSaleRisk({ ...base, bids:[], assumptions:{pool} }).pool!;
    expect(empty.minimumShareBps).toBe(10_000);
    expect(empty.current).toMatchObject({reason:"depth", net:null});
    expect(empty.normalSearch.best?.shareBps).toBe(10_000);
  });

  it("discounts each staged execution independently on a falling path", () => {
    const r = analyzeSaleRisk({ ...base, bids:[{price:"2.1",size:"100"}],
      assumptions:{stages:4,moveBps:1000} }).staging!;
    const expected = [2100000n,2030000n,1960000n,1890000n].map(p=>p*5n*999n/2000n-1000n);
    expect(r.adverse.current.rows.map(row=>row.net)).toEqual(expected);
    expect(r.adverse.current.net).toBe(expected.reduce((s,n)=>s+n,0n));
    expect(r.adverse.current.net! < r.current.net!).toBe(true);
    expect(r.adverse.firstPassing?.refillBps).toBe(0);
  });

  it("rejects unbounded or impossible assumptions", () => {
    for (const bad of [
      {reserveSUI:"0"},{reserveSUI:"1.0000000001"},{reserveUSDC:"-1"},{reserveUSDC:"0.0000001"},
      {feeBps:10000},{feeBps:"25"},{shareBps:0},{shareBps:10001},{extraCostUSDC:"1e1"},
      {topSharesBps:[]},{topSharesBps:[9000,1001]},{topSharesBps:[0]},{topSharesBps:new Array(11).fill(1)},
      {topSharesBps:[0.5]},{topSharesBps:"100"},{observedAt:NaN},{observedAt:null},
    ]) expect(()=>model(bad as Partial<PoolAssumptions>)).toThrow();
  });

  it("finds the same best share as per-lot enumeration at both liquidity levels", () => {
    let seed = 17141;
    const draw = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
    for (let index=0;index<90;index++) {
      const count = 1+draw(60);
      const sorted = Array.from({length:6},(_,i)=>({ price:BigInt(6-i)*10n**12n+BigInt(draw(5)), lots:1+draw(18) }));
      const bids = sorted.map(row=>({price:saleUnits(row.price,12),size:String(row.lots/10)}));
      const lots = sorted.flatMap(row=>Array<bigint>(row.lots).fill(row.price));
      const x=BigInt(1+draw(100))*SUI, y=BigInt(1+draw(500))*USDC, withdrawal=1+draw(10000), fee=draw(1000);
      const result = analyzeSaleRisk({ ...base, bids, mandate:{...base.mandate,quantity:String(count/10),lotSize:"0.1"},
        assumptions:{providerExitBps:withdrawal, pool:{...pool, reserveSUI:saleUnits(x,9),reserveUSDC:saleUnits(y,6),feeBps:fee}},
      });
      for (const rate of [0, withdrawal]) {
        const left = BigInt(10000-rate);
        const ref: {index:number;net:bigint}[]=[];
        for(let amount=1;amount<=count;amount++) {
          const need = count-amount;
          if (!left || need>lots.length || need>0&&need<10) continue;
          const book = lots.slice(0,need).reduce((n,p)=>n+p,0n)*999n/10_000_000_000n;
          // x and y are multiples of 10,000 so the withdrawal here is exact.
          const q = BigInt(amount)*100_000_000n*BigInt(10000-fee);
          const out = (y/10000n*left)*q/(x*left+q);
          if(!out)continue;
          ref.push({index:Math.ceil(amount*10000/count),net:book+out-101_000n});
        }
        const tested = rate ? result.pool!.stressedSearch : result.pool!.normalSearch;
        const passing = ref.filter(row=>row.net>=result.target);
        const best = ref.sort((a,b)=>a.net===b.net?0:a.net>b.net?-1:1)[0];
        assert.equal(tested.tested,ref.length);
        assert.equal(tested.passing,passing.length);
        assert.equal(tested.best?.shareBps,best?.index);
        assert.equal(tested.best?.sale.net,best?.net);
        assert.equal(tested.least?.shareBps,passing[0]?.index);
        for (const band of tested.profile) {
          const rows = ref.filter(({index})=>{
            const amount = Math.floor(index*count/10000);
            return amount*10000>band.aboveBps*count && amount*10000<=band.toBps*count;
          });
          assert.equal(band.complete,rows.length);
          assert.equal(band.passing,rows.filter(r=>r.net>=result.target).length);
          assert.equal(band.bestBps,rows[0]?.index??null);
          assert.equal(band.highMargin,rows.length?rows[0]!.net-result.target:null);
          assert.equal(band.lowMargin,rows.length?rows.at(-1)!.net-result.target:null);
        }
      }
    }
  });

  it("searches all 10,000 bp even when available desk steps exceed the control grid", () => {
    const r = analyzeSaleRisk({ ...base, mandate:{...base.mandate,quantity:"100000",lotSize:"0.1"},
      bids:[{price:"2",size:"100000"}], assumptions:{ pool:{...pool,reserveSUI:"2000000",reserveUSDC:"4100000"} } });
    expect(r.pool!.normalSearch.tested).toBe(10_000);
    let best = -1n, index = 0;
    for(let bp=1;bp<=10000;bp++) {
      const amount = BigInt(bp)*10n;
      const net = (100000n-amount)*1998000n+4100000n*USDC*amount*997n/(2_000_000_000n+amount*997n)-101_000n;
      if(net>best) {best=net;index=bp;}
    }
    expect(r.pool!.normalSearch.best?.shareBps).toBe(index);
    expect(r.pool!.normalSearch.best?.sale.net).toBe(best);
  });
});

describe("staged sale alternative", () => {
  it("conserves original liquidity with no replenishment, charges each reserve and excludes outside liquidity", () => {
    const study = analyzeSaleRisk({ ...base, allocationSUI:"5", assumptions:{stages:3, refillBps:0} });
    const stages = study.staging!;
    expect(stages.none.rows.map(r=>r.amount)).toEqual([3500000000n,3500000000n,3000000000n]);
    expect(stages.none.rows.map(r=>r.available)).toEqual([19n*SUI,15500000000n,12n*SUI]);
    expect(stages.none.net).toBe(study.bookOnly!-2000n);
    expect(stages.none.reserve).toBe(3000n);
    expect(stages.full.rows.every(r=>r.available===19n*SUI)).toBe(true);
    expect(stages.current).toEqual(stages.none);
    expect(analyzeSaleRisk({...base,assumptions:{stages:12}}).staging).toBeNull();
    const missing = analyzeSaleRisk({ ...base, bids:[{price:"2.5",size:"2.5"}] }).staging!;
    expect(missing.none).toMatchObject({net:null,margin:null,passes:false,unfilled:7500000000n});
    expect(missing.full.passes).toBe(true);
    expect(missing.firstPassing?.refillBps).toBe(10_000);
    expect(missing.previous?.passes).toBe(false);
    expect(analyzeSaleRisk({ ...base, bids:[] }).staging?.firstPassing).toBeNull();
  });

  it("matches an exhaustive whole-bp refill search including per-price lot floors", () => {
    for(let seed=1;seed<=12;seed++) {
      const quantity = 5+seed, count = 2+(seed%4);
      const levels = [12+seed,26,38,seed+22];
      const prices = [25,21,19,18]; // tenths USDC
      const result = analyzeSaleRisk({ ...base,
        bids:levels.map((lots,i)=>({price:String(prices[i]!/10),size:String(lots/10)})),
        mandate:{...base.mandate,quantity:String(quantity),lotSize:"1",referencePrice:"2.2",maximumLossBps:seed*50},
        assumptions:{stages:count},
      });
      let first = null;
      for(let rate=0;rate<=10000;rate++) {
        let book=levels.slice(), net=0, filled=0;
        for(let j=0;j<count;j++) {
          let remaining=(Math.floor(quantity/count)+(j<quantity%count?1:0))*10;
          let gross=0;
          book=book.map((lots,i)=>{
            const used=Math.min(remaining,lots);
            remaining-=used; filled+=used; gross+=used*prices[i]!*10000;
            return lots-used+Math.floor((levels[i]!-lots+used)*rate/10000);
          });
          net+=Math.floor(gross*999/1000)-1000;
        }
        if(filled===quantity*10 && BigInt(net)>=result.target) { first=rate; break; }
      }
      assert.equal(result.staging!.firstPassing?.refillBps??null,first,"seed "+seed);
    }
  });
});
