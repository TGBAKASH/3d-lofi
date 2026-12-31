import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { suilendMarket, suilendReserves } from "@citadel/liquidity/lendingMarkets";
import { genesis } from "@citadel/liquidity/model";
import { address, coinType } from "@citadel/liquidity/money";
import { reserveMetrics, reserveRates } from "@citadel/liquidity/suilend";
import { Chain } from "../src/liquidity/chain.ts";
import { parseReserveState, readReserves } from "../src/liquidity/suilend.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";

interface Fixture {
  at:number;
  clock:string;
  source:{checkpoint:number;observedAt:number};
  rows:{row:Record<string,unknown>;expected:Record<string,string>}[];
  rates:{digest:string;reserve_id:string;borrowed_amount:string;supply_amount:string;borrow_apr:string;supply_apr:string}[];
}
const fixture:Fixture=JSON.parse(readFileSync(new URL("./fixtures/suilend-reserves.json",import.meta.url),"utf8"));
const wad=10n**18n;
const state=parseReserveState(fixture.rows[0]!.row);
for(const {row,expected:e} of fixture.rows){
  test("reproduces the unsigned Suilend interest update for "+String(row.coin_type).split("::").at(-1),()=>{
    const r=parseReserveState(row),m=reserveMetrics(r,fixture.at);
    assert.deepEqual([e.market,e.coin,e.reserve,e.cash,e.shares],[suilendMarket,row.coin_type,row.id,r.cash,r.shares]);
    assert.deepEqual([m.accruedRate,m.accruedDebtWad,m.accruedFeesWad,m.interestWad,m.spreadWad],
      [e.cumulativeRate,e.debt,e.fees,e.interest,e.spread]);
    assert.equal(BigInt(m.interestWad)-BigInt(m.spreadWad),BigInt(e.earned!));
    const net=BigInt(e.cash!)*wad+BigInt(e.debt!)-BigInt(e.fees!);
    assert.equal(BigInt(m.accruedSupplyWad),net);
    assert.equal(BigInt(m.shareRatio),net/BigInt(e.shares!));
  });
}

test("reproduces both rates from three published Suilend reserve events",()=>{
  assert.equal(fixture.rates.length,3);
  for(const e of fixture.rates){
    const {curve}=parseReserveState(fixture.rows.find(r=>r.row.id===e.reserve_id)!.row);
    const util=BigInt(e.borrowed_amount)*wad/BigInt(e.supply_amount);
    assert.deepEqual(reserveRates(curve,String(util)),{borrowApr:e.borrow_apr,supplyApr:e.supply_apr},e.digest);
  }
});

test("curve interpolation preserves endpoints, spread order, exact knots and a zero-balance reserve",()=>{
  const curve={utilizationPct:[0,50,100],borrowBps:["100","300","1000"],spreadBps:"2000"};
  for(const [percent,bps] of [[0,100],[25,200],[50,300],[75,650],[100,1000]] as const){
    const u=BigInt(percent)*wad/100n,apr=BigInt(bps)*wad/10_000n;
    assert.deepEqual(reserveRates(curve,String(u)),{borrowApr:String(apr),supplyApr:String(apr*8n/10n*u/wad)});
  }
  const at=state.updatedSeconds*1000;
  const m=reserveMetrics({...state,debtWad:"0",cash:"0",shares:"0",feesWad:"0"},at);
  assert.deepEqual([m.shareRatio,m.utilization,m.interestWad,m.supplyApr],[String(wad),"0","0","0"]);
  assert.equal(reserveMetrics(state,at+999).interestWad,"0");
  assert.ok(BigInt(reserveMetrics(state,at+1000).interestWad)>0n);
});

test("malformed curves, negative net cash, future updates and Move overflows fail closed",()=>{
  for(const curve of [{utilizationPct:[0,75,75,100]},{utilizationPct:[0,75,85,99]},{borrowBps:["1","2"]},
    {borrowBps:["1","2","3","2"]},{spreadBps:"10001"}]){
    assert.throws(()=>reserveRates({...state.curve,...curve},"0"));
  }
  for(const bad of [{cash:"0"},{shares:"0"},{debtWad:String((1n<<256n)-1n)},{cumulativeRate:"0"},
    {updatedSeconds:Math.floor(fixture.at/1000)+1}])assert.throws(()=>reserveMetrics({...state,...bad},fixture.at));
  assert.throws(()=>reserveRates(state.curve,String(wad+1n)));
  const row=fixture.rows[0]!.row;
  assert.throws(()=>parseReserveState({...row,config:{element:{interest_rate_utils:"!AA==",interest_rate_aprs:["1","2"],spread_fee_bps:"0"}}}));
});

