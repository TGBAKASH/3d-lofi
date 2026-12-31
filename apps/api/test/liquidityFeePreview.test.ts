import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { GrpcTypes } from "@mysten/sui/grpc";
import { genesis } from "@citadel/liquidity/model";
import { SUI } from "@citadel/liquidity/money";
import { reviewedBytes, type FeePlan } from "@citadel/liquidity/feeCall";
import { fixtureCheckpointBytes } from "../../../tools/ptb-fixture.mjs";
import { Chain } from "../src/liquidity/chain.ts";
import { FEE_INCLUDE, TESTNET_CETUS_FEES as pins, type FeeSimulation, type ObjectRef } from "../src/liquidity/feeEvidence.ts";
import { prepareCetusFees, previewCetusFees } from "../src/liquidity/feePreview.ts";
import { readFeeReceipt } from "../src/liquidity/feeReceipt.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";

const otherOwner="0x"+"1".repeat(64);
type Anchor=Awaited<ReturnType<Chain["grpc"]>>;
type DecodedRow=Extract<FeeSimulation,{$kind:"Transaction"}>["Transaction"];
type Capture={
  input:[ObjectRef,ObjectRef,ObjectRef,ObjectRef];
  gas:ObjectRef & {balance:string}; gasPrice:string; checkpoint:number; at:number; epoch:string;
  table:string; owner:string; types:[string,string]; result: { $kind:"Transaction"; gasPaymentMocked:boolean; Transaction:
    Omit<DecodedRow,"bcs"|"effects"|"events"> & {bcs:string;effects:Omit<DecodedRow["effects"],"bcs"> & {bcs:string};
      events:(Omit<DecodedRow["events"][number],"bcs"> & {bcs:string})[]}};
};

