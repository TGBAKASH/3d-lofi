import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { ApiError } from "../src/http.ts";
import { readCommand } from "../src/verification.ts";
import { DAY_MS } from "../../../packages/policy/src/rulebook.ts";
import { inspectPtb } from "../../../packages/policy/src/ptb.ts";
import { auditor, command, current, fixture, maker, marker, now, other, payee, proof } from "./verificationSetup.ts";

test("strict wire contract refuses authority fields, arbitrary state changes and substitutes",()=>{
  const create=command(other,"TEST-1");
  assert.equal(readCommand(create),create);
  const base={id:randomUUID(),version:1,digest:"1".repeat(43)};
  const approve={action:"approve",...base,extra:false,reviewed:true};
  assert.equal(readCommand(approve),approve);
  for(const body of [
    {},{...create,policy:"2"},{...create,actor:"treasury"},{...create,agent:"ARCHIVIST"},{...create,bytes:"payload"},
    {...create,key:"same"},{...create,reference:7},{...create,sender:{}},{...create,modelOutput:{approved:true}},
    {...approve,reviewed:false},{...approve,version:-1},{...approve,id:"1"},{...approve,extra:1},{...approve,override:true},
    {...approve,digest:"O".repeat(43)},{...base,action:"confirmed"},{...base,action:"wallet",signature:marker},
    {...base,action:"submit",signature:" ",confirm:true},{...base,action:"submit",signature:marker,confirm:false},
    {action:"check",version:"1",id:base.id},{action:"rules",version:1,policy:{}},{action:"select",id:base.id,execute:true}
  ])assert.throws(()=>readCommand(body),ApiError);
});

test("a draft retry is idempotent and a reused key cannot change payee, amount or operator",async t=>{
  const {send,f,policy}=await fixture(t);
  const create=command(f.sender,"PAY-01");
  const a=await send(create),b=await send(create);
  assert.equal(a.selected?.id,b.selected?.id);assert.equal(b.cases.length,1);assert.equal(b.digestHead,a.digestHead);
  assert.equal(a.selected?.phase,"DRAFT");assert.equal(a.selected?.intent.recipient,payee);assert.deepEqual(a.selectedPolicy,policy);
  assert.equal(a.budget.reserved,"0");assert.equal(a.authorizesExecution,false);
  for(const patch of [{reference:"PAY-02"},{sender:other},{instruction:"Send 1 SUI to Bob"},{policy:1}])
    await assert.rejects(send({...create,...patch}),/another payment/);
  await assert.rejects(send(create,maker),/another payment/);
  await assert.rejects(send(create,auditor),/original operator/);
  await assert.rejects(send({...create,key:randomUUID(),policy:1}),/changed/);
  await assert.rejects(send({...create,key:randomUUID(),instruction:"send to Alice"}),/Specify/);
  assert.equal((await send()).cases.length,1);
});

test("only a complete matching simulation can enter human review, high cumulative exposure adds a second acknowledgment",async t=>{
  const {inspect,approve,send,stat,f}=await fixture(t);
  const c=await inspect("PAY-01","0.5");
  assert.equal(c.phase,"AWAITING_APPROVAL",c.reason);
  assert.deepEqual(c.timeline.map(e=>e.phase),["DRAFT","ANALYSING","POLICY_CHECK","SIMULATING","AWAITING_APPROVAL"]);
  assert.equal(c.hold,"held");assert.equal(c.simulation?.fee,"2000000");assert(c.council?.complete);
  assert.equal(c.ruling?.decision,"REQUIRE_HUMAN_APPROVAL");assert(c.ruling.extraApproval);
  assert.equal(c.simulation?.digest,c.inspection?.digest);assert.deepEqual(c.ruling.failed,[]);
  assert.equal(c.council!.findings.length,5);assert.equal(c.council!.exposure!.estimatedDebit,"502000000");
  assert(!("encoded" in c));assert.equal(stat.attempts,0);assert.equal(stat.verified,0);
  await assert.rejects(approve(c),/acknowledgment/);
  await assert.rejects(send({action:"approve",...proof(c),extra:true,reviewed:true,digest:"1".repeat(43)}),/original operator/);
  const done=await approve(c,true);
  assert.equal(done.phase,"APPROVED");assert.equal(done.hold,"held");assert(done.approval!.extra);
  assert.equal(stat.attempts,0);assert.equal(stat.verified,0);
  assert.equal(f.calls.filter(s=>s==="SimulateTransaction").length,1);
  await assert.rejects(approve(c,true),/changed/);
  assert.equal((await send()).budget.reserved,"500000000");
});

