import assert from "node:assert/strict";
import test from "node:test";
import { ClmmPoolUtil, TickMath } from "@cetusprotocol/common-sdk";
import { assumptions, marketFor, simulate, strategiesFor } from "@citadel/liquidity/simulation";
import { sqrtAtPrice, sqrtAtTick } from "@citadel/liquidity/ticks";
import { samplePosition } from "./liquidityFixtures.ts";

test("portable tick implementation matches official Q64 values across both directions",()=>{
  for(let t=-443636;t<=443636;t+=479)assert.equal(String(sqrtAtTick(t)),TickMath.tickIndexToSqrtPriceX64(t).toString());
  for(const t of [-443636,-1,0,1,443636])assert.equal(String(sqrtAtTick(t)),TickMath.tickIndexToSqrtPriceX64(t).toString());
});
test("nine price shocks on captured Cetus and Turbos NFTs reproduce SDK principal down to the base unit",()=>{
  const BN=TickMath.tickIndexToSqrtPriceX64(0).constructor as new(v:string)=>ReturnType<typeof TickMath.tickIndexToSqrtPriceX64>;
  for(const venue of ["cetus","turbos"] as const) {
    const p=samplePosition(venue);
    const market=marketFor(p.pool,p);
    const inputs=assumptions(market,p.pool,p);
    for(const moveA of ["-50","-30","-20","-10","0","10","20","30","50"]) {
      const s={market,inputs:{...inputs,moveA},strategy:"current" as const};
      const result=simulate(s);
      const {lower,upper,liquidity}=p.range;
      const sdk=ClmmPoolUtil.getCoinAmountFromLiquidity(new BN(liquidity),
        new BN(String(sqrtAtPrice(result.end,market.decimalsA,market.decimalsB))),
        TickMath.tickIndexToSqrtPriceX64(lower),TickMath.tickIndexToSqrtPriceX64(upper),false);
      assert.equal(result.closing.rawA,sdk.coin_amount_a);assert.equal(result.closing.rawB,sdk.coin_amount_b);
      assert.deepEqual([result.opening.rawA,result.opening.rawB],p.holdings.map(h=>h.raw));
      if(moveA==="0")assert.equal(result.il,"0");
      assert.ok(strategiesFor(s).every(row=>row.result));
    }
  }
});
