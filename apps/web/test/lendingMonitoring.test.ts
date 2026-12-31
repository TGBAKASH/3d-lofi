import assert from "node:assert/strict";
import test from "node:test";
import { eventKey, reconcile, review } from "@citadel/liquidity/alerts";
import { suilendMarket, suilendReserves } from "@citadel/liquidity/lendingMarkets";
import type { MarginPool } from "@citadel/liquidity/margin";
import { source } from "@citadel/liquidity/model";
import type { SuilendReserve } from "@citadel/liquidity/suilend";
import { checkedMarginPool, checkedMarkets, checkedReserve, lendingObservations, watchedMarkets } from "../src/liquidity/lendingMonitoring.ts";
import data from "../../api/test/fixtures/deepbook-margin.json" with {type:"json"};

const pin=suilendReserves[1]!,now=data[1]!.at;
function market(checkpoint=10) {
  const s=source("observed","chain",now,120000,now,checkpoint);
  const pool=checkedMarginPool({...data[1]!.input,clock:now,supply:"1000000000",borrow:"900000000",
    source:s,metrics:{utilization:"0"}} as MarginPool);
  const reserve=checkedReserve({asset:pool.asset,market:suilendMarket,id:pin.id,index:pin.index,clock:now,
    protocol:"suilend",network:"mainnet",source:s,shares:"100",cash:"1",feesWad:"0",debtWad:"9000000000000000000",
    cumulativeRate:"1000000000000000000",updatedSeconds:Math.floor(now/1000),
    curve:{utilizationPct:[0,100],borrowBps:["0","1000"],spreadBps:"1000"},metrics:{utilization:"0"}} as SuilendReserve);
  return {pool,reserve};
}
function findings(p?:MarginPool,r?:SuilendReserve,threshold=90,at=now) {
  return lendingObservations([pin.pool],p?[p]:undefined,r?[r]:undefined,threshold,at)[0]!.markets.map(m=>m.finding);
}

test("canonical lending pairs deduplicate saved IDs and do not select symbols or reserve IDs",()=>{
  assert.deepEqual(watchedMarkets(undefined),[]);
  assert.deepEqual(watchedMarkets("USDC"),[]);
  assert.deepEqual(watchedMarkets(["",pin.id,pin.type,pin.symbol,null]),[]);
  assert.deepEqual(watchedMarkets([pin.pool,pin.pool]),[pin]);
  const {pool,reserve}=market();
  assert.equal(checkedMarginPool({...pool,asset:{...pool.asset,symbol:"WAL"}}).asset.symbol,pin.symbol);
  assert.equal(checkedReserve({...reserve,asset:{...pool.asset,symbol:"WAL"}}).asset.symbol,pin.symbol);
  for(const input of [pool,reserve]) {
    const check=input.protocol==="deepbook"?checkedMarginPool:checkedReserve;
    for(const change of [{network:"testnet"},{id:pin.type},{asset:{...pool.asset,decimals:8}},
      {asset:{...pool.asset,type:suilendReserves[0]!.type}},{clock:now-15001},{source:{...input.source,checkpoint:0}},
      {source:{...input.source,observedAt:undefined}},{source:{...input.source,expiresAt:now+120001}},
      {source:{...input.source,quality:"estimated"}}])assert.throws(()=>check({...input,...change} as never));
  }
  assert.throws(()=>checkedReserve({...reserve,index:0}));
  assert.throws(()=>checkedReserve({...reserve,market:pin.id}));
  assert.throws(()=>checkedMarkets({items:[pool,pool],warnings:[]},checkedMarginPool));
  const another={...data[0]!.input,clock:now,source:market(11).pool.source} as MarginPool;
  assert.throws(()=>checkedMarkets({items:[pool,another],warnings:[]},checkedMarginPool),/different checkpoints/);
});

test("each venue uses exact fixed-point utilization including equality, independent of returned metrics",()=>{
  const {pool,reserve}=market();
  assert.equal(pool.metrics.utilization,"900000000");
  assert.equal(reserve.metrics.utilization,"900000000000000000");
  const rows=findings(pool,reserve);
  assert.ok(rows.every(f=>f.checks[0]!.state==="triggered"));
  assert.equal(rows[0]!.subject,"mainnet:deepbook:"+pin.pool);
  assert.equal(rows[1]!.subject,"mainnet:suilend:"+pin.id);
  assert.equal(rows[1]!.target,"#glacier/lending/"+pin.pool);
  const justBelow=findings(checkedMarginPool({...pool,borrow:"899999999"}),
    checkedReserve({...reserve,debtWad:"8999999999999999999"}));
  assert.ok(justBelow.every(f=>f.checks[0]!.state==="clear"&&f.checks[0]!.detail.includes("just under 90%")));
  assert.ok(findings(pool,reserve,91).every(f=>f.checks[0]!.state==="clear"));
  assert.throws(()=>findings(pool,reserve,101));
});

test("review, severity, loss of one venue, expiry, older responses and recovery are independent",()=>{
  const {pool,reserve}=market();
  const start=findings(pool,reserve);
  assert.equal(reconcile([],start,now,{utilization:"off"}).length,0);
  const open=reconcile([],start,now);
  const reviewed=review(open,eventKey(open[1]!),now+1);
  const one=reconcile(reviewed,findings(pool,undefined,91),now+2);
  assert.equal(one[0]!.subject,start[1]!.subject);
  assert.equal(one[0]!.reviewed,now+1);
  assert.equal(one[0]!.unconfirmed,now+2);
  assert.equal(one[1]!.ended,now+2);
  const earlier=market(9);
  assert.ok(reconcile(one,findings(undefined,earlier.reserve,91),now+3)[0]!.unconfirmed);
  const later=now+120000;
  assert.ok(reconcile(one,findings(pool,reserve,91,later),later)[0]!.unconfirmed);
  const escalation=reconcile(one,start,now+4,{utilization:"critical"});
  assert.ok(escalation.filter(r=>!r.ended).every(r=>!r.reviewed&&!r.unconfirmed&&r.check.severity==="critical"));
  const recovered=reconcile(one,findings(pool,reserve,91),now+5);
  assert.ok(recovered.every(r=>r.ended&&!r.unconfirmed));
});