// These responses were captured from public, unsigned Testnet simulations.
// The SDK response is replayed offline. Only fields read by the adapter are supplied.
function fixture(kind:"payout"|"zero"="payout") {
  const f=JSON.parse(readFileSync(new URL(`./fixtures/glacier-fee-${kind}.json`,import.meta.url),"utf8")) as Capture;
  const [pos,pool,config,field]=f.input;
  const req={owner:f.owner,position:pos.objectId,pool:pool.objectId};
  const position={...pos,json:{id:pos.objectId,pool:pool.objectId,coin_type_a:f.types[0],coin_type_b:f.types[1]}};
  const poolRow={...pool,json:{id:pool.objectId,is_pause:false,position_manager:{positions:{id:f.table}}}};
  const row=f.result.Transaction;
  const simulation={...f.result,commandResults:undefined,Transaction:{...row,bcs:Buffer.from(row.bcs,"base64"),
    effects:{...row.effects,bcs:Buffer.from(row.effects.bcs,"base64")},
    events:row.events.map(e=>({...e,bcs:Buffer.from(e.bcs,"base64")}))}} satisfies FeeSimulation;
  const state={now:f.at+1000,checkpointAt:f.at,chainId:genesis.testnet as string,
    corePublished:pins.corePublished as string,integrateVersion:pins.version,simulations:0,advance:0,fail:false};
  const tokens=kind==="payout"?[{symbol:"USDC",decimals:6},{symbol:"ALKIMI",decimals:6}]:
    [{symbol:"HASUI",decimals:9},{symbol:"SUI",decimals:9}];
  const provider=async (input:string|URL|Request,opts?:RequestInit)=>{
    assert.equal(String(input),"https://graphql.testnet.sui.io/graphql");
    assert.equal(opts?.redirect,"error");
    const query=JSON.parse(String(opts?.body));
    assert.match(query.query,/packageVersions\(last:1,address:\$address\)/);
    const origin=query.variables.address;
    assert.ok(origin===pins.core || origin===pins.integrate);
    return Response.json({data:{chainIdentifier:state.chainId,
      checkpoint:{sequenceNumber:f.checkpoint,timestamp:new Date(f.at).toISOString()},
      packageVersions:{nodes:[{address:origin===pins.core?state.corePublished:pins.integratePublished,
        version:origin===pins.core?pins.version:state.integrateVersion}]}}});
  };
  const readClient={
    async getObjects(options:Parameters<Anchor["client"]["getObjects"]>[0]) {
      assert.deepEqual(options.objectIds,[req.position,req.pool,pins.config]);
      assert.deepEqual(options.include,{json:true});
      return {objects:[position,poolRow,config]};
    },
    async getObject(options:Parameters<Anchor["client"]["getObject"]>[0]) {
      assert.equal(options.objectId,field.objectId);
      return {object:field};
    },
    async getReferenceGasPrice(){return {referenceGasPrice:f.gasPrice};},
    async listCoins(options:Parameters<Anchor["client"]["listCoins"]>[0]) {
      assert.deepEqual({owner:options.owner,coinType:options.coinType,limit:options.limit},
        {owner:req.owner,coinType:SUI,limit:50});
      return {objects:[f.gas]};
    },
    async getCoinMetadata(options:Parameters<Anchor["client"]["getCoinMetadata"]>[0]) {
      assert.ok(f.types.includes(options.coinType));
      return {coinMetadata:tokens[f.types.indexOf(options.coinType)]};
    },
    async simulateTransaction(options:Parameters<Anchor["client"]["simulateTransaction"]>[0]) {
      state.simulations++;
      assert.equal(options.checksEnabled,true);
      assert.equal(options.doGasSelection,false);
      assert.deepEqual(options.include,FEE_INCLUDE);
      assert.ok(options.signal && !options.signal.aborted);
      assert.ok(options.transaction instanceof Uint8Array);
      assert.deepEqual(Buffer.from(options.transaction),Buffer.from(row.bcs,"base64"));
      if(state.fail)throw Error("private-provider-message");
      state.now+=state.advance;
      return simulation;
    },
  };
  const grpc=async():Promise<Anchor>=>({client:readClient as unknown as Anchor["client"],
    at:state.checkpointAt,epoch:f.epoch,checkpoint:f.checkpoint});
  const chain=new Chain("testnet",new Transport({env:{},fetcher:provider},()=>state.now));
  chain.grpc=grpc;
  return {f,req,state,position,poolRow,field,simulation,grpc,chain,provider};
}

for(const [kind,amounts,gas] of [["payout",["71","0"],"2324015"],["zero",["0","0"],"1001091"]] as const){
  test(`fee preview verifies captured ${kind} effects and reconstructs the exact unsigned request`,async()=>{
    const x=fixture(kind);
    const preview=await previewCetusFees(x.chain,x.req);
    assert.deepEqual(preview.fees.map(f=>f.raw),amounts);
    assert.equal(preview.gasMist,gas);
    assert.equal(preview.maximumGasMist,"10000000");
    assert.equal(preview.expiresAt,x.state.now+30000);
    assert.equal(preview.source.checkpoint,x.f.checkpoint);
    assert.deepEqual([preview.owner,preview.position,preview.pool],[x.req.owner,x.req.position,x.req.pool]);
    assert.equal(x.state.simulations,1);
  });
}

