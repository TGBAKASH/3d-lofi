import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { openJournal } from "../src/reviewJournal.ts";
import { openControlBook } from "../src/controlBook.ts";
import { openVerification } from "../src/verification.ts";
import type { Mandate, Payment } from "../../../packages/policy/src/mandate.ts";
import { auditor, current, fixture, maker, mandate, now, other, payee, proof, risk, treasury } from "./verificationSetup.ts";

test("independent API processes cannot both reserve overlapping spending capacity", {timeout:35_000},async t=>{
  const {path,draft,send}=await fixture(t,{file:true,policy:{daily:"1000000000",rolling:"1000000000"}});
  const cases=await Promise.all([draft("WORK-1","0.650000001"),draft("WORK-2","0.65")]);
  const children=cases.map(c=>fork(new URL("./verificationWorker.ts",import.meta.url),[path,c.id,String(c.version),String(now)],{
    windowsHide:true,execArgv:["--no-warnings"],stdio:["ignore","ignore","inherit","ipc"],
  }));
  try{
    const closed=children.map(child=>once(child,"exit"));
    await Promise.all(children.map(async child=>assert.equal((await once(child,"message"))[0],"ready")));
    const results=children.map(child=>once(child,"message"));
    children.forEach(child=>child.send("start"));
    const messages=(await Promise.all(results)).map(([msg])=>msg);
    const exits=await Promise.all(closed);
    assert(exits.every(([code])=>code===0));
    const one=messages.filter(r=>r.phase==="AWAITING_APPROVAL"),two=messages.filter(r=>r.phase==="FAILED");
    assert.equal(one.length,1);assert.equal(two.length,1);
    assert(two[0].failed.includes("DAILY")&&two[0].failed.includes("ROLLING"),JSON.stringify(messages));
    const snapshot=await send();
    assert.equal(snapshot.cases.filter(c=>c.hold==="held").length,1);
    assert(["650000000","650000001"].includes(snapshot.budget.reserved));
    assert.equal(BigInt(snapshot.budget.available)+BigInt(snapshot.budget.reserved),1_000_000_000n);
  }finally{for(const child of children)if(child.exitCode===null&&!child.killed)child.kill();}
});

test("two non-overlapping coin reservations succeed, a third fails safely, and releases restore exact capacity",async t=>{
  const {inspect,send,another,check,draft}=await fixture(t,{file:true,sui:{coinBalances:[900000000n,900000000n]}});
  const a=await inspect("INV-1","0.32"),b=await inspect("INV-2","0.31");
  assert.equal(a.hold,"held",a.reason);assert.equal(b.hold,"held",b.reason);
  assert.notEqual(a.inspection!.gasPayments[0]!.objectId,b.inspection!.gasPayments[0]!.objectId);
  const c=await check(await draft("INV-3","0.18"));
  assert.equal(c.hold,"released");assert.match(c.reason,/Reserved coins/);
  const second=another();
  const snap=await second.handle({id:"local",role:"maker",name:"Local operator"});
  assert.equal(snap.budget.reserved,"630000000");
  assert.equal((await send({action:"cancel",...current(a)})).budget.reserved,"310000000");
  assert.equal((await send({action:"cancel",...current(b)})).budget.reserved,"0");
});

test("a held coin, duplicate reference, or duplicate recipient and amount cannot be double-booked",async t=>{
  const {inspect,f,send}=await fixture(t,{sui:{coinBalances:[900000000n,900000000n]}});
  const first=await inspect("ONE");
  const calls=f.calls.length;
  const same=await inspect("ONE","0.11");
  assert(same.ruling!.failed.includes("REFERENCE"));
  const renamed=await inspect("TWO");
  assert(renamed.ruling!.failed.includes("DUPLICATE"));
  assert.equal(f.calls.length,calls);
  assert.equal((await send()).budget.reserved,first.intent.amount);
});

test("a slow provider cannot resurrect a cancelled or policy-invalidated reservation",async t=>{
  for(const action of ["cancel","change","expire"] as const){
    const {network,draft,check,another,actor,select,policy,timer,send}=await fixture(t,{file:true});
    const second=another();
    const c=await draft();
    const real=network.simulate;
    function barrier(){
      let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});
      return {resolve,promise};
    }
    const reached=barrier(),release=barrier();
    network.simulate=async(...args)=>{reached.resolve();await release.promise;return real(...args);};
    const operation=check(c);
    await reached.promise;
    const during=await second.handle(actor,{action:"select",id:c.id});
    assert.equal(during.selected?.phase,"SIMULATING");assert.equal(during.budget.reserved,c.intent.amount);
    try{
      if(action==="cancel")await second.handle(actor,{action:"cancel",...current(during.selected!)});
      if(action==="change")await second.handle(actor,{action:"rules",version:policy.version,policy:{...policy,version:3}});
      if(action==="expire")timer.now=during.selected!.expiresAt;
    }finally{release.resolve();}
    const end=await operation;
    assert.equal(end.phase,action==="cancel"?"CANCELLED":"EXPIRED");
    assert.equal((await select(c)).hold,"released");assert.equal((await send()).budget.reserved,"0");
  }
});