test("authorization checks reject skipped stages, different operators, stale versions and fake signatures",async t=>{
  const {draft,send,check,approve,handoff,stat,fakeProof,select}=await fixture(t);
  const d=await draft();
  await assert.rejects(send({action:"wallet",...current(d),digest:"1".repeat(43)}),/changed/);
  await assert.rejects(send({action:"check",...current(d)},auditor),/original operator/);
  await assert.rejects(send({action:"check",...current(d)},maker),/original operator/);
  const c=await check(d);assert.equal(c.phase,"AWAITING_APPROVAL",c.reason);
  await assert.rejects(check(d),/changed/);await assert.rejects(handoff(c),/changed/);
  await assert.rejects(send({action:"submit",...fakeProof(c)}),/changed/);
  const ok=await approve(c);
  await assert.rejects(send({action:"signed",...fakeProof(ok)}),/changed/);
  await assert.rejects(send({action:"wallet",...proof(ok),digest:"1".repeat(43)}),/changed/);
  const release=await handoff(ok);
  assert(release.encoded);
  const raw=Buffer.from(release.encoded,"base64");
  const pending=release.selected!;
  assert.equal(pending.hold,"pending");assert.equal(pending.phase,"APPROVED");
  assert.equal(release.budget.pending,c.intent.amount);assert.equal(release.budget.reserved,"0");
  assert.equal(TransactionDataBuilder.getDigestFromBytes(raw),c.approval?.digest??ok.approval!.digest);
  assert(inspectPtb(raw,{...c.intent,epoch:c.observation!.epoch}).ok);
  await assert.rejects(handoff(ok),/changed/);await assert.rejects(handoff(pending),/changed/);
  await assert.rejects(send({action:"cancel",...current(pending)}),/changed/);
  await assert.rejects(send({action:"signed",...fakeProof(pending)}),/cannot be verified/);
  const same=await select(pending);
  assert.deepEqual(same,pending);assert.equal(stat.attempts,0);assert.equal(stat.verified,1);
});

test("sample addresses cannot be approved even after successful simulation",async t=>{
  const {inspect,approve,send,stat}=await fixture(t);
  const c=await inspect("TEST-1","0.1","Bob");
  assert.equal(c.phase,"AWAITING_APPROVAL",c.reason);
  await assert.rejects(approve(c),/original operator/);
  const stop=(await send({action:"cancel",...current(c)})).selected!;
  assert.equal(stop.phase,"CANCELLED");assert.equal(stop.hold,"released");
  assert.equal(stat.attempts,0);
});

test("policy preflight blocks denied and unknown recipients, excess, unsupported asset and network without a provider read",async t=>{
  const {send,inspect,check,f}=await fixture(t,{policy:{denied:[payee]}});
  for(const c of [await inspect("DENIED"),await inspect("MISSING","0.25",other),await inspect("HIGH","1.001","Bob")]){
    assert.equal(c.phase,"FAILED");assert.equal(c.hold,"released");assert.equal(c.ruling!.decision,"DENY");
    assert(c.council!.unresolved.includes("SENTINEL"));assert(!c.approval);assert(!c.inspection);
  }
  for(const instruction of ["Pay 0.25 USDC to Bob","Send 0.2 SUI to Bob on mainnet"]){
    const c=await check((await send({...command(f.sender,randomUUID().toUpperCase()),instruction})).selected!);
    assert.equal(c.phase,"FAILED");assert.equal(c.ruling?.decision,"DENY");
  }
  assert.equal(f.calls.length,0);assert.equal((await send()).budget.available,"2000000000");
});

test("substituted bytes from construction are independently decoded against the original instruction",async t=>{
  const {network,inspect,send,f}=await fixture(t);
  const actual=network.build;
  network.build=async(i,...rest)=>{
    const changed=await actual({...i,recipient:other},...rest);
    return {...changed,inspection:{...changed.inspection,recipient:payee,ok:true}};
  };
  const c=await inspect();
  assert.equal(c.phase,"FAILED");assert.equal(c.inspection?.recipient,other);assert(!c.inspection!.ok);
  assert(c.ruling!.failed.includes("BYTES"));assert(c.council!.unresolved.includes("GLACIER"));
  assert(c.council!.unresolved.includes("ARCHIVIST"));assert(c.council!.disagreements.length>0);
  assert(!f.calls.includes("SimulateTransaction"));assert.equal((await send()).budget.reserved,"0");
});