type Fixture=ReturnType<typeof fixture>;
const stops:readonly [name:string,change:(x:Fixture)=>void,reason:RegExp][]=[
  ["GraphQL wrong chain",x=>{x.state.chainId=genesis.mainnet;},/Wrong Sui network/],
  ["new core address",x=>{x.state.corePublished=otherOwner;},/packages changed/],
  ["new integration version",x=>{x.state.integrateVersion++;},/packages changed/],
  ["stale gRPC checkpoint",x=>{x.state.checkpointAt=x.state.now-45_000;},/checkpoint could not/],
  ["position owner changed",x=>{x.position.owner={$kind:"AddressOwner",AddressOwner:otherOwner};},/no longer held/],
  ["paused pool",x=>{x.poolRow.json.is_pause=true;},/pool is paused/],
  ["position points to another pool",x=>{x.position.json.pool=otherOwner;},/could not be verified/],
  ["position field held by a different table",x=>{x.field.owner={$kind:"ObjectOwner",ObjectOwner:otherOwner};},/could not be verified/],
  ["gas coin owned by another account",x=>{x.f.gas.owner={$kind:"AddressOwner",AddressOwner:otherOwner};},/gas coin could not/],
  ["gas balance below budget",x=>{x.f.gas.balance="9999999";},/must cover the 0.01 SUI/],
];
for(const [name,change,reason] of stops){
  test(`fee preview stops before simulation when ${name}`,async()=>{
    const x=fixture();change(x);
    await assert.rejects(previewCetusFees(x.chain,x.req),reason);
    assert.equal(x.state.simulations,0);
  });
}

test("Mainnet is rejected before provider access and the Testnet gRPC genesis is verified",async()=>{
  const x=fixture();
  let calls=0;
  const http=new Transport({env:{},fetcher:async(input)=>{
    calls++;
    assert.match(String(input),/fullnode\.testnet\.sui\.io.+GetServiceInfo$/);
    const bytes=GrpcTypes.GetServiceInfoResponse.toBinary({chain:"testnet",chainId:genesis.mainnet,
      checkpointHeight:BigInt(x.f.checkpoint),epoch:BigInt(x.f.epoch),timestamp:{seconds:BigInt(Math.floor(x.f.at/1000)),nanos:0}});
    const head=Buffer.alloc(5);head.writeUInt32BE(bytes.length,1);
    const trailers=Buffer.from("grpc-status: 0\r\n");
    const end=Buffer.alloc(5);end[0]=0x80;end.writeUInt32BE(trailers.length,1);
    return new Response(Buffer.concat([head,bytes,end,trailers]),{headers:{"content-type":"application/grpc-web+proto"}});
  }},()=>x.state.now);
  await assert.rejects(previewCetusFees(new Chain("mainnet",http),x.req),/require Sui Testnet/);
  assert.equal(calls,0);
  await assert.rejects(new Chain("testnet",http).grpc(AbortSignal.timeout(1000)),/identity or checkpoint/);
  assert.equal(calls,1);
});

const invalid:readonly [name:string,change:(x:Fixture)=>void][]=[
  ["mock gas",x=>{x.simulation.gasPaymentMocked=true;}],
  ["changed transaction bytes",x=>{x.simulation.Transaction.bcs[0]!^=1;}],
  ["malformed effects bytes",x=>{x.simulation.Transaction.effects.bcs=Buffer.from([255]);}],
  ["trailing effects bytes",x=>{const e=x.simulation.Transaction.effects;e.bcs=Buffer.concat([e.bcs,Buffer.from([0])]);}],
  ["changed event bytes",x=>{x.simulation.Transaction.events[0]!.bcs[64]!^=1;}],
  ["missing fee balance change",x=>{x.simulation.Transaction.balanceChanges.pop();}],
  ["unexpected balance recipient",x=>{x.simulation.Transaction.balanceChanges[0]!.address=otherOwner;}],
  ["unexpected object recipient in both representations",x=>{
    const e=x.simulation.Transaction.effects;
    const parsed=bcs.TransactionEffects.parse(e.bcs);
    const change=parsed.V2!.changedObjects.find(c=>c.idOperation.$kind==="Created")!;
    change.outputState.ObjectWrite!.owner={$kind:"AddressOwner",AddressOwner:otherOwner};
    e.bcs=Buffer.from(bcs.TransactionEffects.serialize(parsed).toBytes());
    e.changedObjects.find(c=>c.objectId===change.objectId)!.outputOwner={$kind:"AddressOwner",AddressOwner:otherOwner};
  }],
  ["checkpoint expired during simulation",x=>{x.state.advance=45_000;}],
];
for(const [name,change] of invalid){
  test(`fee preview declines ${name}`,async()=>{
    const x=fixture();change(x);
    await assert.rejects(previewCetusFees(x.chain,x.req),e=>e instanceof Error && e.name!=="AssertionError");
    assert.equal(x.state.simulations,1);
  });
}

