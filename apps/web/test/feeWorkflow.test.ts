import assert from "node:assert/strict";
import test from "node:test";
import { toBase64 } from "@mysten/sui/utils";
import { TESTNET_CETUS_FEES as pins, type FeePlan, type FeeReceipt, type FeeReview } from "@citadel/liquidity/feeCall";
import { holding } from "@citadel/liquidity/money";
import { source, type Position } from "@citadel/liquidity/model";
import { checkFeeReceipt, checkFeeReview, feeJournal, feeWorkflow, settlementDataSynced, type FeePort } from "../src/liquidity/feeWorkflow.ts";
import raw from "../../api/test/fixtures/glacier-fee-payout.json" with {type:"json"};

// All wallet and transport operations below are in-memory counters. A
// sentinel exercises control flow without creating a signature or key.
function setup() {
  const at=raw.at;
  const pos=raw.input[0]!,pool=raw.input[1]!;
  const ref=({objectId,version,digest}:typeof raw.gas|typeof pos)=>({objectId,version,digest});
  const plan:FeePlan={network:"testnet",operation:"cetus-collect-fees",pool:pool.objectId,position:ref(pos),
    owner:raw.owner,price:raw.gasPrice,gas:ref(raw.gas),types:[raw.types[0]!,raw.types[1]!],epoch:raw.epoch,table:raw.table,
    poolStart:pool.owner.Shared!.initialSharedVersion,configStart:raw.input[2]!.owner.Shared!.initialSharedVersion,
    observedAt:at,checkpoint:raw.checkpoint,digest:raw.result.Transaction.effects.transactionDigest};
  const a={type:plan.types[0],symbol:"USDC",decimals:6},b={type:plan.types[1],symbol:"ALKIMI",decimals:6};
  const s=source("Testnet","chain",at,120000,at,raw.checkpoint);
  const p={owner:raw.owner,id:pos.objectId,network:"testnet",kind:"direct",protocol:"cetus",source:s,
    pool:{id:pool.objectId,a,b,network:"testnet",protocol:"cetus",source:s,paused:false,
      deployment:{origin:pins.core,published:pins.corePublished,expected:pins.corePublished,version:pins.version}}} as Position;
  const preview={operation:plan.operation,network:plan.network,owner:p.owner,position:p.id,pool:p.pool.id,
    fees:[holding(a,"71"),holding(b,"0")] as [ReturnType<typeof holding>,ReturnType<typeof holding>],
    gasMist:"2324015",maximumGasMist:"10000000",source:source("simulation","estimated",at,30000,at,raw.checkpoint),expiresAt:at+30000};
  const review:FeeReview={plan,preview};
  const state={now:at+100,calls:[] as string[],saved:"",sendFail:false,valid:true,active:true,otherBytes:false,decline:false,
    next:structuredClone(review),preventSave:false};
  const journal=feeJournal({
    getItem:()=>state.saved||null,
    removeItem:()=>{state.saved="";},
    setItem:(_,v)=>{if(!state.preventSave)state.saved=v;},
  },p);
  const port:FeePort={
    now:()=>state.now,current:()=>{if(!state.active)throw Error("account changed");return p;},
    recheck:async()=>{state.calls.push("preview");return state.next;},
    sign:async bytes=>{
      state.calls.push("prompt");
      if(state.decline)throw {code:4001};
      assert.equal(toBase64(bytes),raw.result.Transaction.bcs);
      return {bytes:state.otherBytes?"changed":toBase64(bytes),signature:"offline-marker"};
    },
    valid:async(_,sig,owner)=>owner===raw.owner&&sig==="offline-marker"&&state.valid,
    reserve:q=>{state.calls.push("reserve");journal.reserve(q);},
    broadcast:async(bytes,sig)=>{
      assert.equal(sig,"offline-marker");assert.equal(toBase64(bytes),raw.result.Transaction.bcs);
      assert.equal(journal.read()?.digest,plan.digest);
      state.calls.push("send");if(state.sendFail)throw Error("timeout");return plan.digest;
    }
  };
  const result:FeeReceipt={operation:plan.operation,network:"testnet",owner:p.owner,position:p.id,pool:p.pool.id,digest:plan.digest,
    outcome:"collected",raw:["73","0"],at:state.now,checkpoint:plan.checkpoint+1,checkpointDigest:raw.gas.digest,
    effectsDigest:raw.input[0]!.digest,gasMist:"2311000"};
  return {port,p,review,state,plan,journal,result,flow:feeWorkflow(review,port)};
}
test("fee review and a separate one-time submit each recheck the same call, then resolve using the actual payout",async()=>{
  const {flow,state,journal,plan,result}=setup();
  await assert.rejects(flow.send(),/approval/);
  const first=flow.approve();await assert.rejects(flow.approve());await first;
  assert.equal(flow.stage,"signed");assert.equal(state.saved,"");
  assert.deepEqual(state.calls,["preview","prompt"]);
  const tx=flow.send();await assert.rejects(flow.send());assert.equal(await tx,plan.digest);
  assert.equal(flow.stage,"pending");await assert.rejects(flow.send());
  assert.deepEqual(state.calls,["preview","prompt","preview","reserve","send"]);
  assert.doesNotMatch(state.saved,/offline-marker|"(?:signature|bytes|raw|fees|balance)":/);
  assert.deepEqual(journal.read(),plan);assert.throws(()=>journal.reserve(plan));
  assert.equal(checkFeeReceipt(result,plan,state.now).outcome,"collected");
  journal.clear(plan,result,state.now);assert.equal(journal.read(),undefined);
});
test("failed or changed simulation blocks prompting, including stale, wrong package and zero fees",async()=>{
  for(const mode of ["gas","amount","epoch","foreign","position","expired","zero","paused","version","network","checkpoint","deadline"]){
    const {flow,state,p}=setup(),next=state.next;
    switch(mode){
      case "gas":next.preview.gasMist="3";break;
      case "amount":next.preview.fees[0]=holding(p.pool.a,"79");break;
      case "epoch":next.plan.epoch="1000";break;
      case "foreign":next.plan.types[0]=p.pool.b.type;break;
      case "position":p.owner=p.id;break;
      case "expired":state.now+=30000;break;
      case "zero":next.preview.fees[0]=holding(p.pool.a,"0");break;
      case "paused":p.pool.paused=true;break;
      case "version":p.pool.deployment!.version++;break;
      case "network":p.network="mainnet";break;
      case "checkpoint":next.plan.checkpoint++;break;
      case "deadline":next.preview.expiresAt=next.preview.source.expiresAt=state.now+60000;break;
    }
    await assert.rejects(flow.approve(),mode);
    assert.equal(flow.stage,"stopped");assert.ok(!state.calls.includes("prompt"));assert.equal(state.saved,"");
  }
});
test("decline, wrong signed bytes, unsupported signature and wallet-session changes stop before submission",async()=>{
  for(const mode of ["decline","invalid","bytes","change","expired","discard","storage","estimate","signature"]){
    const {flow,state}=setup();
    if(mode==="decline"||mode==="invalid"||mode==="bytes"){
      state.decline=mode==="decline";state.valid=mode!=="invalid";state.otherBytes=mode==="bytes";
      await assert.rejects(flow.approve(),mode==="decline"?/declined/:/wallet response/);
    }else{
      await flow.approve();
      if(mode==="expired")state.now+=31000;
      if(mode==="change")state.active=false;
      if(mode==="discard")flow.stop();
      if(mode==="storage")state.preventSave=true;
      if(mode==="estimate")state.next.preview.gasMist="2";
      if(mode==="signature")state.valid=false;
    }
    await assert.rejects(flow.send());
    assert.ok(!state.calls.includes("send"));assert.equal(state.saved,"");
  }
});
test("an interrupted review cannot approve or deliver after the active account changes",async()=>{
  const {flow,state,port}=setup();
  let release!:()=>void;
  const entered=new Promise<void>(resolve=>{
    const initial=port.sign;
    port.sign=async b=>{resolve();await new Promise<void>(done=>{release=done;});return initial(b);};
  });
  const waiting=flow.approve();await entered;flow.stop();release();
  await assert.rejects(waiting);await assert.rejects(flow.send());
  assert.equal(flow.stage,"stopped");assert.equal(state.saved,"");
});
test("a timeout consumes submission and a reload can only read the exact pending plan",async()=>{
  const {flow,port,state,review,journal,plan,result}=setup();
  state.sendFail=true;await flow.approve();await assert.rejects(flow.send(),/timeout/);
  assert.equal(flow.stage,"pending");await assert.rejects(flow.send());
  const duplicate=feeWorkflow(review,port);await duplicate.approve();await assert.rejects(duplicate.send(),/previous/);
  assert.equal(state.calls.filter(c=>c==="send").length,1);
  assert.equal(journal.read()?.digest,plan.digest);
  for(const bad of [{owner:plan.pool},{network:"mainnet"},{digest:plan.gas.digest},{checkpoint:0},
    {at:state.now+16000},{gasMist:"10000001"},{outcome:"failed"},{raw:["1","-1"]},{checkpointDigest:undefined}]){
    assert.throws(()=>journal.clear(plan,{...result,...bad} as FeeReceipt,state.now));assert.ok(state.saved);
  }
  state.saved=JSON.stringify({...plan,pool:plan.owner});assert.throws(()=>journal.read());
  state.saved="{";assert.throws(()=>journal.read());
});
test("fee review reads symbols from the verified position and excludes extra USD values from an API response",async()=>{
  const {review,p,state}=setup();
  review.preview.fees[0].token={...p.pool.a,symbol:"FAKE"};review.preview.fees[0].usd="9000";
  const clean=await checkFeeReview(review,p,state.now);
  assert.equal(clean.preview.fees[0].token.symbol,"USDC");
  assert.equal(clean.preview.fees[0].usd,undefined);
});
test("post-settlement sync checks active position and activity checkpoints without stale cache shadowing",()=>{
  const {plan,result,p}=setup();
  const staleSrc={...p.source,checkpoint:result.checkpoint-1};
  const freshSrc={...p.source,checkpoint:result.checkpoint};
  const freshPos={...p,source:freshSrc,pool:{...p.pool,source:freshSrc}};
  const stalePos={...p,source:staleSrc,pool:{...p.pool,source:staleSrc}};
  // Inactive stale batch omitted -> falls through to fresh direct position.
  assert.equal(settlementDataSynced(plan,result,[],[freshPos],[{source:freshSrc}]),true);
  // Active partial batch without target falls through to fresh direct position.
  assert.equal(settlementDataSynced(plan,result,[{items:[],warnings:[]}],[freshPos],[{source:freshSrc}]),true);
  // Stale activity checkpoint or missing activity checkpoint blocks clearing.
  assert.equal(settlementDataSynced(plan,result,[{items:[freshPos],warnings:[]}],[],[{source:staleSrc}]),false);
  assert.equal(settlementDataSynced(plan,result,[{items:[freshPos],warnings:[]}],[],[{source:undefined}]),false);
  assert.equal(settlementDataSynced(plan,result,[{items:[freshPos],warnings:[]}],[],[undefined]),false);
  // No active activity observer does not block a fresh position.
  assert.equal(settlementDataSynced(plan,result,[{items:[freshPos],warnings:[]}],[],[]),true);
  // Stale active batch blocks clearing even if direct is fresh.
  assert.equal(settlementDataSynced(plan,result,[{items:[stalePos],warnings:[]}],[freshPos],[{source:freshSrc}]),false);
  // Stale pool or wrong pool/owner blocks clearing.
  assert.equal(settlementDataSynced(plan,result,[],[{...freshPos,pool:{...freshPos.pool,source:staleSrc}}],[{source:freshSrc}]),false);
  assert.equal(settlementDataSynced(plan,result,[],[{...freshPos,owner:plan.pool}],[{source:freshSrc}]),false);
});
