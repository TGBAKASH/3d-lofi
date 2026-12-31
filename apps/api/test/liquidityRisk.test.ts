import test from "node:test";
import assert from "node:assert/strict";
import { D, DAY, USDC } from "@citadel/liquidity/money";
import { source, type Details } from "@citadel/liquidity/model";
import { defaults, depthMetrics, poolRisk, positionChecks, readRules, volatility, weights } from "@citadel/liquidity/risk";
import { sample } from "../src/liquidity/service.ts";
import { captured, samplePosition } from "./liquidityFixtures.ts";

const time=Date.UTC(2026,11,28,10);
function data():Details {
  const d=structuredClone(captured.detail),p=d.pool;
  p.source=d.source=source("Sui","chain",time,120000,time,50);
  p.market=d.candleSource=source("Market","indexed",time,120000);
  p.a.mark=p.b.mark=p.market;
  p.rewards.forEach(r=>r.token.mark=p.market);
  return d;
}
test("signal is deterministic, fully explained, and requires coverage",()=>{
  const d=data();
  const initial=poolRisk(d,[],time);
  assert.equal(initial.score,undefined);
  assert.equal(initial.status,"Incomplete");
  const earlier=structuredClone(d.pool);
  earlier.source=source("Sui","chain",time-300_000,120_000,time-300_000,49);
  earlier.market=source("Market","indexed",time-300_000,120_000);
  const history=[sample(earlier)];
  const a=poolRisk(d,history,time),b=poolRisk(d,history,time);
  assert.deepEqual(a,b);
  assert.ok(a.scores.every(s=>s.points!==undefined));
  assert.ok(new D(a.coverage).gte(65));
  assert.equal(Object.values(weights).reduce((a,b)=>a+b,0),100);
  const val=a.scores.reduce((n,s)=>n+s.points!*s.weight,0);
  assert.equal(a.score,new D(val).div(100).toFixed());
  assert(a.checks.every(c=>c.id&&c.detail&&c.dimension));
  assert(a.checks.some(c=>c.id==="authority"&&c.state==="unknown"));
  delete d.pool.deployment;assert.equal(poolRisk(d,history,time).score,undefined);
  const late=poolRisk(d,[],time+120000);
  assert.equal(late.score,undefined);assert.equal(late.status,"Critical");
  assert.equal(late.checks.find(c=>c.id==="withdrawal")?.state,"unknown");
});
test("package mismatch overrides the total, and peg checks use the full registered type",()=>{
  const d=data();
  assert.equal(d.pool.a.type,USDC);
  d.pool.a.usd="0.99";
  d.pool.deployment!.published=d.pool.id;
  const a=poolRisk(d,[],time);
  for(const id of ["peg-0","package"])assert(a.checks.some(c=>c.id===id&&c.state==="triggered"));
  assert.equal(a.status,"Critical");
  d.pool.a.type=d.pool.id+"::usdc::USDC";
  assert(!poolRisk(d,[],time).checks.some(c=>c.id.startsWith("peg-")));
});
test("liquidity and emissions changes require comparable recent data, including matching subject",()=>{
  const d=data(),p=structuredClone(d.pool);
  p.source=source("Chain","chain",time-300000,120000,time-300000);
  p.liquidity=String(BigInt(d.pool.liquidity)*2n);
  p.rewards=[];
  const old=sample(p);
  const a=poolRisk(d,[old],time);
  assert.equal(a.change,"-50");
  assert.equal(a.checks.find(c=>c.id==="emission")?.state,"triggered");
  assert.equal(a.checks.find(c=>c.id==="withdrawal")?.state,"triggered");
  assert.equal(poolRisk(d,[old],time,{...defaults,liquidityDrop:51}).checks.find(c=>c.id==="withdrawal")?.state,"clear");
  old.values.completeRewards=false;
  assert.equal(poolRisk(d,[old],time).checks.find(c=>c.id==="emission")?.state,"unknown");
  old.key="other";
  assert.equal(poolRisk(d,[old],time).change,undefined);
  const missing=poolRisk(d,[],time);
  assert(missing.checks.some(c=>c.id==="emission"&&c.state==="unknown"));
});
test("zero-volume baseline and partial candles do not trigger a surge or false volatility",()=>{
  const d=data();d.volume7d="0";
  assert.equal(volatility(d),undefined);
  const signal=poolRisk(d,[],time);
  assert.equal(signal.checks.find(c=>c.id==="volume")?.state,"unknown");
  d.candles=Array.from({length:25},(_,i)=>({at:time-(25-i)*DAY/24,price:i%2?"2":"1"}));
  d.candles.push({at:time,price:"1000000"}); // The current, incomplete hour is excluded.
  const vol=volatility(d)!;assert.equal(vol.count,24);
  assert.equal(new D(vol.daily).toFixed(6),"375.325945");
  assert.equal(poolRisk(d,[],time).checks.find(c=>c.id==="volatility")?.state,"triggered");
});
test("market comparisons reject reused observations and a different indexer",()=>{
  const d=data(),p=structuredClone(d.pool);
  p.source=source("Chain","chain",time-300_000,120_000,time-300_000);
  p.tvl=new D(p.tvl!).mul(2).toFixed();
  const outcome=()=>poolRisk(d,[sample(p)],time).checks.find(c=>c.id==="tvl")?.state;
  assert.equal(outcome(),"unknown");
  p.market=source("Other indexed source","indexed",time-300_000,120_000);
  assert.equal(outcome(),"unknown");
  p.market=source(d.pool.market!.label,"indexed",time-300_000,120_000);
  assert.equal(outcome(),"triggered");
});
test("only explicitly dated recent incentive endings produce a notice",()=>{
  const d=data();
  const ending=()=>poolRisk(d,[],time).checks.find(c=>c.id==="reward-ended")?.state;
  assert.equal(ending(),"clear");
  d.pool.rewards[0]!.end=time;
  assert.equal(ending(),"triggered");
  d.pool.rewards[0]!.end=time-2*DAY;
  assert.equal(ending(),"clear");
  d.pool.warnings.push("Some reward tokens were unavailable.");
  assert.equal(ending(),"unknown");
});
test("a tick gap is never interpolated as available depth and measurements exclude fees",()=>{
  const d=data();
  const metrics=depthMetrics(d)!;
  assert.equal(metrics.down.bands,17);
  assert.equal(metrics.up.bands,17);
  assert(new D(metrics.down.input).gt(0));
  assert(new D(metrics.up.slip!).gt(0));
  d.depth.splice(6,1);
  assert.equal(depthMetrics(d),undefined);
});
test("range, position share and stale warnings remain distinct",()=>{
  const p=samplePosition("cetus");
  p.source=p.pool.source=data().source;
  const all=positionChecks(p,"50",time);
  assert.equal(all.find(c=>c.id==="outside")?.state,"triggered");
  assert.equal(all.find(c=>c.id==="edge")?.state,"clear");
  assert.equal(all.find(c=>c.id==="allocation")?.state,"triggered");
  assert.equal(positionChecks(p,undefined,time).find(c=>c.id==="allocation")?.state,"unknown");
  assert.equal(positionChecks(p,"75",time+121000).find(c=>c.id==="outside")?.state,"unknown");
  p.pool.price=p.range.min;p.range.active=true;
  assert.equal(positionChecks(p,"49",time).find(c=>c.id==="edge")?.state,"triggered");
  p.range.liquidity="0";p.range.active=false;
  assert.equal(positionChecks(p,"1",time).find(c=>c.id==="outside")?.state,"clear");
});
test("invalid settings revert independently, correct values apply",()=>{
  const r=readRules({boundary:2,depegBps:0,volumeDrop:-1,utilization:"94"});
  assert.deepEqual(r,{...defaults,boundary:2,utilization:94});
});
