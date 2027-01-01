import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createPtbFixture, type PtbFixtureOptions } from "../../../tools/ptb-fixture.mjs";
import type { CaseCommand, ReviewCase } from "../../../packages/policy/src/lifecycle.ts";
import type { Actor, Mandate } from "../../../packages/policy/src/mandate.ts";
import { LAB_ADDRESSES, TESTNET_GENESIS, type Rulebook } from "../../../packages/policy/src/rulebook.ts";
import { createNetwork, type Network } from "../src/testnet.ts";
import { localOperator, openVerification } from "../src/verification.ts";

export const now=Date.UTC(2026,11,26,12,32,0);
export const payee="0x"+"34".repeat(32);
export const other="0x"+"56".repeat(32);
export const maker:Actor={id:"maker",name:"Maker",role:"maker"};
export const treasury:Actor={id:"treasury",name:"Treasury",role:"treasury"};
export const risk:Actor={id:"risk",name:"Risk",role:"risk"};
export const auditor:Actor={id:"auditor",name:"Auditor",role:"auditor"};
export const mandate:Mandate={version:"TEST-3",perRequest:"1500000000",limit:"2000000000",dualAt:"500000000",ttlMs:3600_000,
  recipients:[{name:"Alice",address:payee}]};
// Deliberately invalid Base64-shaped test marker, never a generated signature.
export const marker="TestOnlyInvalid".repeat(8);
export function privateFile(t:TestContext){
  const base=fileURLToPath(new URL("../../../build/test-journals/",import.meta.url));
  mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,"verify-"));
  const path=join(dir,"test.sqlite");
  t.after(()=>{
    for(const suffix of ["","-journal","-shm","-wal"])rmSync(path+suffix,{force:true});
    rmdirSync(dir);
  });
  return path;
}
export function command(sender:string,reference:string,amount="0.25",to="Alice",policy=2):Extract<CaseCommand,{action:"create"}>{
  return {action:"create",key:randomUUID(),sender,reference,policy,instruction:"Send "+amount+" SUI to "+to+" on Testnet"};
}
export function current(c:ReviewCase){return {id:c.id,version:c.version};}
export function proof(c:ReviewCase){assert(c.inspection?.digest);return {...current(c),digest:c.inspection.digest};}
export async function fixture(t:TestContext,opts:{file?:boolean;policy?:Partial<Rulebook>;sui?:PtbFixtureOptions;team?:Mandate}={}){
  const opened:ReturnType<typeof openVerification>[]=[];
  t.after(()=>{for(const s of opened)s.close();});
  const path=opts.file||opts.team?privateFile(t):":memory:";
  const timer={now};
  const clock=()=>timer.now;
  const f=createPtbFixture({now:clock,chainIdentifier:TESTNET_GENESIS,...opts.sui});
  const n=createNetwork(f.client,clock);
  const stat={attempts:0,verified:0,allowTestMarker:false};
  const network:Network={...n,
    signature:async(bytes,signature,account)=>{
      stat.verified++;
      if(stat.allowTestMarker)return signature===marker&&account===f.sender;
      return n.signature(bytes,signature,account);
    },
    deliver:async()=>{stat.attempts++;throw new Error("Delivery unavailable in tests");},
  };
  const actor=opts.team?maker:localOperator;
  const service=openVerification({path,network,chain:"testnet",clock,team:opts.team});
  opened.push(service);
  function another(){
    assert.notEqual(path,":memory:");
    const s=openVerification({path,network,clock,team:opts.team});
    opened.push(s);return s;
  }
  const send=(cmd?:CaseCommand,who=actor)=>service.handle(who,cmd);
  const initial=await send();
  let policy=initial.policy;
  if(!opts.team){
    const next={...policy,version:2,networks:["testnet"],recipients:[
      {name:"Bob",address:LAB_ADDRESSES[0]!,from:now,until:policy.expiresAt},
      {name:"Alice",address:payee,from:now,until:policy.expiresAt},
    ],...opts.policy};
    policy=(await send({action:"rules",policy:next,version:1})).policy;
  }
  const row=async(cmd:CaseCommand)=>(await send(cmd)).selected!;
  const draft=(ref="PAY-01",amount="0.25",to="Alice")=>row(command(f.sender,ref,amount,to,policy.version));
  const check=(c:ReviewCase)=>row({action:"check",...current(c)});
  const inspect=async(ref="PAY-01",amount="0.25",to="Alice")=>check(await draft(ref,amount,to));
  const approve=(c:ReviewCase,extra=false)=>row({action:"approve",...proof(c),reviewed:true,extra});
  const handoff=(c:ReviewCase)=>send({action:"wallet",...proof(c)});
  const wallet=async()=> {
    const c=await inspect();
    assert.equal(c.phase,"AWAITING_APPROVAL",c.reason);
    const release=await handoff(await approve(c));
    assert(release.encoded,release.selected?.reason);assert.equal(release.selected!.hold,"pending");return release.selected!;
  };
  const fakeProof=(c:ReviewCase)=>({...proof(c),confirm:true as const,signature:marker});
  const modeledSigned=async()=>{
    const c=await wallet();stat.allowTestMarker=true;
    return row({action:"signed",...fakeProof(c)});
  };
  const reconcile=(c:ReviewCase)=>row({action:"reconcile",...current(c)});
  const select=(c:ReviewCase)=>row({action:"select",id:c.id});
  return {f,stat,send,another,path,network,policy,timer,row,actor,draft,check,inspect,approve,handoff,wallet,fakeProof,modeledSigned,reconcile,select};
}
