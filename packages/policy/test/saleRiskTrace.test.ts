import { describe, it, expect } from "vitest";
import assert from "node:assert/strict";
import { saleUnits } from "../src/executionCapacity.ts";
import { analyzeSaleRisk, type SaleRiskInput } from "../src/saleRisk.ts";

const lot = 100_000_000n;
const base: SaleRiskInput = {
  bids:[{price:"1.989", size:"65000"},{price:"1.975", size:"120000"},{price:"1.8",size:"500000"}],
  mandate:{quantity:"468000",lotSize:"1000",referencePrice:"2",maximumLossBps:100,exchangeFeeBps:10,
    fixedCostUSDC:"20",outsidePrice:"2",outsideCapacity:"0"},
  allocationSUI:"0",now:1_900_000_000_000,
};

describe("cumulative slippage by matched lot",()=>{
  it("distinguishes an individual bid below the limit from the first failing average",()=>{
    const { trace } = analyzeSaleRisk(base).book.selected;
    expect(trace.atOrAbove).toBe(650_000n*lot);
    expect(trace.firstExcess).toBe(3);
    expect(trace.stops[2]).toEqual({
      index:1,atPrice:1_170_000n*lot,cumulative:1_820_000n*lot,gross:360_360_000_000n,
      average:1_980_000_000_000n,slippagePpm:10000n,exceeds:false,
    });
    expect(trace.stops[3]).toEqual({
      index:1,atPrice:1_170_001n*lot,cumulative:1_820_001n*lot,gross:360_360_197_500n,
      average:1_979_999_997_252n,slippagePpm:10001n,exceeds:true,
    });
  });

  it("covers first-lot failure, exact first-level equality, an interrupted order and a missing fill",()=>{
    const selected = (price:string) => analyzeSaleRisk({...base,bids:[{price,size:"0.1"},{price:"1.8",size:"0.1"}]}).book.selected;
    const failed=selected("1.979999999999");
    expect(failed.trace.firstExcess).toBe(0);
    expect(failed.trace.stops).toHaveLength(2);
    expect(failed.trace.stops[0]?.gross).toBe(197_999n);
    expect(failed.trace.stops[0]?.slippagePpm).toBe(10001n);
    expect(failed.net).toBeNull();
    const even=selected("1.98");
    expect(even.trace.firstExcess).toBe(1);
    expect(even.trace.atOrAbove).toBe(lot);
    const noFill=analyzeSaleRisk({...base,bids:[]}).book.selected;
    expect(noFill.trace).toEqual({stops:[],firstExcess:null,atOrAbove:0n});
  });

  it("matches independent per-lot walks for every stress, signed slippage and very small prices",()=>{
    let seed=1729;
    const draw=(n:number)=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
    for(let trial=0;trial<150;trial++) {
      const scale=draw(2)?10n**10n:1n;
      const price=()=>saleUnits((100n+BigInt(draw(30)))*scale+BigInt(draw(10)),12);
      const units=(n:number)=>saleUnits(BigInt(n)*lot,9);
      const reference=(110n+BigInt(draw(10)))*scale;
      const limit=draw(1800);
      const result=analyzeSaleRisk({
        ...base,bids:Array.from({length:1+draw(7)},()=>({price:price(),size:units(1+draw(35))})),
        mandate:{...base.mandate,quantity:units(10+draw(100)),lotSize:"0.1",
          referencePrice:saleUnits(reference,12),exchangeFeeBps:draw(500),outsideCapacity:"0.5"},
        stress:{depthHaircutBps:draw(3000)},assumptions:{slippageBps:limit,moveBps:10+draw(1800)},
        allocationSUI:units(draw(6)),
      });
      for(const scenario of result.book.scenarios) {
        const {stops,firstExcess,atOrAbove}=scenario.trace;
        const threshold=reference*BigInt(10000-limit);
        const checkpoints=new Map(stops.map(s=>[s.cumulative,s]));
        assert.equal(checkpoints.size,stops.length);
        let total=0n,quantity=0n,within=0n,crossing:bigint|null=null;
        for(const [index,row] of scenario.levels.entries()){
          const moved=row.price*BigInt(10000-scenario.moveBps);
          for(let atPrice=lot;atPrice<=row.used;atPrice+=lot) {
            total+=moved*lot;
            quantity+=lot;
            if(moved>=threshold)within+=lot;
            if(total<quantity*threshold && crossing===null)crossing=quantity;
            const point=checkpoints.get(quantity);
            if(atPrice===row.used || crossing===quantity || quantity===lot) assert(point);
            if(!point)continue;
            const benchmark:bigint=reference*quantity*10000n;
            const loss:bigint=(benchmark-total)*1_000_000n;
            const rounded:bigint=loss>0n ? (loss+benchmark-1n)/benchmark : loss/benchmark;
            assert.deepEqual(point,{index,atPrice,cumulative:quantity,gross:total/(10n**19n),
              average:total/(quantity*10000n),slippagePpm:rounded,exceeds:total<quantity*threshold});
          }
        }
        assert.equal(atOrAbove,within);
        assert.equal(firstExcess===null?null:stops[firstExcess]!.cumulative,crossing);
        if(firstExcess)assert.equal(stops[firstExcess-1]!.cumulative+lot,crossing);
        assert.equal(stops.at(-1)?.average??null,scenario.bookAverage);
        assert.equal(stops.at(-1)?.slippagePpm??null,scenario.slippagePpm);
        assert.equal(stops.at(-1)?.gross??0n,scenario.bookGross);
        assert.equal(stops.at(-1)?.exceeds??null,scenario.exceedsSlippage);
        assert.equal(stops.at(-1)?.cumulative??0n,scenario.bookFilled);
        assert(stops.length<=scenario.levels.length+3);
      }
    }
  });
});
