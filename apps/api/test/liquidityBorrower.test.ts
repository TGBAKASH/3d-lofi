import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { bcs } from "@mysten/sui/bcs";
import { address } from "@citadel/liquidity/money";
import { borrowerShock, borrowerValue, type BorrowerHealth, type MarginAccount, type Two } from "@citadel/liquidity/borrower";
import { decodeBorrower, marginAccount, readBorrower } from "../src/liquidity/borrower.ts";
import { margin } from "../src/liquidity/margin.ts";
import { Chain, type MoveObject } from "../src/liquidity/chain.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";

// Public DEEP/USDC observation, with substituted manager and owner identifiers.
const owner=address("0xa",true),manager=address("0xb",true),pool=address("0xc",true),other=address("0xd",true);
const now=1798485791828;
const assets:MarginAccount["assets"]=[
  {type:margin.pools[2][1],symbol:"DEEP",decimals:6},
  {type:margin.pools[1][1],symbol:"USDC",decimals:6},
];
const account:MarginAccount={owner,id:manager,pool,assets,shares:["0","252994"],debtSide:1};
const n=(v:string|number)=>bcs.U64.serialize(String(v)).toBytes();
const id=(v:string)=>bcs.Address.serialize(v).toBytes();
const row=(...data:Uint8Array[])=>({returnValues:data.map(bcs=>({bcs}))});
const registry=(...keys:string[])=>row(bcs.vector(bcs.Address).serialize(keys).toBytes());
function readings() {
  return [registry(manager),row(n(now)),row(id(owner)),row(id(pool)),row(n(0),n(252994)),
    row(id(margin.pools[2][0]),id(margin.pools[1][0])),row(n(1100000000)),
    row(n(419704),n(486830)),row(n(0),n(269368)),row(n(1821897924)),
    row(id(manager),id(pool),n(1821897924),n(419704),n(486830),n(0),n(269368),
      n(936176),Uint8Array.of(8),n(99977582),Uint8Array.of(8),n(0),n(0),n(0))];
}
const source={label:"Chain",quality:"chain" as const,fetchedAt:now,observedAt:now,expiresAt:now+60_000,checkpoint:1};
function object():MoveObject {
  return {id:manager,version:"1",shared:true,source,
    type:margin.origin+"::margin_manager::MarginManager<"+assets.map(t=>t.type).join(",")+">",
    fields:{id:manager,owner,deepbook_pool:pool,balance_manager:{owner:manager},
      margin_pool_id:margin.pools[1][0],borrowed_base_shares:"0",borrowed_quote_shares:"252994"}};
}

test("the independent DEEP/USDC conversion agrees with the validating Move ratio and the priced account state",()=>{
  const h=decodeBorrower(readings(),account,true,now);
  assert.deepEqual(h.debts,["0","269368"]);
  assert.equal(h.valuation?.ratio,"1821897924");
  const v=borrowerShock(account,h,0);
  assert.equal(v.ratio,h.valuation!.ratio);
  assert.equal(v.distance,"721897924");
  assert.equal(v.assetsUsd,"0.490651");
  assert.equal(v.debtUsd,"0.269308");
  assert.equal(v.below,false);
  assert.ok(BigInt(borrowerShock(account,h,-10).ratio)<BigInt(v.ratio));
  assert.throws(()=>borrowerShock(account,h,101));
});
test("liquidation is strict below the threshold, with sensitivity in the correct direction for both debt sides",()=>{
  const prices:Two<{raw:string;decimals:number}>=[{raw:"100000000",decimals:8},{raw:"100000000",decimals:8}];
  const h:BorrowerHealth={manager,balances:["1100000","0"],debts:["0","1000000"],threshold:"1100000000",
    source,valuation:{prices,ratio:"1100000000"}};
  const at=borrowerValue(account,h,prices);
  assert.ok(at.atLimit);assert.equal(at.below,false);
  assert.equal(borrowerShock(account,h,-1).below,true);
  assert.equal(borrowerShock(account,h,1).below,false);
  const reversed={...account,debtSide:0 as const,shares:["1","0"] as Two<string>};
  const reverseHealth={...h,balances:["0","1100000"] as Two<string>,debts:["1000000","0"] as Two<string>};
  assert.equal(borrowerShock(reversed,reverseHealth,1).below,true);
  assert.equal(borrowerShock(reversed,reverseHealth,-1).below,false);
  assert.ok(borrowerValue(account,{...h,balances:["0","1000000000"]},prices).capped);
  assert.throws(()=>borrowerValue(account,{...h,debts:["0","0"]},prices));
  assert.throws(()=>borrowerValue(account,h,[prices[0],{raw:"0",decimals:8}]));
});
test("missing price evidence can only produce unpriced balances and a debt-free account has no risk ratio",()=>{
  const rows=readings();
  const off=decodeBorrower(rows.slice(0,9),account,false,now);
  assert.equal(off.valuation,undefined);
  assert.throws(()=>borrowerShock(account,off,0));
  assert.throws(()=>decodeBorrower(rows.slice(0,9),account,true,now));
  rows[4]=row(n(0),n(0));
  const empty=decodeBorrower(rows.slice(0,8),{...account,debtSide:null,shares:["0","0"]},false,now);
  assert.equal(empty.valuation,undefined);
  assert.deepEqual(empty.debts,["0","0"]);
});
test("registration, ownership, pool, debt, time and oracle inconsistencies suppress the result",()=>{
  const bad:[number,ReturnType<typeof row>][]=[
    [0,registry(other)],[0,registry(manager,manager)],[0,row(Uint8Array.of(1,0))],
    [1,row(n(now-30_000))],[1,row(n(now+15_001))],[2,row(id(other))],[3,row(id(other))],
    [4,row(n(1),n(0))],[5,row(id(other),id(margin.pools[1][0]))],[6,row(n(0))],
    [7,row(n(0),n(0))],[8,row(n(0),n(0))],[8,row(n(1),n(1))],
    [9,row(n(1821897923))],[9,row(Uint8Array.of(1))],
  ];
  for(const [i,value] of bad) {
    const rows=readings();rows[i]=value;
    assert.throws(()=>decodeBorrower(rows,account,true,now));
  }
  for(const [i,value] of [[0,id(other)],[1,id(other)],[2,n(1)],[3,n(0)],[6,n(1)],[7,n(900000)],[8,Uint8Array.of(30)]] as const) {
    const rows=readings();rows[10]!.returnValues[i]!.bcs=value;
    assert.throws(()=>decodeBorrower(rows,account,true,now));
  }
});
test("a shared manager needs the matching owner, debt pool and one debt side at most",()=>{
  const tokens=new Map(assets.map(t=>[t.type,t]));
  const obj=object();
  assert.deepEqual(marginAccount(obj,owner,tokens),account);
  for(const change of [{owner:other},{balance_manager:{owner:other}},{margin_pool_id:other},{borrowed_base_shares:"1"},
    {borrowed_quote_shares:"0"},{deepbook_pool:"0x22"}])
    assert.throws(()=>marginAccount({...obj,fields:{...obj.fields,...change}},owner,tokens));
  assert.throws(()=>marginAccount({...obj,shared:false},owner,tokens));
  assert.throws(()=>marginAccount(obj,owner,new Map()));
});

