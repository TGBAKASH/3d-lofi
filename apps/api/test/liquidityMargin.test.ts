import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { debtValue, marginMetrics, marginRate, supplierValue, type MarginPool } from "@citadel/liquidity/margin";
import { address, coinType, SUI } from "@citadel/liquidity/money";
import { genesis } from "@citadel/liquidity/model";
import { Chain, type MoveObject } from "../src/liquidity/chain.ts";
import { margin, parseMarginPool, parseSupplyRows, readMarginPools, readMarginSupply } from "../src/liquidity/margin.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";

type Capture={input:Omit<MarginPool,"metrics">;at:number;expected:Record<string,string>};
const captures:Capture[]=JSON.parse(readFileSync(new URL("./fixtures/deepbook-margin.json",import.meta.url),"utf8"));
const cap=address("0xca",true),owner=address("0xabc",true),other=address("0xbe",true);
const idType=coinType("0x2::object::ID");
const getPool=(i=0)=>{
  const {input,at}=captures[i]!;
  return {...input,clock:at,metrics:marginMetrics(input,at)};
};
for(const {input,at,expected:v} of captures){
  test("matches unsigned Mainnet Move views for "+input.asset.symbol,()=>{
    const m=marginMetrics(input,at);
    const pool={...input,clock:at,metrics:m};
    assert.deepEqual([input.supply,input.borrow,input.supplyShares,input.borrowShares,String(input.updatedAt)],
      [v.total_supply,v.total_borrow,v.supply_shares,v.borrow_shares,v.last_update_timestamp]);
    assert.deepEqual([m.borrowApr,m.supplyApr,m.accruedSupply,m.withdrawalLimit],
      [v.interest_rate,v.true_interest_rate,v.total_supply_with_interest,v.get_available_withdrawal]);
    if(v.user_supply_shares!=="0")assert.equal(supplierValue(pool,cap,v.user_supply_shares!).amount,v.user_supply_amount);
    else assert.equal(v.user_supply_amount,"0");
  });
}

test("rate curve applies the configured slope on either side and deducts spread once",()=>{
  const curve=getPool(1).curve;
  assert.equal(marginRate(curve,"799999999").borrowApr,"119999999");
  assert.deepEqual(marginRate(curve,"800000000"),{borrowApr:"120000000",supplyApr:"76800000"});
  assert.equal(marginRate(curve,"800000001").borrowApr,"120000005");
  assert.throws(()=>marginRate(curve,"1000000001"));
});
test("share conversion floors the ratio first and rounds positive debt upward",()=>{
  const p=getPool();
  const state={...p,supply:"10",supplyShares:"3",borrow:"4",borrowShares:"3",updatedAt:p.clock};
  const pool={...state,metrics:marginMetrics(state,p.clock)};
  assert.equal(supplierValue(pool,cap,"3").amount,"9");
  assert.equal(debtValue(pool,"1"),"2");
  assert.throws(()=>debtValue(pool,"4"));
  assert.throws(()=>supplierValue(pool,cap,"0"));
  assert.throws(()=>supplierValue(pool,cap,"4"));
});
test("losses cap utilization without hiding a deficit or applying a positive rate to zero supply",()=>{
  const p=getPool(1);
  const m=marginMetrics({...p,supply:"100",borrow:"125",updatedAt:p.clock},p.clock);
  assert.equal(m.utilization,"1000000000");assert.ok(m.impaired);
  assert.equal(m.supplyApr,"1120000000");
  assert.equal(marginMetrics({...p,supply:"0"},p.clock).supplyApr,"0");
  assert.equal(marginMetrics({...p,supply:"0",borrow:"0"},p.clock).utilization,"0");
});
test("withdrawal room is bounded by refill, capacity, vault cash and shares",()=>{
  const p=getPool(),limiter={enabled:true,updatedAt:p.clock-10,available:"3",refillPerMs:"5",capacity:"100"};
  const state={...p,cash:"80",limiter};
  const metrics=marginMetrics(state,p.clock);
  assert.equal(metrics.withdrawalRoom,"53");
  assert.equal(marginMetrics(state,p.clock+100).withdrawalLimit,"100");
  assert.equal(marginMetrics(state,p.clock+100).withdrawalRoom,"80");
  assert.equal(supplierValue({...state,metrics},cap,"1").withdrawalRoom,"1");
  assert.equal(marginMetrics({...state,limiter:{...limiter,enabled:false}},p.clock).withdrawalRoom,"80");
  assert.throws(()=>marginMetrics({...state,limiter:{...limiter,available:"101"}},p.clock));
});
test("future updates, invalid units, arithmetic overflow and unsupported configurations stop valuation",()=>{
  const p=getPool();
  for(const mutation of [{updatedAt:p.clock+1},{supply:"18446744073709551615"},{supply:"1.2"},
      {maxUtilization:"0"},{borrowShares:"0"},{curve:{...p.curve,spread:"1000000001"}}]){
    assert.throws(()=>marginMetrics({...p,...mutation},p.clock));
  }
});