test("a pause racing the wallet preflight wins before delivery of any bytes",async t=>{
  const {network,approve,inspect,policy,send,handoff,stat}=await fixture(t);
  const c=await approve(await inspect());const check=network.recheck;
  network.recheck=async(...args)=>{
    const returned=await check(...args);
    await send({action:"rules",version:policy.version,policy:{...policy,version:3,paused:true}});
    return returned;
  };
  await assert.rejects(handoff(c),/changed/);
  assert.equal(stat.attempts,0);assert.equal((await send()).budget.pending,"0");
});

test("a restarted controller retains unresolved reservations but stores no recoverable signature",async t=>{
  const {modeledSigned,another,actor,path,network,stat,f}=await fixture(t,{file:true});
  const signed=await modeledSigned();
  const restarted=another();
  const row=await restarted.handle(actor,{action:"select",id:signed.id});
  assert.equal(row.selected?.hold,"pending");assert.equal(row.selected?.phase,"SIGNED");
  assert(!("encoded" in row));assert(!("signature" in row.selected!));assert.equal(stat.attempts,0);
  f.seedReceipt();
  const done=await restarted.handle(actor,{action:"reconcile",...current(signed)});
  assert.equal(done.selected?.phase,"CONFIRMED",done.selected?.reason);
  assert.throws(()=>openVerification({path,team:mandate,network}),/journal/);
});

for(const [part,change] of [
  ["materialized copy","UPDATE review_current SET data=json_set(data,'$.hold','released')"],
  ["timeline evidence","UPDATE review_events SET data=json_set(data,'$.instruction','other') WHERE kind='case' AND revision=1"],
  ["history gap","DELETE FROM review_events WHERE seq=2"],
  ["policy revision","UPDATE review_events SET data=json_set(data,'$.policy.daily','50000000000') WHERE kind='policy' AND revision=2"],
  ["integrity head","UPDATE review_meta SET head='mismatch'"],
  ["missing case","DELETE FROM review_current"],
  ["scope change","UPDATE review_meta SET scope='team'"],
] as const)test("journal detects "+part+" inconsistency and locks all operations",async t=>{
  const {path,inspect,send,approve,stat}=await fixture(t,{file:true});
  const c=await inspect();assert.equal(c.hold,"held");
  const db=new DatabaseSync(path);try{db.exec(change);}finally{db.close();}
  for(const action of [()=>send(),()=>approve(c),()=>send({action:"cancel",...current(c)})]){
    await assert.rejects(action(),(err:unknown)=>!!err && typeof err==="object" && "status" in err && err.status===503);
  }
  assert.equal(stat.attempts,0);
});

test("SQLite journal rejects a promise returned inside the write lock",async t=>{
  const {path,send}=await fixture(t,{file:true});
  const opened=openJournal(path,()=>now);
  try{
    const snapshot=await send();
    assert.throws(()=>opened.run(async()=>true),/storage/);
    assert.equal((await send()).digestHead,snapshot.digestHead);
  }finally{opened.close();}
});

function teamBook(path:string,policy:Mandate=mandate) {
  const book=openControlBook(path);
  const key=()=>({key:randomUUID(),policy:policy.version});
  const submit=(reference="TEAM-1",amount="600000000")=>book.run(maker,policy,now,{
    ...key(),action:"submit",reference,recipient:payee,amount,purpose:"Approved allocation",
  }).payments[0]!;
  const action=(p:Payment,actor=treasury,action:"approve"|"withdraw"="approve")=>book.run(actor,policy,now,{
    ...key(),id:p.id,version:p.version,action,note:"Independent check",
  }).payments.find(a=>a.id===p.id)!;
  return {book,submit,action};
}

test("team review binds the maker, directory, reference, current mandate, independent reviewers and exact principal",async t=>{
  const {draft,path,check,send,approve}=await fixture(t,{team:mandate});
  const {book,submit,action}=teamBook(path);
  try{
    const start=()=>draft("TEAM-1","0.6");
    await assert.rejects(start(),/active team approval/);
    const pending=submit();assert.deepEqual(pending.required,["risk","treasury"]);
    await assert.rejects(start(),/active team approval/);
    const one=action(pending,risk);
    await assert.rejects(start(),/active team approval/);
    const complete=action(one);
    await assert.rejects(draft("TEAM-1","0.600000001"),/active team approval/);
    await assert.rejects(draft("TEAM-1","0.6",other),/active team approval/);
    const d=await start();
    assert.equal(d.queue?.id,complete.id);assert.deepEqual(d.queue!.reviewers,["risk","treasury"]);
    await assert.rejects(send({action:"check",...current(d)},risk),/original operator/);
    const reviewed=await check(d);
    assert.equal(reviewed.phase,"AWAITING_APPROVAL",reviewed.reason);
    await assert.rejects(approve(reviewed),/acknowledgment/);
    const ok=await approve(reviewed,true);
    assert.equal(ok.phase,"APPROVED");
    action(complete,maker,"withdraw");
    const updated=await send({action:"select",id:ok.id});
    assert.equal(updated.selected?.phase,"EXPIRED");assert.equal(updated.budget.reserved,"0");
    await assert.rejects(send({action:"wallet",...proof(ok)}),/changed/);
  }finally{book.close();}
});

