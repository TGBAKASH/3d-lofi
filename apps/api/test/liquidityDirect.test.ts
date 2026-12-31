import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Chain } from "../src/liquidity/chain.ts";
import { PoolReader } from "../src/liquidity/pools.ts";
import { readDirectPosition } from "../src/liquidity/positions.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";
import { captured, samplePosition } from "./liquidityFixtures.ts";

function fixture(section:"cetus"|"test"|"turbos"="test") {
  const raw=structuredClone(captured.raw[section]);
  const chain=new Chain(section==="test"?"testnet":"mainnet",new Transport({env:{},fetcher:async()=>{throw Error("Offline");}}));
  const readers={cetus:new PoolReader(chain,"cetus"),turbos:new PoolReader(chain,"turbos")};
  const pool=structuredClone(samplePosition(section).pool);
  const marker=raw.nft.source.checkpoint!;
  pool.source.checkpoint=marker;
  let calls=0;
  chain.objects=async ids=>{assert.deepEqual(ids,[raw.nft.id]);return new Map([[raw.nft.id,raw.nft]]);};
  readers[pool.protocol].resolve=async(ids,at)=>{
    calls++;assert.deepEqual(ids,[pool.id]);assert.equal(at,marker);
    return {items:[pool],warnings:[],partial:false};
  };
  chain.read=async(_,vars)=>{
    assert.equal(section,"turbos");
    assert.equal(vars?.at,marker);
    return {source:raw.nft.source,data:{address:{p0:{value:{address:raw.child!.id,contents:{
      type:{repr:readers.turbos.origin+"::position_manager::Position"},json:raw.child}}}}}};
  };
  chain.grpc=async()=>{throw Error("No claim read in fixture");};
  const owner=raw.nft.owner!;
  return {chain,readers,pool,raw,owner,count:()=>calls,read:()=>readDirectPosition(readers,owner,raw.nft.id)};
}
test("direct lookup reads one owned NFT and its pool at a single checkpoint on both networks",async()=>{
  for(const section of ["test","cetus","turbos"] as const) {
    const {read,raw,pool,owner,count}=fixture(section);
    const item=await read();
    assert.equal(item.id,raw.nft.id);assert.equal(item.owner,owner);
    assert.equal(item.pool.id,pool.id);assert.equal(item.pool.source.checkpoint,raw.nft.source.checkpoint);
    assert.equal(count(),1);assert.equal(item.network,pool.network);
    if(section!=="turbos")assert.match(item.warnings.join(" "),/claimable/);
    else assert.equal(item.reference,raw.child!.id);
  }
  const upper=fixture("test");
  const itemUpper=await readDirectPosition(
    upper.readers,
    "0x"+upper.owner.slice(2).toUpperCase(),
    "0x"+upper.raw.nft.id.slice(2).toUpperCase(),
  );
  assert.equal(itemUpper.id,upper.raw.nft.id);
  assert.equal(itemUpper.owner,upper.owner);
});
test("direct lookup blocks owner, network, type and checkpoint mismatches before displaying data",async()=>{
  for(const mode of ["owner","type","network","shared","checkpoint","pool"]){
    const {raw,read,pool,count}=fixture();
    if(mode==="owner")raw.nft.owner=pool.id;
    if(mode==="type")raw.nft.type=pool.a.type;
    if(mode==="network")raw.nft.type=captured.raw.cetus.nft.type;
    if(mode==="shared")raw.nft.shared=true;
    if(mode==="checkpoint")raw.nft.source.checkpoint=undefined;
    if(mode==="pool")pool.source.checkpoint=1;
    await assert.rejects(read(),/ownership|Unsupported|checkpoints/);
    assert.equal(count(),mode==="pool"?1:0);
  }
});
test("single-position HTTP checks stay private and never allow caller-selected Move types",async t=>{
  const x=fixture();
  t.mock.method(Chain.prototype,"objects",x.chain.objects);
  t.mock.method(Chain.prototype,"grpc",x.chain.grpc);
  t.mock.method(PoolReader.prototype,"resolve",x.readers.cetus.resolve);
  const app=createCitadelServer({env:{},fetcher:async()=>{throw Error("offline");},liquidityFile:":memory:"});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const path="http://127.0.0.1:"+socket.port+"/api/liquidity/position";
  const req={owner:x.owner,id:x.raw.nft.id,network:"testnet"};
  const post=(body:object,suffix="")=>fetch(path+suffix,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  for(const r of await Promise.all([post({...req,type:x.raw.nft.type}),post({...req,id:"0x9"}),
    post({...req,owner:undefined}),post({...req,network:"unknown"}),post(req,"?id="+req.id)]))assert.equal(r.status,400);
  assert.equal((await fetch(path)).status,405);
  assert.equal((await post({...req,owner:x.pool.id})).status,502);assert.equal(x.count(),0);
  for(let i=0;i<2;i++){
    const response=await post(req);assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"no-store");assert.equal((await response.json()).id,req.id);
  }
  assert.equal(x.count(),2);
});
test("activity endpoint returns the activity query checkpoint instead of the pool checkpoint",async t=>{
  const x=fixture("test");
  const activityCheckpoint=x.raw.nft.source.checkpoint!+7;
  t.mock.method(PoolReader.prototype,"resolve",async()=>({items:[x.pool],warnings:[],partial:false}));
  t.mock.method(Chain.prototype,"read",async()=>({
    data:{transactions:{nodes:[]}},
    source:{...x.pool.source,checkpoint:activityCheckpoint,label:"Sui GraphQL · testnet"},
  }));
  const app=createCitadelServer({env:{},fetcher:async()=>{throw Error("offline");},liquidityFile:":memory:"});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const res=await fetch("http://127.0.0.1:"+socket.port+"/api/liquidity/activity",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({network:"testnet",protocol:"cetus",id:x.pool.id,position:x.raw.nft.id}),
  });
  assert.equal(res.status,200);
  const body=await res.json() as {activity:unknown[];source:{checkpoint:number}};
  assert.deepEqual(body.activity,[]);
  assert.equal(body.source.checkpoint,activityCheckpoint);
  assert.notEqual(body.source.checkpoint,x.pool.source.checkpoint);
});
test("activity and quote endpoints return 502 when resolve yields no pool or a mismatched pool",async t=>{
  const x=fixture("cetus");
  const turbos=fixture("turbos");
  let chainReads=0, fetches=0;
  let resolved:unknown[]=[];
  t.mock.method(PoolReader.prototype,"resolve",async()=>({items:resolved,warnings:[],partial:false}));
  t.mock.method(Chain.prototype,"read",async()=>{chainReads++;throw Error("should not read transactions");});
  const app=createCitadelServer({env:{},fetcher:async()=>{fetches++;throw Error("should not fetch quote");},liquidityFile:":memory:"});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const base="http://127.0.0.1:"+socket.port+"/api/liquidity/";
  const post=(path:string,body:object)=>fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  for(const network of ["mainnet","testnet"] as const){
    const res=await post("activity",{network,protocol:"cetus",id:x.pool.id,position:x.raw.nft.id});
    assert.equal(res.status,502);
    assert.deepEqual(await res.json(),{ok:false,error:"Pool is unavailable."});
  }
  for(const protocol of ["cetus","turbos"] as const){
    const id=protocol==="cetus"?x.pool.id:turbos.pool.id;
    const res=await post("quote",{protocol,id,side:"a",units:"1",bps:50});
    assert.equal(res.status,502);
    assert.deepEqual(await res.json(),{ok:false,error:"Pool is unavailable."});
  }
  resolved=[turbos.pool];
  const wrongActivity=await post("activity",{network:"mainnet",protocol:"cetus",id:x.pool.id,position:x.raw.nft.id});
  assert.equal(wrongActivity.status,502);
  assert.deepEqual(await wrongActivity.json(),{ok:false,error:"Pool is unavailable."});
  const wrongQuote=await post("quote",{protocol:"cetus",id:x.pool.id,side:"a",units:"1",bps:50});
  assert.equal(wrongQuote.status,502);
  assert.deepEqual(await wrongQuote.json(),{ok:false,error:"Pool is unavailable."});
  resolved=[{...x.pool,network:"testnet"}];
  const wrongNetwork=await post("quote",{protocol:"cetus",id:x.pool.id,side:"a",units:"1",bps:50});
  assert.equal(wrongNetwork.status,502);
  assert.deepEqual(await wrongNetwork.json(),{ok:false,error:"Pool is unavailable."});
  assert.equal(chainReads,0);
  assert.equal(fetches,0);
});
test("activity and quote validate request inputs before resolving pools",async t=>{
  const x=fixture("cetus");
  let resolveCalls=0;
  t.mock.method(PoolReader.prototype,"resolve",async()=>{resolveCalls++;return {items:[x.pool],warnings:[],partial:false};});
  const app=createCitadelServer({env:{},fetcher:async()=>{throw Error("should not fetch quote");},liquidityFile:":memory:"});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const base="http://127.0.0.1:"+socket.port+"/api/liquidity/";
  const post=(path:string,body:object)=>fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  assert.equal((await post("activity",{network:"mainnet",protocol:"cetus",id:x.pool.id,position:"0x9"})).status,400);
  for(const body of [
    {protocol:"cetus",id:"0x9",side:"a",units:"1",bps:50},
    {protocol:"cetus",id:x.pool.id,side:"a",units:"-1",bps:50},
    {protocol:"cetus",id:x.pool.id,side:"a",units:"abc",bps:50},
    {protocol:"cetus",id:x.pool.id,side:"a",units:"01",bps:50},
    {protocol:"cetus",id:x.pool.id,side:"a",units:"1e2",bps:50},
    {protocol:"cetus",id:x.pool.id,side:"a",units:"1",bps:301},
  ]){
    assert.equal((await post("quote",body)).status,400);
  }
  for(const body of [
    {protocol:"cetus",id:x.pool.id,side:"a",units:"0",bps:50},
    {protocol:"cetus",id:x.pool.id,side:"a",units:"0.00",bps:999},
  ]){
    const res=await post("quote",body);
    assert.equal(res.status,400);
    assert.deepEqual(await res.json(),{ok:false,error:"Enter a positive amount."});
  }
  assert.equal(resolveCalls,0);
  const tooPrecise=await post("quote",{protocol:"cetus",id:x.pool.id,side:"a",units:"0."+"0".repeat(20)+"1",bps:50});
  assert.equal(tooPrecise.status,400);
  assert.equal(resolveCalls,1);
});
