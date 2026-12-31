import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { concentration, scanLimit, type SupplierSnapshot } from "@citadel/liquidity/concentration";
import { marginMetrics, type MarginPool } from "@citadel/liquidity/margin";
import { address, coinType } from "@citadel/liquidity/money";
import { genesis, source } from "@citadel/liquidity/model";
import { Chain } from "../src/liquidity/chain.ts";
import { SupplierReader } from "../src/liquidity/concentration.ts";
import { margin } from "../src/liquidity/margin.ts";
import { Transport } from "../src/liquidity/transport.ts";

const raw=JSON.parse(readFileSync(new URL("./fixtures/deepbook-margin.json",import.meta.url),"utf8"))[0].input;
const clock=raw.clock,checkpoint=101;
const cap=(n:number)=>address("0x"+(1000+n).toString(16),true);
const row=(index:number)=>({name:{json:cap(index),type:{repr:coinType("0x2::object::ID")}},
  value:{type:{repr:margin.origin+"::position_manager::Position"},json:{shares:String(index%10)}}});
const sum=(n:number)=>Math.floor(n/10)*45+(n%10)*((n%10)-1)/2;
function setup(length:number,net:"mainnet"|"testnet"="mainnet") {
  const pool:MarginPool={...raw,entries:String(length),supplyShares:String(sum(length)),
    metrics:marginMetrics(raw,clock),source:source("DeepBook","chain",clock,120_000,clock,checkpoint)};
  const state={time:clock,calls:0,mode:"",failedAt:0,checkpoint};
  const fetcher:typeof fetch=async(_,init)=>{
    const {variables:v,query:q}=JSON.parse(String(init?.body));
    assert.equal(v.at,checkpoint);assert.equal(v.id,pool.table);
    assert.match(q,/atCheckpoint:\$at/);
    state.calls++;
    const start=v.after?Number(v.after.slice(1))+1:0;
    const end=v.before?Number(v.before.slice(1)):length;
    const page=(offset:number,count:number)=>({
      nodes:Array.from({length:count},(_,i)=>row(offset+i)),
      pageInfo:{startCursor:"c"+offset,endCursor:"c"+(offset+count-1),hasNextPage:offset+count<length,hasPreviousPage:offset>0}
    });
    const front=page(start,Number(q.match(/first:(\d+)/)[1]));
    const n=Number(q.match(/last:(\d+)/)?.[1]??0);
    const back=page(end-n,n);
    if(!state.failedAt||state.failedAt===state.calls)switch(state.mode) {
      case "duplicate":back.nodes[0]=front.nodes[0]!;break;
      case "repeat":if(v.after)front.pageInfo.endCursor=v.after;break;
      case "overlap":if(v.after)front.nodes[0]=row(0);break;
      case "missing":front.nodes.pop();break;
      case "wrong type":front.nodes[0]!.value.type.repr="u64";break;
      case "negative":front.nodes[0]!.value.json.shares="-1";break;
      case "page flag":front.pageInfo.hasNextPage=false;break;
      case "cursor":front.pageInfo.endCursor="";break;
      case "bridge":if(!q.includes("front:"))front.nodes[0]=row(0);break;
      case "expired":state.time+=120000;break;
    }
    const data={chainIdentifier:genesis.mainnet,checkpoint:{sequenceNumber:state.checkpoint,timestamp:new Date(state.time).toISOString()},
      address:{address:state.mode==="parent"?cap(8):pool.table,front,back,dynamicFields:front}};
    return Response.json({data});
  };
  const chain=new Chain(net,new Transport({env:{},fetcher},()=>state.time));
  const reader=new SupplierReader(chain,async()=>({items:[pool],warnings:[]}));
  const read=(at?:number)=>reader.read(pool.id,at);
  return {pool,state,reader,read};
}

test("paired scans cover both ends, odd page boundaries, empty tables, and one pinned checkpoint",async t=>{
  for(const size of [0,1,2,49,50,51,99,100,101,150,161,399,400,401,813]){
    const {state,reader,read}=setup(size);
    t.after(()=>reader.close());
    let s:SupplierSnapshot=await read();
    while(concentration(s).more)s=await read(checkpoint);
    assert.equal(s.scanned,size);
    assert.equal(s.active,size-Math.ceil(size/10));
    assert.equal(s.observed,String(sum(size)));
    assert.deepEqual(s.largest,Array.from({length:size},(_,i)=>i%10).filter(Boolean).sort((a,b)=>b-a).slice(0,5).map(String));
    assert.equal(state.calls,Math.ceil(size/100)+Number(size>50));
    assert.deepEqual(await read(),s);
    assert.equal(state.calls,Math.ceil(size/100)+Number(size>50));
    assert.ok(!JSON.stringify(s).includes(cap(0)));
  }
});

test("overlapping, truncated, misidentified, missing, late and disconnected pages fail closed",async t=>{
  for(const mode of ["duplicate","repeat","overlap","missing","wrong type","negative","page flag","cursor","bridge","expired","parent"]){
    const {state,reader,read}=setup(201);t.after(()=>reader.close());
    state.mode=mode;
    await assert.rejects(read(),mode);
  }
  for(const difference of [-1,1]){
    const {pool,reader,read}=setup(101);t.after(()=>reader.close());
    pool.supplyShares=String(Number(pool.supplyShares)+difference);
    await assert.rejects(read());
  }
  const {reader,read,state}=setup(51);t.after(()=>reader.close());
  state.checkpoint=100;
  await assert.rejects(read());
});

test("a failed batch does not advance progress and a mismatched continuation cannot replace the snapshot",async t=>{
  const {state,reader,read}=setup(803);t.after(()=>reader.close());
  await assert.rejects(read(checkpoint));
  const [first,same]=await Promise.all([read(),read()]);
  assert.deepEqual(first,same);
  assert.equal(state.calls,4);assert.equal(first.scanned,400);
  await assert.rejects(read(105));
  state.failedAt=6;state.mode="negative";
  await assert.rejects(read(checkpoint));
  state.time+=5001;
  const next=await read(checkpoint);
  assert.equal(first.scanned,400);assert.equal(next.scanned,800);
  assert.equal(next.observed,String(sum(803)-3));
  const final=await read(checkpoint);
  assert.equal(final.scanned,803);
  assert.equal(final.observed,String(sum(803)));
  state.time=clock+120000;
  await assert.rejects(read(checkpoint),/expired/);
});

test("unknown pools, other networks and stale anchors cannot start a scan",async t=>{
  const other=setup(1,"testnet"),main=setup(10);
  t.after(()=>{other.reader.close();main.reader.close();});
  await assert.rejects(other.read());
  await assert.rejects(main.reader.read(cap(1)));
  main.state.time+=120000;
  await assert.rejects(main.read());
  assert.equal(other.state.calls+main.state.calls,0);
});

test("the bounded reader stops with explicit coverage when a table grows above 6400 entries",async t=>{
  const {state,reader,read}=setup(scanLimit+103);t.after(()=>reader.close());
  let s=await read();
  while(concentration(s).more)s=await read(checkpoint);
  assert.equal(s.scanned,scanLimit);
  assert.equal(state.calls,64);
  assert.ok(!concentration(s).complete);
  assert.ok(BigInt(s.observed)<BigInt(s.total));
  assert.deepEqual(await read(),s);
});