function fields(p:MarginPool) {
  const l=p.limiter;
  return {id:p.id,vault:p.cash,
    state:{total_supply:p.supply,total_borrow:p.borrow,supply_shares:p.supplyShares,
      borrow_shares:p.borrowShares,last_update_timestamp:String(p.updatedAt)},
    positions:{positions:{id:p.table,size:p.entries}},
    config:{margin_pool_config:{rate_limit_enabled:l.enabled,rate_limit_capacity:l.capacity,rate_limit_refill_rate_per_ms:l.refillPerMs,
      min_borrow:p.minBorrow,supply_cap:p.supplyCap,protocol_spread:p.curve.spread,max_utilization_rate:p.maxUtilization},
      interest_config:{base_rate:p.curve.base,base_slope:p.curve.slope,excess_slope:p.curve.excess,optimal_utilization:p.curve.optimal}},
    rate_limiter:{enabled:l.enabled,refill_rate_per_ms:l.refillPerMs,capacity:l.capacity,available:l.available,last_updated_ms:String(l.updatedAt)}};
}
function position(name=cap,shares="123") {
  return {name:{json:name,type:{repr:idType}},
    value:{type:{repr:margin.origin+"::position_manager::Position"},json:{shares}}};
}
test("only exact registered asset, type, decimals, checkpoint and matching withdrawal configuration are accepted",()=>{
  const p=getPool(),obj:MoveObject={id:p.id,type:margin.origin+"::margin_pool::MarginPool<"+SUI+">",
    version:"1",shared:true,fields:fields(p),source:p.source};
  const parse=(o:MoveObject)=>parseMarginPool(o,p.asset,p.clock,p.source);
  assert.deepEqual(parse(obj).metrics,p.metrics);
  assert.throws(()=>parse({...obj,shared:false}));
  assert.throws(()=>parse({...obj,type:obj.type+" "}));
  assert.throws(()=>parse({...obj,source:{...p.source,checkpoint:1}}));
  assert.throws(()=>parse({...obj,fields:{...obj.fields,id:other}}));
  assert.throws(()=>parseMarginPool(obj,{...p.asset,decimals:6},p.clock,p.source));
  const f=fields(p);f.rate_limiter.capacity="1";
  assert.throws(()=>parse({...obj,fields:f}));
});
test("supply reads bind every cap to the exact table and exclude missing and zero entries",()=>{
  const pool=getPool(1);
  const rows=(items:unknown[])=>({address:pool.table,multiGetDynamicFields:items});
  assert.equal(parseSupplyRows(rows([position(),null]),pool,[cap,other])[0]?.shares,"123");
  assert.deepEqual(parseSupplyRows(rows([position(cap,"0")]),pool,[cap]),[]);
  assert.throws(()=>parseSupplyRows(rows([]),pool,[cap]));
  assert.throws(()=>parseSupplyRows(rows([position(other)]),pool,[cap]));
  assert.throws(()=>parseSupplyRows({...rows([null]),address:other},pool,[cap]));
  assert.throws(()=>parseSupplyRows(rows([position(),position()]),pool,[cap,cap]));
  const bad=position();bad.value.type.repr=idType;
  assert.throws(()=>parseSupplyRows(rows([bad]),pool,[cap]));
});

