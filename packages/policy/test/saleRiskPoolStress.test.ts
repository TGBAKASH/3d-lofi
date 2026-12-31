import { describe, expect, it } from "vitest";
import assert from "node:assert/strict";
import { analyzeSaleRisk, type PoolAssumptions, type SaleRiskInput } from "../src/saleRisk.ts";
import { saleUnits } from "../src/executionCapacity.ts";

const input:SaleRiskInput={
  now:1830000000000,bids:[{price:"2",size:"500000"}],allocationSUI:"0",
  mandate:{quantity:"500000",referencePrice:"2",maximumLossBps:100,exchangeFeeBps:10,
    lotSize:"1000",outsideCapacity:"0",outsidePrice:"2",fixedCostUSDC:"20"},
};
const pool:PoolAssumptions={reserveSUI:"100000000",reserveUSDC:"200000000",feeBps:30,extraCostUSDC:"10",shareBps:10000};
const analyze=(moveBps:number, changes:Partial<PoolAssumptions>={})=>analyzeSaleRisk({
  ...input, assumptions:{pool:{...pool,...changes},moveBps},
}).pool!.shifts!;

describe("constant-product price stress",()=>{
  it("isolates the first price-driven failure before and after an exit",()=>{
    const test=analyze(200);
    expect(test.initial.base.net).toBe(992_024_607_780n);
    expect(test.initial.moved.net).toBe(972_231_986_049n);
    expect(test.initial.previous).toMatchObject({dropBps:20,passes:true,margin:45_412_067n});
    expect(test.initial.firstFailure).toMatchObject({dropBps:21,passes:false,margin:-53_548_106n});
    expect(test.withdrawn.base.net).toBe(990_387_028_152n);
    expect(test.withdrawn.moved.net).toBe(970_643_102_703n);
    expect(test.withdrawn.previous).toMatchObject({dropBps:3,passes:true,margin:90_883_750n});
    expect(test.withdrawn.firstFailure).toMatchObject({dropBps:4,passes:false,margin:-7_831_148n});
    expect(analyze(21).initial.moved).toEqual(test.initial.firstFailure);
    expect(analyze(4).withdrawn.moved).toEqual(test.withdrawn.firstFailure);
  });

  it("reprices a mixed order at constant pool product with separate rounded book proceeds",()=>{
    const test=analyze(3600,{shareBps:5000});
    // 64% of spot implies y times 0.8 and x divided by 0.8.
    const poolOut=160_000_000_000_000n*249_250n/(125_000_000n+249_250n);
    const exited=120_000_000_000_000n*249_250n/(93_750_000n+249_250n);
    const bookNet=250_000n*1_280_000n*999n/1000n;
    expect(test.initial.moved).toMatchObject({poolOutput:poolOut,bookNet,net:poolOut+bookNet-30_000_000n});
    expect(test.withdrawn.moved).toMatchObject({poolOutput:exited,bookNet,net:exited+bookNet-30_000_000n});
    expect(exited<poolOut).toBe(true);
  });

  it("preserves missing-depth, dust, capacity and withdrawal limits without a fabricated failure point",()=>{
    const noDepth=analyzeSaleRisk({...input,bids:[],assumptions:{pool:{...pool,shareBps:5000}}});
    expect(noDepth.pool!.shifts!.initial.moved).toMatchObject({reason:"depth",net:null,unfilled:250_000_000_000_000n});
    expect(analyze(3600,{reserveUSDC:"0.000001"}).initial.moved).toMatchObject({reason:"withdrawn",net:null});
    expect(analyze(3600,{reserveSUI:"18000000000"}).initial.moved).toMatchObject({reason:"capacity",net:null});
    expect(analyze(3600,{reserveUSDC:"0.00001"}).initial.moved).toMatchObject({reason:"dust",net:null});
    expect(analyze(1,{topSharesBps:[10000]}).withdrawn).toMatchObject({
      firstFailure:null,previous:null,moved:{reason:"withdrawn",net:null},
    });
    expect(analyze(9999,{reserveUSDC:"18000000000000"}).initial).toMatchObject({
      firstFailure:null,previous:null,moved:{passes:true},
    });
  });

  it("agrees with a separate high-precision bracket for non-square reserve ratios",()=>{
    const scale=10n**48n;
    let seed=137;
    const draw=(n:number)=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
    for(let index=0;index<125;index++) {
      const drop=1+draw(9999), exit=1+draw(9500), fee=draw(1000);
      const x=BigInt(draw(1_000_000)+1)*10n**9n+BigInt(draw(1000));
      const y=BigInt(draw(2_000_000)+1)*10n**6n+BigInt(draw(1000));
      const test=analyze(drop,{
        reserveSUI:saleUnits(x,9),reserveUSDC:saleUnits(y,6),feeBps:fee,topSharesBps:[exit],
      });
      // Independent root bracket: floor(sqrt(1 - drop/10000) * scale).
      const value=BigInt(10000-drop)*scale*scale/10000n;
      let root=scale;
      while(true) {
        const next=(root+value/root)/2n;
        if(next>=root)break;
        root=next;
      }
      const q=500_000_000_000_000n*BigInt(10000-fee);
      for (const row of [test.initial.moved,test.withdrawn.moved]) {
        const left=BigInt(10000-row.exitBps);
        const out=(sqrt:bigint)=>y*sqrt*left*q*sqrt/(10000n*scale*(x*left*scale+q*sqrt));
        const lower=out(root),upper=out(root+1n);
        assert.equal(lower,upper,"the independent bounds must agree at one millionth");
        assert.equal(lower,row.poolOutput);
      }
    }
  });
});