for(const mode of ["failure","owner","unexpected","epoch","noEffectsBcs","badEffectsBcs","missingObjects","missingType",
  "substitute","missingGas","wrongEffects","event","asset","mismatch","wrongDigest","wrongSender","missingBytes","missingBalances"] as const){
  test("a simulation with "+mode+" releases principal and prevents approval",async t=>{
    const {f,inspect,send,stat}=await fixture(t);f.state.simulation=mode;
    const c=await inspect();
    assert.equal(c.phase,"FAILED",c.reason);assert(c.simulation?.issues.length,mode);
    assert(!c.simulation.ok);assert(!c.approval);assert.equal(c.hold,"released");
    assert(!c.council?.complete);assert.equal((await send()).budget.reserved,"0");
    assert.equal(stat.attempts,0);
  });
}
test("wrong genesis, stale or future data, outages, and insufficient owned coins stop before a hold",async t=>{
  for(const patch of [{offline:true},{chain:"mainnet"},{chainIdentifier:"wrong"},{timestampMs:now-90_001},{timestampMs:now+15_001},{balance:259_999_999n}]){
    const {f,inspect,send}=await fixture(t);
    Object.assign(f.state,patch);
    const c=await inspect();
    assert.equal(c.phase,"FAILED");assert.equal(c.hold,"released");assert(!c.approval);
    assert.equal(c.ruling!.decision,"INSUFFICIENT_DATA");assert.equal((await send()).budget.reserved,"0");
  }
});
test("provider errors are sanitized before storage and responses",async t=>{
  const {network,inspect,send}=await fixture(t);
  network.build=async()=>{throw new Error("arbitrary provider metadata must not be reflected");};
  const c=await inspect();
  assert.equal(c.phase,"FAILED");assert(!JSON.stringify(c).includes("arbitrary provider"));
  assert.equal((await send()).health.chain,"unavailable");
});

test("an approval is invalidated on exactly the observation deadline, even if the command was stale",async t=>{
  const {inspect,timer,approve,select,send}=await fixture(t);
  const c=await inspect();timer.now=c.expiresAt;
  await assert.rejects(approve(c),/changed/);
  const timed=await select(c);
  assert.equal(timed.phase,"EXPIRED");assert.equal(timed.hold,"released");
  const after=await send();assert.equal(after.budget.available,"2000000000");
  timer.now--;
  await assert.rejects(send(),/clock/);
});

test("a published revision expires open holds and preserves the historical version even after 50 newer edits",async t=>{
  const {inspect,send,policy,approve}=await fixture(t);
  const first=await inspect();assert.equal(first.hold,"held");
  const stop={action:"rules" as const,version:policy.version,policy:{...policy,paused:true,version:3}};
  await assert.rejects(send(stop,maker),/requires/);
  const paused=await send(stop);assert.equal(paused.policy.paused,true);assert.equal(paused.budget.reserved,"0");
  await assert.rejects(send(stop),/changed/);await assert.rejects(approve(first),/changed/);
  for(let v=3;v<55;v++)await send({action:"rules",version:v,policy:{...policy,version:v+1}});
  const historic=await send({action:"select",id:first.id});
  assert.equal(historic.history.length,50);assert.equal(historic.selected?.phase,"EXPIRED");
  assert.deepEqual(historic.selectedPolicy,policy);
});

test("wallet revalidation catches coin version, gas price, epoch and simulation changes before releasing bytes",async t=>{
  for(const mode of ["coin","epoch","fee","gas","offline"] as const){
    const {f,inspect,approve,handoff,stat}=await fixture(t);
    const c=await approve(await inspect());
    if(mode==="coin")f.state.version++;
    if(mode==="epoch")f.state.epoch++;
    if(mode==="fee")f.state.simulation="feeChange";
    if(mode==="gas")f.state.gasPrice++;
    if(mode==="offline")f.state.offline=true;
    const result=await handoff(c);
    assert(!result.encoded);assert.equal(result.selected?.phase,"FAILED",mode);
    assert.equal(result.budget.pending,"0");assert.equal(result.budget.reserved,"0");
    assert.equal(stat.attempts,0);
  }
});

test("a reported wallet decline prevents subsequent signing and cannot free an executable hold",async t=>{
  const {wallet,row,f,stat,fakeProof,send,reconcile}=await fixture(t);
  const x=await wallet();
  const declined=await row({action:"reject",...proof(x)});
  assert(declined.declinedAt);assert.equal(declined.hold,"pending");
  await assert.rejects(send({action:"signed",...fakeProof(declined)}),/changed/);
  await assert.rejects(send({action:"reject",...proof(declined)}),/changed/);
  const earlier=await reconcile(declined);assert.equal(earlier.hold,"pending");
  f.state.epoch++;
  const stop=await reconcile(earlier);
  assert.equal(stop.phase,"CANCELLED",stop.reason);assert.equal(stop.hold,"released");assert.equal(stat.attempts,0);
});