function fixture() {
  const pools=captures.map((_,i)=>getPool(i)), anchor=pools[0]!.source;
  const now=anchor.observedAt!;
  const state={owner,version:8,queries:0,caps:0,displaced:false,partial:false,empty:false};
  const inner=address("0x100",true),table=address("0x101",true);
  const object=(id:string,type:string,json:object)=>({address:id,owner:{__typename:"Shared"},version:1,
    asMoveObject:{contents:{type:{repr:type},json:{id,...json}}}});
  const fetcher:typeof fetch=async(_url,init)=>{
    const {query,variables:vars}=JSON.parse(String(init?.body));
    state.queries++;
    const data:Record<string,unknown>={chainIdentifier:genesis.mainnet,
      checkpoint:{sequenceNumber:anchor.checkpoint,timestamp:new Date(now).toISOString()}};
    if(query.includes("packageVersions"))data.packageVersions={nodes:[{address:margin.published,version:state.version}]};
    else if(query.includes("coinMetadata")) {
      let i=0;
      for(const p of pools)if(query.includes(p.asset.type))data["m"+i++]=p.asset;
    } else if(query.includes("multiGetObjects")){
      data.multiGetObjects=[
        object(margin.registry,margin.origin+"::margin_registry::MarginRegistry",{inner:{id:inner,version:"1"}}),
        object(margin.clock,coinType("0x2::clock::Clock"),{timestamp_ms:String(now)}),
        ...pools.map(p=>object(p.id,margin.origin+"::margin_pool::MarginPool<"+p.asset.type+">",fields(p)))];
    } else if(query.includes("objects(first:32")){
      state.caps++;
      data.address={objects:{nodes:state.empty?[]:[{address:cap,version:1,owner:{__typename:"AddressOwner",address:{address:state.owner}},
        contents:{type:{repr:margin.origin+"::margin_pool::SupplierCap"},json:{id:cap}}}],
        pageInfo:{hasNextPage:state.partial,endCursor:state.partial?"next":null}}};
    } else {
      assert.equal(vars.at,anchor.checkpoint);
      if(query.includes("multiGetDynamicFields")){
        pools.forEach((p,i)=>{data["p"+i]={address:p.table,multiGetDynamicFields:[i===1?position():null]};});
      }else if(vars.id===pools[6]!.table && query.includes("front:dynamicFields")){
        const pool=pools[6]!;
        const nodes=Array.from({length:Number(pool.entries)},(_,i)=>position(
          address("0x"+(10000+i).toString(16),true),i===0?pool.supplyShares:"0"));
        data.address={address:pool.table,front:{nodes,pageInfo:{endCursor:"last",hasNextPage:false}}};
      }else if(vars.id===inner){
        data.address={address:inner,dynamicField:{name:{json:"1",type:{repr:"u64"}},value:{
          type:{repr:margin.origin+"::margin_registry::MarginRegistryInner"},
          json:{registry_id:margin.registry,allowed_versions:{contents:["8"]},margin_pools:{id:table,size:"7"}}}}};
      }else if(vars.id===table){
        data.address={address:table,dynamicFields:{pageInfo:{hasNextPage:false},nodes:pools.map((p,i)=>({
          name:{type:{repr:coinType("0x1::type_name::TypeName")},json:p.asset.type.slice(2)},
          value:{type:{repr:idType},json:state.displaced&&i===1?other:p.id}}))}};
      }else throw Error("Unexpected read");
    }
    return Response.json({data});
  };
  const transport=()=>new Transport({env:{},fetcher},()=>now);
  return {state,fetcher,now,chain:()=>new Chain("mainnet",transport()),testnet:new Chain("testnet",transport())};
}
test("unverified package, displaced registry pool, wrong owner and partial supply reads have distinct outcomes",async()=>{
  const {chain,testnet,state}=fixture();
  await assert.rejects(readMarginPools(testnet),/Mainnet/);
  await assert.rejects(readMarginSupply(testnet,owner),/Mainnet/);
  assert.equal(state.queries,0);
  state.version=9;await assert.rejects(readMarginPools(chain()),/verify DeepBook/);
  state.version=8;state.displaced=true;
  const batch=await readMarginPools(chain());
  assert.equal(batch.items.length,6);assert.ok(batch.partial);
  state.displaced=false;state.owner=other;
  await assert.rejects(readMarginSupply(chain(),owner),/ownership/);
  state.owner=owner;state.partial=true;
  const result=await readMarginSupply(chain(),owner);
  assert.equal(result.items.length,1);assert.equal(result.items[0]?.shares,"123");assert.ok(result.partial);
  state.partial=false;state.empty=true;
  assert.deepEqual((await readMarginSupply(chain(),owner)).items,[]);
});
test("HTTP rejects identity overrides, reuses public pool data and never adds a wallet to public history",async t=>{
  const {state,fetcher,now}=fixture();
  const app=createCitadelServer({env:{},fetcher,liquidityFile:":memory:",clock:()=>now});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const base="http://127.0.0.1:"+socket.port+"/api/liquidity/";
  const post=(body:object,suffix="")=>fetch(base+"margin-supply"+suffix,{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const body={network:"mainnet",owner};
  for(const r of await Promise.all([post({...body,network:"testnet"}),post({...body,cap}),post(body,"?owner="+owner),
    fetch(base+"margin-history?id="+other),fetch(base+"margin-pools?owner="+owner)]))assert.equal(r.status,400);
  assert.equal(state.queries,0);
  const first=await fetch(base+"margin-pools");assert.equal(first.status,200);
  const before=state.queries;assert.equal((await fetch(base+"margin-pools")).status,200);assert.equal(state.queries,before);
  for(let i=0;i<2;i++){
    const result=await post(body);assert.equal(result.status,200);assert.equal(result.headers.get("cache-control"),"no-store");
  }
  assert.equal(state.caps,2);
  const history=await (await fetch(base+"margin-history?id="+getPool(1).id)).text();
  assert.equal(JSON.parse(history).samples.length,1);
  assert.ok(!history.includes(owner)&&!history.includes(cap));
});

test("concentration HTTP only accepts a known market and active checkpoint and discloses no IDs from the table",async t=>{
  const {state,fetcher,now}=fixture();
  const app=createCitadelServer({env:{},fetcher,liquidityFile:":memory:",clock:()=>now});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const p=getPool(6),base="http://127.0.0.1:"+socket.port+"/api/liquidity/";
  const url=base+"margin-concentration?id="+p.id;
  for(const endpoint of [base+"margin-concentration?id="+other,url+"&id="+other,url+"&owner="+owner,
    url+"&table="+p.table,url+"&checkpoint=-1",url+"&checkpoint=1.5",url+"&network=testnet"])
    assert.equal((await fetch(endpoint)).status,400);
  assert.equal((await fetch(url,{method:"POST"})).status,405);
  assert.equal((await fetch(url+"&checkpoint=1")).status,502);
  assert.equal(state.queries,0);
  const r=await fetch(url);
  assert.equal(r.status,200);
  const text=await r.text(),s=JSON.parse(text);
  assert.equal(s.pool,p.id);
  assert.equal(s.entries,Number(p.entries));assert.equal(s.active,1);
  assert.equal(s.observed,p.supplyShares);assert.equal(s.source.checkpoint,p.source.checkpoint);
  for(const value of [p.table,owner,address("0x2710",true),"referral","cursor"])assert.ok(!text.includes(value));
  const calls=state.queries;
  assert.deepEqual(await (await fetch(url+"&checkpoint="+s.source.checkpoint)).json(),s);
  assert.equal(state.queries,calls);
  const history=await (await fetch(base+"margin-history?id="+p.id)).json();
  assert.deepEqual(history.samples,[]);
  for(let i=0;i<15;i++)assert.equal((await fetch(url)).status,200);
  assert.equal((await fetch(url)).status,429);
});
