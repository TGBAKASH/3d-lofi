import assert from "node:assert/strict";
import test from "node:test";
import { eventKey, reconcile, review } from "@citadel/liquidity/alerts";
import type { BorrowerRead } from "@citadel/liquidity/borrower";
import { marginPools } from "@citadel/liquidity/lendingMarkets";
import { address } from "@citadel/liquidity/money";
import { source } from "@citadel/liquidity/model";
import { marginFinding, verifiedBorrower } from "../src/liquidity/marginMonitoring.ts";

const manager=address("0xa",true),owner=address("0xb",true),pool=address("0xc",true);
const now=1_798_485_791_828;
function read(held:number,at=now):BorrowerRead {
  const s=source("DeepBook · unsigned Mainnet read","estimated",at,30000,at);
  const price={raw:"100000000",decimals:8};
  return {owner,network:"mainnet",warnings:[],source:s,accounts:[{id:manager,owner,pool,debtSide:1,shares:["0","1000000"],
    assets:[{type:marginPools[2][1],symbol:"DEEP",decimals:6},{type:marginPools[1][1],symbol:"USDC",decimals:6}]}],
    health:{manager,threshold:"1100000000",source:s,balances:["0",String(held)],debts:["0","1000000"],
      valuation:{prices:[price,price],ratio:String(held*1000)}}};
}
function finding(result:BorrowerRead,at=now,buffer=15) {
  return marginFinding(manager,verifiedBorrower(result,owner,manager,at),buffer,at);
}
test("a 15 percent margin buffer starts at exactly 1.265 for a 1.1 threshold and escalates at equality",()=>{
  assert.equal(finding(read(1265001)).checks[0]?.state,"clear");
  assert.equal(finding(read(1265000)).checks[0]?.state,"triggered");
  assert.equal(finding(read(1265000),now,10).checks[0]?.state,"clear");
  const known=finding(read(1200000));
  const log=reconcile([],[known],now);
  assert.equal(log.length,1);
  assert.equal(log[0]?.check.severity,"warning");
  const reviewed=review(log,eventKey(log[0]!),now+100);
  const updated=reconcile(reviewed,[finding(read(1100000,now+200),now+200)],now+200);
  assert.equal(updated[0]?.check.severity,"critical");
  assert.equal(updated[0]?.reviewed,undefined);
  assert.equal(updated[0]?.started,now);
  assert.ok(!JSON.stringify(updated).includes("balances"));
});

test("unpriced, failed, late or expired reads never resolve a liquidation alert",()=>{
  const start=finding(read(1099999));
  const log=reconcile([],[start],now);
  const missing=read(1800000,now+5);
  delete missing.health!.valuation;
  const lost=reconcile(log,[finding(missing,now+5)],now+5);
  assert.equal(lost.length,2);
  assert.equal(lost.find(r=>r.check.id==="liquidation")?.unconfirmed,now+5);
  assert.equal(lost.find(r=>r.check.id==="oracle")?.check.state,"triggered");
  for(const observation of [marginFinding(manager,undefined,15,now+10),
    marginFinding(manager,read(2000000),15,now+30000),finding(read(2000000,now-1),now+10)]){
    assert.ok(reconcile(lost,[observation],now+30000).every(r=>!r.ended));
  }
  const recovery=read(0,now+40000);
  Object.assign(recovery.accounts[0]!,{shares:["0","0"],debtSide:null});
  recovery.health!.debts=["0","0"];
  delete recovery.health!.valuation;
  const end=reconcile(lost,[finding(recovery,now+40000)],now+40000);
  assert.ok(end.every(r=>r.ended===now+40000));
});

test("borrower monitoring rejects the wrong owner, coin, manager, debt side, ratio or lifetime",()=>{
  for(const mutate of [
    (d:BorrowerRead)=>{d.owner=pool;},
    (d:BorrowerRead)=>{d.accounts[0]!.owner=pool;},
    (d:BorrowerRead)=>{d.accounts[0]!.assets[0].type="0x2::deep::DEEP";},
    (d:BorrowerRead)=>{d.accounts[0]!.assets[1].decimals=9;},
    (d:BorrowerRead)=>{d.accounts[0]!.shares=["1","1"];},
    (d:BorrowerRead)=>{d.accounts[0]!.debtSide=null;},
    (d:BorrowerRead)=>{d.health!.manager=pool;},
    (d:BorrowerRead)=>{d.health!.threshold="0";},
    (d:BorrowerRead)=>{d.health!.valuation!.ratio="900000000";},
    (d:BorrowerRead)=>{d.health!.source.expiresAt++;},
  ]){
    const d=read(1500000);mutate(d);
    assert.throws(()=>finding(d));
  }
  assert.throws(()=>finding(read(1500000),now+30000));
  assert.throws(()=>verifiedBorrower(read(1500000),owner,undefined,now));
});