test("HTTP fee previews are shape-limited, private, uncached, separately rate limited and sanitized on failure",async t=>{
  const x=fixture();
  t.mock.method(Chain.prototype,"grpc",function(this:Chain){assert.equal(this.net,"testnet");return x.grpc();});
  const app=createCitadelServer({env:{},fetcher:x.provider,liquidityFile:":memory:",clock:()=>x.state.now});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const binding=app.address();assert.ok(binding && typeof binding!=="string");
  const url=`http://127.0.0.1:${binding.port}/api/liquidity/`;
  const body={...x.req,network:"testnet",protocol:"cetus"};
  const post=(config:object=body,suffix="")=>fetch(url+"fee-preview"+suffix,{method:"POST",
    headers:{"content-type":"application/json"},body:JSON.stringify(config)});
  const expectStatus=async(p:Promise<Response>,status:number)=>{
    const r=await p;assert.equal(r.status,status);return r;
  };
  for(const req of [post({...body,recipient:otherOwner}),post({...body,bytes:"AA=="}),post({...body,network:"mainnet"}),
    post({...body,protocol:"turbos"}),post({...body,pool:undefined}),post(body,"?owner="+body.owner)])
    await expectStatus(req,400);
  await expectStatus(fetch(url+"fee-preview"),405);
  assert.equal(x.state.simulations,0);
  for(let i=0;i<2;i++){
    const res=await expectStatus(post(),200);
    assert.equal(res.headers.get("cache-control"),"no-store");
    const data=await res.json();
    assert.deepEqual(Object.keys(data).sort(),["expiresAt","fees","gasMist","maximumGasMist","network","operation","owner","pool","position","source"]);
    assert.doesNotMatch(JSON.stringify(data),/"(?:bcs|bytes|signature|signatures|effects|transactionDigest)"/);
    assert.equal(data.fees[0].raw,"71");
  }
  assert.equal(x.state.simulations,2);
  const history=await (await expectStatus(fetch(url+`history?protocol=cetus&id=${body.pool}`),200)).json();
  assert.deepEqual(history,{samples:[]});
  x.state.fail=true;
  const failed=await expectStatus(post(),502);
  assert.deepEqual(await failed.json(),{ok:false,error:"Could not verify the provider response."});
  for(let i=0;i<5;i++)await expectStatus(post(),502);
  assert.match(await (await expectStatus(post(),429)).text(),/Too many fee previews/);
  assert.equal(x.state.simulations,3);
});

test("strict fee plans rebuild the exact fixed Testnet call and reject alternative terms",async()=>{
  const x=fixture();
  const {plan}=await prepareCetusFees(x.chain,x.req);
  assert.deepEqual(Buffer.from(await reviewedBytes(plan)),x.simulation.Transaction.bcs);
  const changes=[{pool:otherOwner},{owner:otherOwner},{network:"mainnet"},{operation:"swap"},{price:"0"},
    {epoch:"01"},{epoch:"9007199254740999"},{price:"10000001"},{configStart:"1"},{poolStart:"1"},
    {gas:{...plan.gas,version:"1"}},{gas:plan.position},{position:{...plan.position,version:"0"}},
    {types:plan.types.slice().reverse()},{types:[plan.types[0],plan.types[0]]},{amount:"1"},{recipient:plan.owner},
    {position:{...plan.position,extra:1}},{table:plan.pool},{digest:plan.gas.digest}];
  for(const change of changes)await assert.rejects(reviewedBytes({...plan,...change} as FeePlan));
});

