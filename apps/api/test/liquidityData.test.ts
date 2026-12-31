import test from "node:test";
import assert from "node:assert/strict";
import { source, genesis } from "@citadel/liquidity/model";
import { DAY } from "@citadel/liquidity/money";
import { Chain, objectRow } from "../src/liquidity/chain.ts";
import { openHistory } from "../src/liquidity/history.ts";
import { pages } from "../src/liquidity/shared.ts";
import { newStats, parseProviderJson, ReadCache, Transport } from "../src/liquidity/transport.ts";
import { ApiError } from "../src/http.ts";

test("provider decimals and unquoted large integers never round through Number",()=>{
  assert.deepEqual(parseProviderJson('{"n":18446744073709551615,"r":1.000000000000000000001,"q":1.2e-7,"i":5}'),
    {n:"18446744073709551615",r:"1.000000000000000000001",q:"1.2e-7",i:5});
});
test("cache deduplicates concurrent reads and refuses silent stale fallback",async()=>{
  let now=100, calls=0;
  const stats=newStats(), cache=new ReadCache(stats,()=>now);
  const load=async()=>++calls;
  assert.deepEqual(await Promise.all([cache.read("a",100,load),cache.read("a",100,load)]),[1,1]);
  now=199;
  assert.equal(await cache.read("a",100,load),1);
  now=200;
  const failure=async():Promise<number>=>{throw Error("private detail")};
  await assert.rejects(cache.read("a",100,failure));
  assert.equal(await cache.read("a",100,failure,old=>-Number(old)), -1);
  now=1_000_000;
  await assert.rejects(cache.read("a",100,failure,()=>-1));
  assert.deepEqual([stats.hits,stats.shared,stats.stale],[1,1,1]);
});
test("bounded pages, duplicate identities and cursor loops",async()=>{
  const read=async(c?:string)=>({items:c?["x","y"]:["x"],more:!c,cursor:"c"});
  assert.deepEqual(await pages(read,x=>x),{items:["x","y"],partial:false});
  assert.equal((await pages(read,x=>x,1)).partial,true);
  await assert.rejects(pages(async()=>({items:[],more:true,cursor:"repeat"}),String));
});
test("retries transient responses, respects Retry-After and enforces UTF-8 byte limit",async()=>{
  let calls=0;
  const http=new Transport({env:{},fetcher:async(_url,options)=>{
    assert.equal(options?.redirect,"error"); calls++;
    return calls===1?new Response("",{status:503}):Response.json({ok:true});
  }});
  assert.deepEqual(await http.json("Venue","https://example.org"),{ok:true});
  assert.equal(calls,2);
  await assert.rejects(http.json("Venue","https://example.org",{max:3}),/size/);
  let count=0;
  const limited=new Transport({env:{},fetcher:async()=>{count++;return new Response("",{status:429,headers:{"retry-after":"30"}})}});
  for(let i=0;i<2;i++)await assert.rejects(limited.json("Venue","https://example.org"),(e:unknown)=>e instanceof ApiError && e.status===429);
  assert.equal(count,1);
});
test("deadlines, failover, production endpoint checks and wrong chain",async()=>{
  const http=new Transport({env:{NODE_ENV:"production"},timeoutMs:25,fetcher:async(_url,opts)=>{
    return new Promise<Response>((_,reject)=>{
      const timer=setTimeout(()=>reject(Error("missed deadline")),100);
      opts!.signal!.addEventListener("abort",()=>{clearTimeout(timer);reject(Error("timed out"));});
    });
  }});
  await assert.rejects(http.json("Sui","https://example.org"),/timed out/);
  assert.throws(()=>http.rpc("testnet","GRPC"),/dedicated/);
  const fallback=new Transport({env:{GLACIER_MAINNET_GRAPHQL_BACKUP:"https://backup.example"},fetcher:async(url)=>{
    if (!String(url).includes("backup")) throw new Error("offline");
    return Response.json({data:{chainIdentifier:genesis.testnet}});
  }});
  await assert.rejects(new Chain("mainnet",fallback).read("x"),/Wrong Sui network/);
  assert.equal(fallback.stats.retries,1);
  const now=Date.now();
  await assert.rejects(new Chain("mainnet",new Transport({env:{},fetcher:async()=>Response.json({data:{
    chainIdentifier:genesis.mainnet,checkpoint:{sequenceNumber:5,timestamp:new Date(now-200_000).toISOString()}}})})).read("x"),/stale/);
});
test("chain response must match actual owner and embedded ID",async()=>{
  const wallet="0x"+"a".repeat(64),id="0x"+"b".repeat(64);
  const obj={address:id,version:1,owner:{__typename:"AddressOwner",address:{address:id}},asMoveObject:{contents:{type:{repr:"T"},json:{id}}}};
  const src=source("Sui","chain",1,200);
  assert.throws(()=>objectRow({...obj,address:wallet},src),/differs/);
  const http=new Transport({env:{},fetcher:async()=>Response.json({data:{chainIdentifier:genesis.mainnet,
    checkpoint:{timestamp:new Date().toISOString(),sequenceNumber:1},address:{objects:{nodes:[obj],pageInfo:{hasNextPage:false}}}}})});
  await assert.rejects(new Chain("mainnet",http).owned(wallet,"T"),/ownership/);
});
test("market history is time-ordered, bucketed, bounded and refuses stale data",()=>{
  let now=Date.UTC(2026,11,1);
  const db=openHistory(":memory:",()=>now);
  try{
    const sample=(value:string)=>({key:"market",values:{value},source:source("Sui","chain",now,60_000)});
    const old=sample("0");
    db.append([sample("1"),sample("2")]);
    now+=310_000;
    db.append([old,sample("3"),{...sample("4"),key:"elsewhere"}]);
    assert.deepEqual(db.read("market").map(s=>s.values.value),["1","3"]);
    assert.equal(db.read("market",1,1)[0]?.values.value,"3");
    now+=121*DAY;db.append([sample("5")]);
    assert.equal(db.read("market",150).length,1);
  } finally {db.close();}
});
