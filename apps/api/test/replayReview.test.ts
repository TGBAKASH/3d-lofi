import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { checkReviewText, MAX_REVIEW_FILE, reviewFingerprint, reviewText, type ReviewFile } from "../../../packages/policy/src/reviewFile.ts";
import { replayReview } from "../src/replayReview.ts";
import { current, fixture, marker, other, proof } from "./verificationSetup.ts";

test("an exported human decision replays under the historical policy after later changes without writing the journal",async t=>{
  const {inspect,approve,send,timer,path,policy,stat,f}=await fixture(t,{file:true});
  const paid=await inspect("HIST-1","0.55");
  timer.now+=1000;
  const approved=await approve(paid,true);
  const view=await send({action:"select",id:approved.id});
  const text=reviewText(view.selected!,view);
  assert.equal(await reviewFingerprint(text),createHash("sha256").update(text).digest("hex"));
  assert.equal(checkReviewText(text).report!.digest,approved.approval!.digest);
  assert(!text.includes("encoded")&&!text.includes("signature")&&!text.includes(marker));
  timer.now+=1000;
  await send({action:"rules",version:2,policy:{...policy,version:3,paused:true}});
  const before=readFileSync(path),reads=f.calls.length;
  const audit=replayReview(text,path);
  assert.equal(audit.decisions,3);assert.equal(audit.authorizesExecution,false);
  assert(audit.matchedAt<audit.events);
  assert.deepEqual(before,readFileSync(path));
  assert.equal(f.calls.length,reads);assert.equal(stat.verified,0);assert.equal(stat.attempts,0);
  const altered=JSON.parse(text) as ReviewFile;
  altered.review.council!.findings[0]!.summary="Changed annotation";
  assert.throws(()=>replayReview(JSON.stringify(altered,null,2),path),/Journal replay/);
  altered.review=JSON.parse(text).review;
  altered.head="1".repeat(64);
  assert.throws(()=>replayReview(JSON.stringify(altered,null,2),path),/Journal replay/);
});

test("history replay includes another live hold and distinguishes a preflight denial without a transaction",async t=>{
  const {inspect,send,path,draft}=await fixture(t,{file:true});
  const open=await draft("DRAFT-01");
  const active=await send({action:"select",id:open.id});
  assert.equal(replayReview(reviewText(open,active),path).decisions,0);
  const held=await inspect("BOOK-01");
  assert.equal(held.hold,"held");
  const denied=await inspect("BOOK-02");
  assert.equal(denied.phase,"FAILED");assert.equal(denied.ruling?.budget?.reserved,held.intent.amount);
  const text=reviewText(denied,await send({action:"select",id:denied.id}));
  const local=checkReviewText(text);
  assert.equal(local.report,undefined);assert.equal(local.simulation,"absent");
  assert.equal(replayReview(text,path).decisions,1);
});