// Capture-based offline replay. No simulated transaction is submitted. This
// synthesizes a checkpoint envelope to exercise validation, not chain proof.
async function settlement(kind:"payout"|"zero"|"failed"="payout"){
  const x=fixture(kind==="payout"?"payout":"zero");
  const {plan}=await prepareCetusFees(x.chain,x.req);
  const row=x.simulation.Transaction;
  const ms=x.state.now,seq=BigInt(plan.checkpoint+1);
  Object.assign(row,{digest:plan.digest,timestampMs:ms,checkpoint:String(seq),signatures:["offline-test-marker"]});
  if(kind==="failed"){
    const e=row.effects;
    const decoded=bcs.TransactionEffects.parse(e.bcs!);
    const gasIndex=decoded.V2!.gasObjectIndex!;
    Object.assign(decoded.V2!,{status:{Failure:{error:{InsufficientCoinBalance:true},command:null}},
      changedObjects:[decoded.V2!.changedObjects[gasIndex]],gasObjectIndex:0,eventsDigest:null});
    e.bcs=Buffer.from(bcs.TransactionEffects.serialize(decoded).toBytes());
    Object.assign(e,{status:{success:false},eventsDigest:null,changedObjects:[e.gasObject]});
    Object.assign(row,{status:{success:false},events:[]});
  }
  const options={fault:"",offline:false,calls:0};
  const grpc=async()=>({at:ms,checkpoint:Number(seq),epoch:plan.epoch,client:{
    getTransaction:async({digest,include}:{digest:string;include:typeof FEE_INCLUDE})=>{
      options.calls++;
      assert.equal(digest,plan.digest);assert.deepEqual(include,FEE_INCLUDE);
      if(options.offline)throw Error("unavailable test node");
      return kind==="failed"?{$kind:"FailedTransaction",FailedTransaction:row}:{$kind:"Transaction",Transaction:row};
    },
    ledgerService:{getCheckpoint:({checkpointId}:{checkpointId:{sequenceNumber:bigint}})=>{
      assert.equal(checkpointId.sequenceNumber,seq);
      const checkpoint=fixtureCheckpointBytes(plan.digest,row.effects.bcs!,BigInt(plan.epoch),seq,
        {seconds:BigInt(Math.floor(ms/1000)),nanos:ms%1000*1e6},options.fault);
      return Promise.resolve({response:{checkpoint}});
    }}
  }} as unknown as Anchor);
  x.chain.grpc=grpc;
  return {x,options,row,plan,read:(p=plan)=>readFeeReceipt(x.chain,p)};
}

