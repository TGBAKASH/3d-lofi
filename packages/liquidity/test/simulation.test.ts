import assert from "node:assert/strict";
import test from "node:test";
import { D, Q64 } from "../src/money.ts";
import { spot } from "../src/range.ts";
import { alignRange, sqrtAtPrice, sqrtAtTick, tickAtSqrt } from "../src/ticks.ts";
import { assumptions, rangeTime, simulate, simulateSafely, strategiesFor, type Assumptions, type Market, type Scenario } from "../src/simulation.ts";
const market:Market={a:"A",b:"B",price:"1",usdB:"1",decimalsA:9,decimalsB:9,spacing:10};
const inputs=assumptions(market);
const scenario:Scenario={market,inputs,strategy:"medium"};
const run=(fields:Partial<Assumptions>,strategy:Scenario["strategy"]="medium")=>simulate({...scenario,strategy,inputs:{...inputs,...fields}});
const near=(a:string,b:string,precision=8)=>assert.equal(new D(a).toFixed(precision),new D(b).toFixed(precision));
test("standard pool matches closed-form IL at eight preset moves",()=>{
  for(const move of [-50,-30,-20,-10,10,20,30,50]){
    const x=run({moveA:String(move)},"standard");
    const factor=new D(1).add(new D(move).div(100));
    near(x.ilPct,factor.sqrt().times(2).div(factor.plus(1)).minus(1).times(100).toFixed(),40);
    near(x.lp,new D(1000).times(factor.sqrt()).toFixed(),40);
    near(x.hold,new D(500).times(factor.plus(1)).toFixed(),40);
  }
  const double=run({moveA:"300"},"standard");
  assert.equal(double.hold,"2500");assert.equal(double.lp,"2000");assert.equal(double.ilPct,"-20");
});
test("ticks map to exact and adjacent integer prices, including asymmetric decimals",()=>{
  for(const t of [-443636,-401010,-1000,-1,0,1,10,33333,443635,443636]){
    const x=sqrtAtTick(t);
    assert.equal(tickAtSqrt(x),t);if(t>-443636)assert.equal(tickAtSqrt(x-1n),t-1);
    for(const [a,b] of [[6,9],[9,6],[9,9]] as const)assert.equal(sqrtAtPrice(spot(x,a,b),a,b),x);
  }
  assert.equal(sqrtAtTick(0),Q64);
  assert.deepEqual(alignRange(spot(sqrtAtTick(-20),9,6),spot(sqrtAtTick(20),9,6),9,6,10),{lower:-20,upper:20});
  assert.deepEqual(alignRange(spot(sqrtAtTick(-21),9,6),spot(sqrtAtTick(19),9,6),9,6,10),{lower:-30,upper:20});
  assert.throws(()=>sqrtAtTick(443637));assert.throws(()=>tickAtSqrt(1n));
});
test("custom bounds round outwards and out-of-range principal becomes a single asset",()=>{
  const below=run({moveA:"-50"},"custom"),above=run({moveA:"50"},"custom");
  assert.equal(below.state,"below");assert.equal(below.closing.b,"0");assert(new D(below.closing.a).gt(0));
  assert.equal(above.state,"above");assert.equal(above.closing.a,"0");assert(new D(above.closing.b).gt(0));
  assert(new D(above.range!.min).lte("0.8"));assert(new D(above.range!.max).gte("1.2"));
  assert.equal(above.crossings,1);
  assert.equal(run({moveA:"0"}).il,"0");
  assert.notEqual(run({moveA:"50"}).ilPct,run({moveA:"50"},"standard").ilPct);
  const atMin=run({moveA:"0",min:"1",max:"2"},"custom");
  const atMax=run({moveA:"0",min:"0.5",max:"1"},"custom");
  assert.equal(atMin.state,"in");assert.equal(atMin.activePct,"100");
  assert.equal(atMax.state,"above");assert.equal(atMax.activePct,"0");
});
test("fees stop outside the band, count only active path time and react to volatile excursions",()=>{
  const below=run({moveA:"0",feeApr:"16",incentiveApr:"8",min:"2",max:"3"},"custom");
  assert.equal(below.fees,"0");assert.equal(below.rewards,"0");
  const t=rangeTime(new D(1),new D("1.5"),new D(1),new D("0.75"),new D("1.25"));
  assert.equal(t.fraction.toFixed(),"0.5");assert.equal(t.crossings,2);
  const swing=run({moveA:"0",excursion:"50",feeApr:"10",days:"365"});
  assert.equal(swing.crossings,2);assert(new D(swing.fees).lt(100));assert.equal(swing.il,"0");
  const relative=run({moveA:"-30",moveB:"-30",feeApr:"0"},"standard");
  near(relative.hold,"700");near(relative.lp,"700");assert.equal(relative.il,"0");
});
test("net cash deducts costs once and keeps old balances separate",()=>{
  const x=run({moveA:"0",days:"365",feeApr:"10",incentiveApr:"5",volumeChange:"-50",feeChange:"-50",rewardChange:"-100",
    collected:"5",unpaid:"9",priorRewards:"1",gas:"1",rebalanceCount:"3",rebalanceCost:"2",exitFeeBps:"100",slippageBps:"100",removed:"50"},"standard");
  assert.equal(x.fees,"25");assert.equal(x.rewards,"0");
  assert.deepEqual([x.swap,x.impact,x.rebalance,x.gas],["5","9.9","6","1"]);
  assert.equal(x.net,"1003.1");assert.equal(x.difference,"3.1");assert.equal(x.totalCash,"1018.1");
  assert.equal(x.returnPct,"0.31");
});
test("observed liquidity, other withdrawals, frozen pools and common comparison capital",()=>{
  const m={...market,activeLiquidity:"1000000000000",tvl:"5000",
    current:{active:true,liquidity:"10000000000",lower:-500,upper:500,managed:false}};
  const s:Scenario={...scenario,market:m,strategy:"current",inputs:{...inputs,days:"365",feeApr:"10",moveA:"0"}};
  const x=simulate(s);assert.equal(x.activeSharePct,"1");near(x.fees,"5",24);
  const z=simulate({...s,inputs:{...s.inputs,removed:"50"}});assert(new D(z.fees).gt(5));
  assert.equal(simulate({...s,market:{...m,paused:true}}).fees,"0");
  const rows=strategiesFor(s);assert.equal(rows.length,6);
  assert(rows.every(v=>v.result&&v.result.capital===x.capital));
  assert(new D(rows[1]!.result!.efficiency).gt(rows[3]!.result!.efficiency));
});
test("invalid scenarios do not reuse a previous result",()=>{
  for(const patch of [{moveA:"-100"},{days:"1.5"},{feeChange:"-112"},{min:"9"},{capital:"0"},{gas:"NaN"},{removed:"100"}]){
    assert.ok(simulateSafely({...scenario,strategy:"custom",inputs:{...inputs,...patch}}).error);
  }
  assert.throws(()=>run({},"current"));
  assert.throws(()=>simulate({...scenario,market:{...market,sqrtX64:"12"}}));
});