function provider(){
  const origin="0xf95b06141ed4a174f239417323bde3f209b972f5930d8521ea38a52aff3a6ddf";
  const published="0x7ca142c84da788380c3d96f6fa4684ed597c53e2a47f3715635e3999d11dfb82";
  const type=origin+"::lending_market::LendingMarket<"+origin+"::suilend::MAIN_POOL>";
  const rows:Record<string,unknown>[]=Array.from({length:46},(_,i)=>({id:address("0x"+(100+i).toString(16),true)}));
  for(const {row} of fixture.rows)rows[Number(row.array_index)]=structuredClone(row);
  const state={version:27,inner:"9",clock:fixture.clock,now:fixture.source.observedAt,type,shared:true,requests:0,wrongDecimals:false};
  function obj(id:string,type:string,fields:object) {
    return {address:id,version:1,owner:{__typename:state.shared?"Shared":"Immutable"},
      asMoveObject:{contents:{type:{repr:type},json:{id,...fields}}}};
  }
  const fetcher:typeof fetch=async(_url,init)=>{
    state.requests++;
    const {query}=JSON.parse(String(init?.body)) as {query:string};
    const data:Record<string,unknown>={chainIdentifier:genesis.mainnet,checkpoint:{sequenceNumber:fixture.source.checkpoint,
      timestamp:new Date(fixture.source.observedAt).toISOString()}};
    if(query.includes("packageVersions"))data.packageVersions={nodes:[{address:published,version:state.version}]};
    else if(query.includes("multiGetObjects"))data.multiGetObjects=[
      obj(suilendMarket,state.type,{version:state.inner,reserves:rows}),
      obj(address("0x6",true),coinType("0x2::clock::Clock"),{timestamp_ms:state.clock})];
    else if(query.includes("coinMetadata")){
      let i=0;
      for(const p of suilendReserves)if(query.includes(p.type))data["m"+i++]={
        decimals:state.wrongDecimals&&p.index===7?9:p.decimals,symbol:p.type.split("::").at(-1)};
    }else throw Error("Unexpected read");
    return Response.json({data});
  };
  const clock=()=>state.now;
  const chain=(net:"testnet"|"mainnet"="mainnet")=>new Chain(net,new Transport({env:{},fetcher},clock));
  return {fetcher,state,rows,clock,chain};
}

test("network, package, market identity and version, chain clock and duplicate reserves are mandatory",async()=>{
  const {chain,state,rows}=provider();
  await assert.rejects(readReserves(chain("testnet")),/Mainnet/);
  assert.equal(state.requests,0);
  const first={...state};
  for(const bad of [{version:28},{inner:"10"},{shared:false},{type:state.type+"x"},
    {clock:String(state.now-16_000)},{now:state.now+121_000}]){
    Object.assign(state,first,bad);
    await assert.rejects(readReserves(chain()));
  }
  Object.assign(state,first);
  rows[1]!.coin_type=rows[0]!.coin_type;
  await assert.rejects(readReserves(chain()));
  delete rows[1]!.coin_type;
  rows[1]!.id=rows[0]!.id;
  await assert.rejects(readReserves(chain()));
});

test("only the exact coin, mint, reserve, index and market are eligible for comparison",async()=>{
  const {chain,state,rows}=provider();
  const full=await readReserves(chain());
  assert.equal(full.total,46);assert.equal(full.items.length,7);assert.equal(full.partial,false);
  assert.deepEqual(full.items.map(p=>p.id),suilendReserves.map(p=>p.id));
  const usdc=rows[7]!;
  for(const bad of [{coin_type:"0x2::usdc::USDC"},{mint_decimals:8},{array_index:"8"},{lending_market_id:rows[1]!.id},
    {id:address("0x77a",true)},{config:null},{}]){
    rows[7]={...usdc,...bad};
    state.wrongDecimals=!Object.keys(bad).length;
    const result=await readReserves(chain());
    assert.equal(result.items.length,6);assert.ok(result.partial);assert.equal(result.warnings.length,1);
    assert.ok(!result.items.some(p=>p.index===7));
  }
});

test("public reserves reject input overrides, cache one snapshot and advertise no operations",async t=>{
  const {state,fetcher,clock}=provider();
  const app=createCitadelServer({env:{},fetcher,clock,liquidityFile:":memory:"});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const base="http://127.0.0.1:"+socket.port+"/api/liquidity/";
  const url=base+"suilend-reserves";
  assert.equal((await fetch(url+"?owner=1")).status,400);
  assert.equal((await fetch(url+"?network=testnet")).status,400);
  assert.equal((await fetch(url,{method:"POST"})).status,405);
  assert.equal(state.requests,0);
  const first=await fetch(url);
  assert.equal(first.status,200);assert.equal(first.headers.get("cache-control"),"no-store");
  const data=await first.json(),before=state.requests;
  state.now+=29_999;
  assert.deepEqual(await (await fetch(url)).json(),data);
  assert.equal(state.requests,before);
  state.now+=1;assert.equal((await fetch(url)).status,200);assert.ok(state.requests>before);
  const status=await (await fetch(base+"status")).json() as {sources:{protocol:string;operations:object}[]};
  assert.deepEqual(status.sources.find(s=>s.protocol==="suilend")?.operations,{});
});