test("a matching fee receipt requires the exact effects in a second checkpoint read for both fee amounts",async()=>{
  for(const kind of ["payout","zero"] as const) {
    const {read,plan}=await settlement(kind);
    const result=await read();
    assert.equal(result.outcome,"collected");assert.equal(result.digest,plan.digest);
    assert.equal(result.checkpoint,plan.checkpoint+1);
    assert.deepEqual(result.raw,[kind==="payout"?"71":"0","0"]);
    assert.doesNotMatch(JSON.stringify(result),/signature|offline-test-marker|bcs|bytes|table/);
  }
});
test("fee preview paginates past 50 dust SUI coins and rejects invalid cursors, duplicates or 250 dust coins",async()=>{
  const dust=(index:number)=>({
    objectId:"0x"+(index+2).toString(16).padStart(64,"0"),
    version:"1",digest:fixture().f.gas.digest,balance:"9999999",
    owner:{$kind:"AddressOwner" as const,AddressOwner:fixture().f.owner},
    type:"0x2::coin::Coin<0x2::sui::SUI>",
  });
  const ok=fixture();
  const baseList=ok.chain.grpc;
  let pages=0;
  ok.chain.grpc=async(signal)=>{
    const anchor=await baseList(signal);
    anchor.client.listCoins=async(opts)=>{
      pages++;
      assert.equal(opts.limit,50);
      assert.equal(opts.coinType,SUI);
      if(!opts.cursor)return {objects:Array.from({length:50},(_,i)=>dust(i)),hasNextPage:true,cursor:"p2"};
      assert.equal(opts.cursor,"p2");
      return {objects:[ok.f.gas],hasNextPage:false,cursor:null};
    };
    return anchor;
  };
  const preview=await previewCetusFees(ok.chain,ok.req);
  assert.equal(pages,2);
  assert.deepEqual(preview.fees.map(f=>f.raw),["71","0"]);
  assert.equal(ok.state.simulations,1);

  for(const mode of ["missing-cursor","loop-cursor","duplicate-coin","over-limit"] as const){
    const bad=fixture();
    const badBase=bad.chain.grpc;
    let calls=0;
    bad.chain.grpc=async(signal)=>{
      const anchor=await badBase(signal);
      anchor.client.listCoins=async(opts)=>{
        calls++;
        const first=dust(calls*100);
        if(mode==="missing-cursor")return {objects:[dust(0)],hasNextPage:true,cursor:null};
        if(mode==="loop-cursor")return {objects:[first],hasNextPage:true,cursor:"same"};
        if(mode==="duplicate-coin")return {objects:[dust(0)],hasNextPage:!opts.cursor,cursor:opts.cursor?null:"p2"};
        return {objects:Array.from({length:50},(_,i)=>dust(calls*100+i)),hasNextPage:true,cursor:"p"+(calls+1)};
      };
      return anchor;
    };
    await assert.rejects(previewCetusFees(bad.chain,bad.req),
      mode==="over-limit"?/first 250 checked/:/pagination could not|gas coin could not/);
    assert.equal(bad.state.simulations,0);
    assert.equal(calls,mode==="missing-cursor"?1:mode==="over-limit"?5:2);
  }
});