test("a missing reply never implies cancellation, including when the epoch ends and a gas coin changed",async t=>{
  const {wallet,reconcile,timer,f,send}=await fixture(t);
  const p=await wallet();
  timer.now+=2*DAY_MS;f.state.epoch+=2n;f.state.version++;
  const c=await reconcile(p);
  assert.equal(c.hold,"pending");
  const summary=await send();
  assert.equal(summary.budget.pending,p.intent.amount);
  assert.equal(summary.budget.frequency.available,"4");
  f.state.offline=true;
  const next=await reconcile(c);
  assert.equal(next.hold,"pending");
  assert.equal((await send()).health.chain,"unavailable");
});

test("after approval a pause blocks signing while an unresolved handoff stays recoverable",async t=>{
  const {wallet,fakeProof,send,policy,select}=await fixture(t);const c=await wallet();
  await send({action:"rules",version:2,policy:{...policy,version:3,paused:true}});
  const next=await select(c);assert.equal(next.hold,"pending");
  await assert.rejects(send({action:"signed",...fakeProof(next)}),/changed/);
  assert.equal((await send()).budget.pending,next.intent.amount);
});

test("a checkpoint after a lost wallet reply proves the intermediate stages without browser assertions",async t=>{
  const {wallet,f,reconcile,timer,send,stat}=await fixture(t);const c=await wallet();
  f.seedReceipt(undefined,{timestampMs:now+1000});timer.now+=DAY_MS+3000;
  const done=await reconcile(c);
  assert.equal(done.phase,"CONFIRMED",done.reason);
  assert.equal(done.settledAt,now+1000);assert.equal(done.finality!.matchesSimulation,true);
  assert.deepEqual(done.timeline.slice(-3).map(e=>e.phase),["SIGNED","SUBMITTED","CONFIRMED"]);
  assert.equal((await send()).budget.rolling.settled,"0","settled at checkpoint, not late lookup");
  assert.equal(stat.attempts,0);
});

test("a checkpoint ahead of local time cannot settle held capacity prematurely",async t=>{
  const {wallet,f,reconcile,timer}=await fixture(t);
  const c=await wallet();f.seedReceipt(undefined,{timestampMs:now+12_000});
  const wait=await reconcile(c);assert.equal(wait.hold,"pending");assert.equal(wait.phase,"APPROVED");
  timer.now=now+12_000;assert.equal((await reconcile(wait)).phase,"CONFIRMED");
});

