import test from "node:test";
import assert from "node:assert/strict";
import { DAY } from "../src/money.ts";
import { check } from "../src/risk.ts";
import { eventKey, reconcile, review, type Finding } from "../src/alerts.ts";
import { source } from "../src/model.ts";

const finding=(state?:boolean):Finding=>({subject:"pool",target:"#glacier/guardian",label:"Market",checks:[
  check("edge","Near boundary",state,"warning","A movement of 3% reaches the lower boundary.")
]});
test("deduplication, acknowledgement, escalation, clear and reopen",()=>{
  const triggered=finding(true);
  let log=reconcile([],[triggered,triggered],1000);
  assert.equal(log.length,1);
  log=review(log,eventKey(log[0]!),1100);
  log=reconcile(log,[triggered],1200);
  assert.deepEqual([log.length,log[0]?.reviewed,log[0]?.last,log[0]?.started],[1,1100,1000,1000]);
  log=reconcile(log,[triggered],1210,{edge:"critical"});
  assert.equal(log[0]!.reviewed,undefined);
  assert.equal(log[0]!.check.severity,"critical");
  log=reconcile(log,[finding(false)],1300);
  assert.equal(log[0]?.ended,1300);
  const reopened=reconcile(log,[triggered],1400);
  assert.equal(reopened.length,2);
  assert.notEqual(eventKey(reopened[0]!),eventKey(reopened[1]!));
  assert.equal(reconcile(log,[],1301+120*DAY).length,0);
});
test("fresh evidence updates the last confirmation and polling the same sample does not",()=>{
  const x=finding(true);
  x.checks[0]!.source=source("Chain","chain",100,120_000,100);
  let log=reconcile([],[x],100);
  log=reconcile(log,[x],200);
  assert.equal(log[0]!.last,100);
  const next=structuredClone(x);
  next.checks[0]!.source=source("Chain","chain",300,120_000,300);
  assert.equal(reconcile(log,[next],310)[0]!.last,310);
});
test("only a fresh complete ownership read resolves a position that disappeared",()=>{
  const x={...finding(true),subject:"position:1"};
  const log=reconcile([],[x,finding(true)],100);
  assert.equal(reconcile(log,[],101,{}, {checkedAt:99,subjects:new Set()}).filter(i=>i.ended).length,0);
  assert.equal(reconcile(log,[],101,{}, {checkedAt:101,subjects:new Set([x.subject])}).filter(i=>i.ended).length,0);
  const result=reconcile(log,[],101,{}, {checkedAt:101,subjects:new Set()});
  assert.equal(result.find(i=>i.subject===x.subject)?.ended,101);
  assert.equal(result.find(i=>i.subject==="pool")?.unconfirmed,101);
});
test("missing data, removed subjects and clock reversal cannot silently clear alerts",()=>{
  let log=reconcile([],[finding(true)],100);
  log=reconcile(log,[finding()],110);
  log=reconcile(log,[],120);
  assert.equal(log.length,1);assert.equal(log[0]!.unconfirmed,110);
  assert.equal(log[0]!.ended,undefined);
  log=reconcile(log,[finding(false)],99);assert.equal(log[0]?.ended,undefined);
  log=reconcile(log,[finding(true)],150);assert.equal(log[0]!.unconfirmed,undefined);
  assert.equal(log.length,1);
});
test("late refreshes of an earlier checkpoint cannot clear or reconfirm an incident",()=>{
  const active=finding(true);
  active.checks[0]!.source=source("Chain","chain",200,120_000,190,50);
  const log=reconcile([],[active],200);
  for(const state of [true,false]){
    const late=finding(state);
    late.checks[0]!.source=source("Chain","chain",210,120_000,180,49);
    assert.deepEqual(reconcile(log,[late],210),log);
  }
  const fresh=finding(false);
  fresh.checks[0]!.source=source("Chain","chain",240,120_000,230,51);
  assert.equal(reconcile(log,[fresh],240)[0]?.ended,240);
});
test("empty, unknown, duplicate and muted results do not open alerts",()=>{
  assert.equal(reconcile([],[finding(),finding(false)],100).length,0);
  assert.equal(reconcile([],[finding(true)],100,{edge:"off"}).length,0);
  assert.equal(reconcile([],[finding(true),{...finding(true),subject:"other"}],100).length,2);
});