test("portable check refuses changed plans, gas values, command edges, owners, balances and timelines",async t=>{
  const {inspect,approve,send}=await fixture(t);
  const approved=await approve(await inspect("HIST-1","0.55"),true);
  const text=reviewText(approved,await send({action:"select",id:approved.id}));
  const changes:((file:ReviewFile)=>void)[]=[
    x=>{x.authorizesExecution=true as false;},x=>{x.policy.version++;},x=>{x.review.intent.amount="10";},
    x=>{x.review.intent.recipient=other;},x=>{x.review.instruction="Send 0.2 SUI to Alice";},
    x=>{x.review.inspection!.commands[0]!.arguments[0]!.source="input:1";},
    x=>{x.review.inspection!.gasPayments[0]!.version="11";},x=>{x.review.observation!.epoch="120";},
    x=>{x.review.inspection!.gasPrice="7";},x=>{x.review.inspection!.nodes[0]!.flagged=true;},
    x=>{x.review.simulation!.fee="21";},x=>{x.review.simulation!.gas!.storageCost="10";},
    x=>{x.review.simulation!.objects[0]!.outputOwner=other;},x=>{x.review.simulation!.objects.pop();},
    x=>{x.review.simulation!.balances.pop();},x=>{x.review.simulation!.balances[1]!.amount="11";},
    x=>{x.review.simulation!.balances[0]!.coinType="WAL";},x=>{x.review.simulation!.verified=false;},
    x=>{x.review.approval!.by="anyone";},x=>{x.review.approval!.extra=false;},
    x=>{x.review.timeline[1]!.phase="CONFIRMED";},x=>{x.review.timeline[1]!.at=0;},x=>{x.review.hold="settled";},
    x=>{x.review.timeline.pop();},x=>{x.review.phase="SIGNED";},x=>{x.review.signedAt=x.review.updatedAt;},
    x=>{Object.assign(x.review,{encoded:"private"});},x=>{Object.assign(x.review,{signature:marker});},
  ];
  for(const [k,change] of changes.entries()){
    const data=JSON.parse(text);change(data);
    assert.throws(()=>checkReviewText(JSON.stringify(data,null,2)),Error,"mutation "+k);
  }
  for(const invalid of ["", "{}", text+" ", text.replace("{",'{ "head":"duplicate",'), " ".repeat(MAX_REVIEW_FILE+1)])
    assert.throws(()=>checkReviewText(invalid));
});

for(const mode of ["success","failure","objectChange","feeChange","owner"] as const){
  test("portable audit distinguishes retained effects and unresolved evidence for "+mode,async t=>{
    const {wallet,f,reconcile,send,path,stat}=await fixture(t,{file:true});
    const c=await wallet();
    f.seedReceipt(undefined,{mode});
    const after=await reconcile(c);
    const text=reviewText(after,await send({action:"select",id:c.id}));
    const result=checkReviewText(text);
    assert.equal(result.simulation,"compared");
    assert.equal(result.finality,mode==="owner"?"unverified":"compared");
    assert.equal(replayReview(text,path).decisions,4);
    assert.equal(stat.attempts,0);
    if(mode==="success"){
      const altered=JSON.parse(text) as ReviewFile;
      const m=altered.review.finality!.membership!;
      m.position=m.count;
      assert.throws(()=>checkReviewText(JSON.stringify(altered,null,2)),/checkpoint/);
    }
  });
}

test("simulated ownership failures, decline and expiration exports never become authority",async t=>{
  const {f,inspect,send,path,wallet,row,reconcile}=await fixture(t,{file:true});
  f.state.simulation="owner";
  const failed=await inspect("OWNER-STOP");
  const stopped=reviewText(failed,await send({action:"select",id:failed.id}));
  assert.equal(checkReviewText(stopped).simulation,"unverified");
  assert.equal(replayReview(stopped,path).decisions,2);
  f.state.simulation="success";
  const handoff=await wallet();
  const decline=await row({action:"reject",...proof(handoff)});
  f.state.epoch++;
  const end=await reconcile(decline);
  assert.equal(end.phase,"CANCELLED");
  const text=reviewText(end,await send({action:"select",id:decline.id}));
  assert.equal(checkReviewText(text).authorizesExecution,false);
  assert.equal(replayReview(text,path).decisions,4);
});
test("a mismatched projection or incomplete history stops audit even for a valid old export",async t=>{
  const {path,inspect,send}=await fixture(t,{file:true});
  const payment=await inspect();
  const text=reviewText(payment,await send({action:"select",id:payment.id}));
  await send({action:"cancel",...current(payment)});
  assert(replayReview(text,path).events>0);
  const db=new DatabaseSync(path);
  try{
    db.exec("UPDATE review_current SET data=json_set(data,'$.reason','changed')");
    assert.throws(()=>replayReview(text,path),/Journal replay/);
    db.exec("UPDATE review_current SET data=(SELECT data FROM review_events WHERE seq=review_current.seq)");
    db.exec("UPDATE review_events SET at=at-1 WHERE seq=1");
    assert.throws(()=>replayReview(text,path),/Journal replay/);
  }finally{db.close();}
});