for(const membership of ["valid","legacy","absent","effects","duplicate","trailing","header","raw","summary","binding",
  "sequence","epoch","time","version","missing"] as const){
  test("checkpoint contents "+membership+" require matching transaction and effects before any release",async t=>{
    const {wallet,f,reconcile,send}=await fixture(t);const c=await wallet();
    f.seedReceipt();f.state.membership=membership;
    // Even after the epoch ends a missing checkpoint cannot override a known transaction.
    f.state.epoch+=1n;
    const next=await reconcile(c);
    assert.equal(f.calls.at(-1),"GetCheckpoint");
    if(membership==="legacy"||membership==="valid"){
      assert.equal(next.phase,"CONFIRMED",next.reason);
      const proof=next.finality!.membership!;
      assert.equal(proof.position,1);assert.equal(proof.count,2);
      assert.equal(proof.version,membership==="legacy"?1:2);
      for(const digest of [proof.checkpointDigest,proof.contentsDigest,proof.effectsDigest])assert.match(digest,/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    }else{
      assert.equal(next.hold,"pending");assert.equal(next.phase,"APPROVED");
      assert.equal((await send()).budget.pending,c.intent.amount);
      f.state.membership="valid";
      assert.equal((await reconcile(next)).phase,"CONFIRMED");
    }
  });
}

test("synthetic post-wallet branch reserves one dispatch before delivery and verifies independent finality",async t=>{
  const {modeledSigned,network,send,stat,fakeProof,f,path}=await fixture(t,{file:true});
  const c=await modeledSigned();
  assert.equal(c.phase,"SIGNED");assert.equal(stat.attempts,0);assert.equal(stat.verified,1);
  assert(!JSON.stringify(c).includes(marker));assert(!readFileSync(path).includes(marker));
  const sendOnce={action:"submit" as const,...fakeProof(c)};
  network.deliver=async(bytes)=>{
    stat.attempts++;const during=await send({action:"select",id:c.id});
    assert.equal(during.selected?.phase,"SUBMITTED");
    assert.equal(during.selected?.hold,"pending");
    return f.seedReceipt(bytes);
  };
  const both=await Promise.allSettled([send(sendOnce),send(sendOnce)]);
  assert.equal(both.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(stat.attempts,1);
  const result=await send({action:"select",id:c.id});
  assert.equal(result.selected?.phase,"CONFIRMED",result.selected?.reason);
  assert.deepEqual(result.selected?.timeline.map(e=>e.phase),["DRAFT","ANALYSING","POLICY_CHECK","SIMULATING","AWAITING_APPROVAL",
    "APPROVED","APPROVED","SIGNED","SUBMITTED","SUBMITTED","CONFIRMED"]);
  assert.equal(result.budget.daily.settled,c.intent.amount);assert.equal(result.budget.pending,"0");
  assert(!JSON.stringify(result).includes(marker));assert(!readFileSync(path).includes(marker));
  assert(!f.calls.includes("ExecuteTransaction"));
  await assert.rejects(send(sendOnce),/changed/);
});

test("an inconclusive synthetic dispatch remains pending with no automatic retry",async t=>{
  const {modeledSigned,send,stat,fakeProof,reconcile,f}=await fixture(t);
  const signed=await modeledSigned();
  const pending=(await send({action:"submit",...fakeProof(signed)})).selected!;
  assert.equal(pending.phase,"SUBMITTED",pending.reason);
  assert.equal(pending.hold,"pending");assert.equal(stat.attempts,1);
  await assert.rejects(send({action:"submit",...fakeProof(pending)}),/changed/);
  f.seedReceipt();
  const done=await reconcile(pending);
  assert.equal(done.phase,"CONFIRMED");assert.equal(stat.attempts,1);
});

for(const mode of ["feeChange","objectChange","failure","owner","mismatch","unexpected","missingObjects","wrongEffects","wrongDigest"] as const){
  test("finality handles "+mode+" without freeing an uncertain payment",async t=>{
    const {wallet,f,reconcile,send,stat}=await fixture(t);const c=await wallet();
    f.seedReceipt(undefined,{mode});
    const next=await reconcile(c);
    if(mode==="failure"){
      assert.equal(next.phase,"FAILED");assert.equal(next.hold,"failed");assert.equal(next.finality!.fee,"2000000");
      assert.equal((await send()).budget.available,"2000000000");
    }else if(mode==="feeChange"||mode==="objectChange"){
      assert.equal(next.phase,"CONFIRMED",next.reason);assert.equal(next.hold,"settled");
      assert(!next.finality!.matchesSimulation);assert(!next.finality!.ok);assert(next.finality!.verified);
      assert.match(next.reason,/differ/);assert.equal((await send()).budget.daily.settled,c.intent.amount);
    }else{
      assert.equal(next.hold,"pending");assert(!next.finality?.verified);assert.equal(next.phase,"APPROVED");
      assert.equal((await send()).budget.pending,c.intent.amount);
    }
    assert.equal(stat.attempts,0);
  });
}

test("policy or simulated fee change after a synthetic signature cannot trigger dispatch",async t=>{
  for(const change of ["pause","dry run"]){
    const {modeledSigned,send,stat,fakeProof,policy,f}=await fixture(t);const c=await modeledSigned();
    if(change==="pause"){
      await send({action:"rules",version:2,policy:{...policy,paused:true,version:3}});
      await assert.rejects(send({action:"submit",...fakeProof(c)}),/changed/);
    }else{
      f.state.simulation="feeChange";
      const result=await send({action:"submit",...fakeProof(c)});
      assert.equal(result.selected?.phase,"SIGNED");
      assert.match(result.selected!.reason,/dry run changed/);
    }
    assert.equal(stat.attempts,0);assert.equal((await send()).budget.pending,c.intent.amount);
  }
});

test("an explicit failure of a journal write never produces a reservation or approval response",async t=>{
  const {path,draft,check,send}=await fixture(t,{file:true});
  const c=await draft();
  const db=new DatabaseSync(path);
  try{
    db.exec("CREATE TRIGGER deny_write BEFORE INSERT ON review_events BEGIN SELECT RAISE(ABORT,'stop'); END");
    await assert.rejects(check(c),/storage/);
    db.exec("DROP TRIGGER deny_write");
  }finally{db.close();}
  assert.equal((await send()).budget.reserved,"0");assert.equal((await send()).cases[0]!.phase,"DRAFT");
});