test("only a failed priced read can fall back to unpriced quantities, with no automatic resubmission",async t=>{
  const http=new Transport({env:{},fetcher:async()=>{throw Error("unexpected internet request");}},()=>now);
  await assert.rejects(readBorrower(new Chain("testnet",http),owner));
  const chain=new Chain("mainnet",http);
  const calls:string[][]=[];
  let malformed=false;
  t.mock.method(chain,"grpc",async()=>({client:{simulateTransaction:async({transaction,checksEnabled}:{
    transaction:{getData:()=>{commands:{MoveCall:{function:string}}[]}};checksEnabled:boolean})=>{
    assert.ok(checksEnabled);
    const cmds=transaction.getData().commands.map(c=>c.MoveCall.function);calls.push(cmds);
    if(cmds.includes("risk_ratio")&&!malformed)return {$kind:"FailedTransaction"};
    const rows=readings();if(malformed)rows[9]=row(n(1));
    return {$kind:"Transaction",Transaction:{status:{success:true}},commandResults:rows.slice(0,cmds.length)};
  }}}));
  t.mock.method(chain,"deployment",async()=>({version:8,published:margin.published}));
  t.mock.method(chain,"objects",async()=>new Map([[manager,object()]]));
  t.mock.method(chain,"tokens",async()=>new Map(assets.map(t=>[t.type,t])));
  const d=await readBorrower(chain,owner,manager);
  assert.equal(d.health?.valuation,undefined);
  assert.deepEqual(d.health?.debts,["0","269368"]);
  assert.deepEqual(calls.map(a=>a.length),[2,11,9]);
  assert.deepEqual(calls[1]?.slice(-2),["risk_ratio","manager_state"]);
  assert.ok(!calls[2]?.includes("manager_state"));
  malformed=true;
  await assert.rejects(readBorrower(chain,owner,manager));
  assert.deepEqual(calls.slice(3).map(a=>a.length),[2,11]);
  await assert.rejects(readBorrower(chain,owner,other));
});
test("HTTP borrower requests reject Testnet, query parameters, object overrides and extra inputs before provider access",async t=>{
  let upstream=0;
  const app=createCitadelServer({env:{},liquidityFile:":memory:",fetcher:async()=>{upstream++;throw Error("unexpected call");}});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const location=app.address();assert.ok(location&&typeof location!=="string");
  const url="http://127.0.0.1:"+location.port+"/api/liquidity/margin-accounts";
  const body={network:"mainnet",owner,manager};
  const post=(data:object,suffix="")=>fetch(url+suffix,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)});
  for(const result of await Promise.all([post({...body,network:"testnet"}),post({...body,manager:"0x1"}),
    post({...body,oracle:other}),post({...body,owner:null}),post(body,"?owner="+owner)]))assert.equal(result.status,400);
  assert.equal(upstream,0);
});