test("a failed receipt requires a real gas effect, no payout and matching wire failure",async()=>{
  const {read,row,options,plan}=await settlement("failed");
  const result=await read();assert.equal(result.outcome,"failed");
  assert.equal(result.gasMist,"1001091");assert.ok(!("raw" in result));
  const decoded=bcs.TransactionEffects.parse(row.effects.bcs!);
  const originalBcs=row.effects.bcs!;
  const mutatedPos=decoded.V2!.changedObjects[0]!;
  decoded.V2!.changedObjects=[mutatedPos,{
    objectId:plan.position.objectId,
    inputState:{$kind:"Exist",Exist:{version:"999",digest:plan.position.digest,owner:{$kind:"AddressOwner",AddressOwner:plan.owner}}},
    outputState:{$kind:"ObjectWrite",ObjectWrite:{digest:plan.position.digest,owner:{$kind:"AddressOwner",AddressOwner:plan.owner}}},
    idOperation:{$kind:"None",None:true},
  }];
  const alteredBcs=Buffer.from(bcs.TransactionEffects.serialize(decoded).toBytes());
  row.effects.bcs=alteredBcs;
  row.effects.changedObjects=[row.effects.gasObject!,{...row.effects.gasObject!,objectId:plan.position.objectId,outputDigest:plan.position.digest}];
  await assert.rejects(read(),/unconfirmed/);
  row.effects.bcs=originalBcs;
  row.effects.changedObjects=[row.effects.gasObject!];
  options.fault="effects";await assert.rejects(read());options.fault="";
  row.balanceChanges[0]!.address=otherOwner;
  await assert.rejects(read());
});
test("fee settlement rejects missing, mismatched or incomplete transaction, event and checkpoint evidence",async()=>{
  const {read,plan,options,row,x}=await settlement();
  await assert.rejects(readFeeReceipt(new Chain("mainnet",x.chain.http),plan),/Testnet/);
  await assert.rejects(read({...plan,price:"1001"}),/reconstructed/);
  assert.equal(options.calls,0);
  options.offline=true;await assert.rejects(read(),/unconfirmed/);options.offline=false;
  for(const fault of ["effects","absent","summary","sequence","time","header","raw","trailing","duplicate"]){
    options.fault=fault;await assert.rejects(read(),/unconfirmed/);
  }
  options.fault="";
  for(const bad of [{checkpoint:null},{checkpoint:String(plan.checkpoint-1)},{timestampMs:plan.observedAt-16000},
    {sender:otherOwner},{signatures:[]},{epoch:"3"},{digest:plan.position.digest},{events:[]},{bcs:new Uint8Array(20)}]){
    const previous={...row};Object.assign(row,bad);await assert.rejects(read());Object.assign(row,previous);
  }
  await assert.rejects(read({...plan,table:otherOwner}));
  row.balanceChanges[0]!.amount="100";
  await assert.rejects(read());
});
test("wallet plan access defaults to off and neither read-only endpoint accepts signed payloads",async t=>{
  const x=fixture();
  const env:NodeJS.ProcessEnv={};
  t.mock.method(Chain.prototype,"grpc",x.grpc);
  const app=createCitadelServer({env,fetcher:x.provider,liquidityFile:":memory:",clock:()=>x.state.now});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const binding=app.address();assert.ok(binding&&typeof binding!=="string");
  const url="http://127.0.0.1:"+binding.port+"/api/liquidity/";
  const post=(path:string,body:object)=>fetch(url+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const req={...x.req,network:"testnet",protocol:"cetus"};
  const statusOff=await (await fetch(url+"status")).json() as {sources:{protocol:string;reads:string[];operations:object}[]};
  const cetusOff=statusOff.sources.find(s=>s.protocol==="cetus")!;
  assert.ok(cetusOff.reads.includes("position")&&cetusOff.reads.includes("activity")&&cetusOff.reads.includes("fee-preview")&&cetusOff.reads.includes("fee-receipt"));
  assert.ok(!cetusOff.reads.includes("fee-prepare"));
  assert.ok(statusOff.sources.find(s=>s.protocol==="deepbook")!.reads.includes("margin-history"));
  assert.deepEqual(cetusOff.operations,{});
  assert.equal((await post("fee-prepare",req)).status,403);assert.equal(x.state.simulations,0);
  env.GLACIER_TESTNET_FEE_REVIEW="enabled";
  const statusOn=await (await fetch(url+"status")).json() as {sources:{protocol:string;reads:string[]}[]};
  assert.ok(statusOn.sources.find(s=>s.protocol==="cetus")!.reads.includes("fee-prepare"));
  assert.equal((await post("fee-prepare",{...req,network:"mainnet"})).status,400);
  assert.equal((await post("fee-prepare",{...req,signature:"x"})).status,400);
  const res=await post("fee-prepare",req);assert.equal(res.status,200);
  const body=await res.json();const plan=body.plan;
  assert.equal(res.headers.get("cache-control"),"no-store");
  assert.doesNotMatch(JSON.stringify(body),/"(?:bytes|signature|signatures|balance|bcs)"/);
  assert.deepEqual(Buffer.from(await reviewedBytes(plan)),x.simulation.Transaction.bcs);
  for(const invalid of [{plan,signature:"x"},{plan:{...plan,signature:"x"}},{plan:{...plan,network:"mainnet"}},
    {plan:{...plan,recipient:x.req.owner}},{plan:{...plan,price:"1001"}}])
    assert.equal((await post("fee-receipt",invalid)).status,400);
  const s=await settlement();
  t.mock.method(Chain.prototype,"grpc",s.x.chain.grpc);
  const receipt=await post("fee-receipt",{plan});
  assert.equal(receipt.status,200);assert.equal((await receipt.json()).outcome,"collected");
  assert.equal((await post("fee-submit",{})).status,404);
});