test("team policy publication requires Treasury and cannot authorize an unapproved queue row",async t=>{
  const {policy,draft,send}=await fixture(t,{team:mandate});
  const revise={action:"rules" as const,version:1,policy:{...policy,version:2}};
  for(const actor of [maker,risk,auditor])await assert.rejects(send(revise,actor),/requires/);
  const result=await send(revise,treasury);assert.equal(result.policy.version,2);
  assert.equal(result.authorizesExecution,false);
  await assert.rejects(draft("TEAM-2","0.2"),/changed/);
});

test("team decisions changed during wallet recheck cannot release bytes",async t=>{
  const {path,inspect,approve,handoff,network,send}=await fixture(t,{team:mandate});
  const {book,submit,action}=teamBook(path);
  try{
    const p=action(submit("TEAM-2","240000000"));
    const approved=await approve(await inspect("TEAM-2","0.24"));
    const original=network.recheck;
    network.recheck=async(...args)=>{const tx=await original(...args);action(p,maker,"withdraw");return tx;};
    await assert.rejects(handoff(approved),/changed/);
    assert.equal((await send()).budget.reserved,"0");
  }finally{book.close();}
});

test("a handoff surviving a team withdrawal can be reconciled but never dispatched by the old approval",async t=>{
  const {path,inspect,approve,handoff,send,stat,fakeProof,reconcile,f}=await fixture(t,{team:mandate});
  const {book,submit,action}=teamBook(path);
  try{
    const p=action(submit("TEAM-3","240000000"));
    const c=(await handoff(await approve(await inspect("TEAM-3","0.24")))).selected!;
    action(p,maker,"withdraw");
    await assert.rejects(send({action:"signed",...fakeProof(c)}),/active team approval/);
    assert.equal((await send()).budget.pending,"240000000");assert.equal(stat.attempts,0);
    await assert.rejects(send({action:"reconcile",...current(c)},auditor),/original operator/);
    f.seedReceipt();
    const verified=await reconcile(c);
    assert.equal(verified.phase,"CONFIRMED");
  }finally{book.close();}
});

test("team payment edits conflicting with the separately stored approval events stop review",async t=>{
  const {draft,path}=await fixture(t,{team:mandate});
  const {book,submit,action}=teamBook(path);
  try{
    const p=action(submit("TEAM-4","240000000"));
    const db=new DatabaseSync(path);
    try{db.prepare("UPDATE payments SET data=json_set(data,'$.approvals[0].id','imposter') WHERE id=?").run(p.id);}
    finally{db.close();}
    await assert.rejects(draft("TEAM-4","0.24"),/inconsistent/);
  }finally{book.close();}
});

for(const [label,edit] of [
  ["changed approved principal","UPDATE payments SET data=json_set(data,'$.amount','250000000')"],
  ["changed maker purpose","UPDATE payments SET data=json_set(data,'$.purpose','Different purpose')"],
  ["changed risk basis","UPDATE payments SET data=json_set(data,'$.reviewBasis.recipientHeldBefore','1')"],
  ["changed decision note","UPDATE events SET data=json_set(data,'$.note','Different decision') WHERE seq=2"],
  ["missing maker receipt","DELETE FROM receipts WHERE actor='maker'"],
  ["changed reviewer receipt","UPDATE receipts SET command=json_set(command,'$.note','Different decision') WHERE actor='treasury'"],
  ["swapped retry key","UPDATE receipts SET key='another-command-key' WHERE actor='maker'"],
  ["changed approval proof","UPDATE events SET data=json_set(data,'$.proof','different') WHERE seq=2"],
] as const)test("a "+label+" blocks team verification before simulation",async t=>{
  const {draft,path,f}=await fixture(t,{team:mandate});
  const {book,submit,action}=teamBook(path);
  try{
    action(submit("TEAM-5","240000000"));
    const db=new DatabaseSync(path);
    try{db.exec(edit);}finally{db.close();}
    await assert.rejects(draft("TEAM-5",label==="changed approved principal"?"0.25":"0.24"),/inconsistent/);
    assert.equal(f.calls.length,0);
  }finally{book.close();}
});

test("historical approvals without per-event proofs stay readable but cannot authorize a new review",async t=>{
  const {draft,path}=await fixture(t,{team:mandate});
  const {book,submit,action}=teamBook(path);
  try{
    action(submit("TEAM-6","240000000"));
    const db=new DatabaseSync(path);
    try{db.exec("UPDATE events SET data=json_remove(data,'$.proof')");}finally{db.close();}
    assert.equal(book.run(auditor,mandate,now).payments[0]!.status,"approved");
    await assert.rejects(draft("TEAM-6","0.24"),/predates/);
  }finally{book.close();}
});
