import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { ClmmPoolUtil, TickMath } from "@cetusprotocol/common-sdk";
import { D, DAY, Q64, SUI, USDC } from "@citadel/liquidity/money";
import { portfolio } from "@citadel/liquidity/portfolio";
import { rangeState, underlying } from "@citadel/liquidity/range";
import { stale } from "@citadel/liquidity/model";
import { captured, samplePosition } from "./liquidityFixtures.ts";
import { cetus, decodeShape, publicFallback, sqrtAt, turbos, turbosListing, cetusListing } from "../src/liquidity/pools.ts";
import { decodeClaims, directPosition } from "../src/liquidity/positions.ts";
import { foldDepth, joinCandles } from "../src/liquidity/details.ts";
import { vaultPosition } from "../src/liquidity/vaults.ts";
import { aftermath } from "../src/liquidity/aftermath.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";

const {raw,detail,vault}=captured;
const owner=raw.cetus.nft.owner!;
test("Mainnet Cetus NFT and Turbos dynamic child resolve to the recorded coin quantities",()=>{
  const c=samplePosition("cetus"),t=samplePosition("turbos"),tn=samplePosition("test");
  assert.deepEqual(c.holdings.map(h=>h.raw),["0","55016601"]);
  assert.deepEqual(t.holdings.map(h=>h.raw),["5790791953","0"]);
  assert.equal(t.reference,raw.turbos.nft.fields.position_id);
  assert.equal(t.incentives?.length,3);
  assert.deepEqual(tn.holdings.map(h=>h.raw),["980002297375143","9701999"]);
  assert.equal(tn.network,"testnet");
  assert.equal(tn.value,undefined);
  assert.equal(c.value,new D("0.055016601").mul(c.pool.b.usd!).toFixed());
  assert.equal(c.pool.feePpm,2500);
  assert.equal(t.pool.feePpm,3000);
  assert.equal(t.pool.protocolSharePpm,300000);
});
test("reject a mismatched owner, network, child, pool, coin type, fee or spacing",()=>{
  const c=samplePosition("cetus"),t=samplePosition("turbos");
  const {nft}=raw.cetus;
  assert.throws(()=>directPosition(t.id,nft,c.pool),/owner/);
  assert.throws(()=>directPosition(owner,nft,{...c.pool,network:"testnet"}),/type/);
  assert.throws(()=>directPosition(owner,nft,{...c.pool,id:t.pool.id}),/pair/);
  assert.throws(()=>directPosition(owner,nft,{...c.pool,b:t.pool.a}),/pair/);
  assert.throws(()=>directPosition(owner,nft,{...c.pool,spacing:71}),/Misaligned/);
  assert.throws(()=>directPosition(owner,raw.turbos.nft,t.pool,{...raw.turbos.child,id:c.id}),/identity/);
  assert.throws(()=>directPosition(owner,raw.turbos.nft,{...t.pool,feePpm:4},raw.turbos.child),/identity/);
  assert.throws(()=>decodeShape({...raw.cetus.pool,shared:false},"cetus",cetus.mainnet.clmm_pool.package_id),/shared/);
  assert.throws(()=>decodeShape(raw.turbos.pool,"turbos",turbos.published),/type/);
  assert.throws(()=>decodeShape({...raw.cetus.pool,fields:{...raw.cetus.pool.fields,current_sqrt_price:"2"}},"cetus",cetus.mainnet.clmm_pool.package_id),/disagree/);
});
test("real unsigned fetcher BCS events are attributed by origin, position and reward slot",()=>{
  const c=samplePosition("cetus");
  const events=raw.cetus.events!.map(e=>({...e,bcs:Buffer.from(e.bcs,"base64")}));
  const claims=decodeClaims("mainnet",[c],events).get(c.id)!;
  assert.deepEqual(claims.fees?.map(h=>h.raw),["13374","5851172"]);
  assert.deepEqual(claims.incentives?.map(h=>h.raw),["9395652","1401076"]);
  assert.deepEqual(decodeClaims("testnet",[c],events).get(c.id),{});
  assert.throws(()=>decodeClaims("mainnet",[c],events.concat(events)),/Duplicate/);
  assert.throws(()=>decodeClaims("mainnet",[{...c,id:vault.id}],events),/Unrelated/);
  const p=portfolio([{...c,...claims},{...c,...claims},samplePosition("turbos")]);
  assert.equal(p.positions.length,2);assert.equal(p.fees.length,3);
  assert.equal(p.fees.find(h=>h.token.type===USDC)?.raw,"13374");
  assert.equal(p.rewards.find(h=>h.token.type===SUI)?.raw,"1401076");
  assert.equal(p.priced,2);
  assert.throws(()=>portfolio([c,{...c,owner:vault.id,id:vault.id}]),/wallet/);
  assert.throws(()=>portfolio([c,samplePosition("test")]),/wallet/);
  assert.equal(portfolio([]).value,undefined);
  assert.equal(portfolio([{...c,value:undefined}]).unpriced,1);
});
test("managed share floor includes the recorded wrapped liquidity, excludes direct claims",()=>{
  const v=vaultPosition(owner,vault,"7839357550",vault.source);
  assert.equal(v.kind,"vault");
  assert.equal(v.range.liquidity,"49369002120");
  assert.deepEqual(v.holdings.map(h=>h.raw),["14303501","56446357"]);
  assert.equal(v.fees,undefined);
  assert.throws(()=>vaultPosition(owner,vault,"0",vault.source));
  assert.throws(()=>vaultPosition(owner,vault,String(BigInt(vault.supply)+1n),vault.source));
});
test("Q64.64 composition agrees with the official SDK on both sides and every boundary",()=>{
  const tick=TickMath.tickIndexToSqrtPriceX64.bind(TickMath);
  for(const center of [-97000,-40,0,59000,158000])for(const offset of [-1001,-1000,-500,-1,0,1,500,1000,1001]){
    const l=tick(-14535), x=tick(center+offset), min=tick(center-1000),max=tick(center+1000);
    const sdk=ClmmPoolUtil.getCoinAmountFromLiquidity(l,x,min,max,false);
    const [a,b]=underlying(BigInt(l.toString()),BigInt(x.toString()),sqrtAt(center-1000),sqrtAt(center+1000));
    assert.equal(String(a),sdk.coin_amount_a);assert.equal(String(b),sdk.coin_amount_b);
  }
  const check=(tick:number)=>rangeState({...detail.pool,tick},0,60,"5",sqrtAt).active;
  assert.deepEqual([-1,0,59,60].map(check),[false,true,true,false]);
  assert.deepEqual(underlying(60n,Q64,Q64/2n,2n*Q64),[30n,30n]);
  assert.deepEqual(underlying(60n,Q64*4n,Q64/2n,2n*Q64),[0n,90n]);
});
test("crossing a tick adds net to the right and subtracts it to the left",()=>{
  const p={...detail.pool,tick:-2,spacing:10,liquidity:"200"};
  assert.deepEqual(foldDepth(p,new Map([[-10,30n],[0,-45n]]),[-20,-10,0]).map(b=>b.liquidity),["170","200","155"]);
  assert.throws(()=>foldDepth(p,new Map([[0,-201n]]),[-10,0]));
});
test("pair orientation, different volume denomination, missing data and incomplete candles",()=>{
  const now=Date.UTC(2026,11,28,0,11);
  const make=(vol:number,n=170)=>({meta:{base:{address:SUI},quote:{address:USDC}},data:{attributes:{
    ohlcv_list:Array.from({length:n},(_,i)=>[(Date.UTC(2026,11,28)-i*DAY/24)/1000,1,2,1,2,vol])}}});
  const full=joinCandles(detail.pool,make(1000),make(7),"hour",now);
  assert.equal(full.candles.length,168);
  assert.equal(full.candles[0]?.price,"0.5");assert.equal(full.volume7d,"1176");
  assert.equal(joinCandles(detail.pool,make(4),make(8,168),"hour",now).volume7d,undefined);
  assert.equal(joinCandles(detail.pool,make(3),undefined,"hour",now).candles[0]?.volumeUsd,undefined);
  assert.throws(()=>joinCandles(samplePosition("test").pool,make(3),undefined,"hour",now),/mismatch/);
});
test("catalog validation and stale fallback preserve original provenance",()=>{
  const {pool}=detail;
  const entry={address:pool.id,coin_a_address:USDC,coin_b_address:SUI,vol_in_usd_24h:"123456789.123456789"};
  const listing=cetusListing(entry,pool.source);
  assert.equal(listing.volume24,"123456789.123456789");
  const f=publicFallback({items:[pool],warnings:[]},"offline");
  assert.equal(stale(f.items[0]!.source,pool.source.fetchedAt),true);
  assert.equal(f.items[0]!.source.observedAt,pool.source.observedAt);
  assert.throws(()=>turbosListing({attributes:entry,relationships:{dex:{data:{id:"wrong"}}}},pool.source),/DEX/);
});
test("Aftermath exact input, separate mark impact and decimal-safe slippage floor",async()=>{
  const {a,b}=detail.pool;
  const coinIn={amount:"1000000n",type:a.type},coinOut={amount:"1843081n",type:b.type};
  const route={coinIn,coinOut,paths:[{protocolName:"Cetus"}]};
  let output:unknown={coinIn,coinOut,routes:[route]};
  const adapter=aftermath(new Transport({env:{},fetcher:async()=>Response.json(output)}));
  const q=await adapter.quote(a,b,"1000000",51);
  assert.equal(q.floor.raw,"1833681");
  assert.equal(q.to.units,"0.001843081");
  await assert.rejects(adapter.quote(a,b,"1000001",10),/amount/);
  await assert.rejects(adapter.quote(a,b,"1000000",301));
  output={coinIn,coinOut:{...coinOut,type:a.type},routes:[route]};
  await assert.rejects(adapter.quote(a,b,"1000000",0),/assets/);
});
test("HTTP network, pagination, ownership fields, API isolation and provider errors",async()=>{
  const server=createCitadelServer({env:{},liquidityFile:":memory:",fetcher:async()=>{throw Error("should stay private");}});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const location=server.address();assert(location&&typeof location!=="string");
  const read=(url:string,body?:object)=>fetch("http://127.0.0.1:"+location.port+"/api/liquidity/"+url,body?{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{});
  try{
    for(const u of ["pools?protocol=no","pools?protocol=cetus&page=-1","pools?protocol=cetus&page=0&page=0",
      "pool?protocol=cetus&id=0x1","history?protocol=turbos&id="+vault.id+"&days=0"])assert.equal((await read(u)).status,400);
    for(const body of [{owner,protocol:"turbos",network:"testnet"},{owner,protocol:"vaults",network:"testnet"},
      {owner,protocol:"test",network:"mainnet"},{owner,protocol:"cetus",network:"mainnet",secret:"none"}])
      assert.equal((await read("positions",body)).status,400);
    assert.equal((await read("positions")).status,405);
    const bad=await read("pools?protocol=cetus");
    assert.equal(bad.status,502);assert.doesNotMatch(await bad.text(),/should stay private/);
    const r=await read("status");assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");
  }finally{server.close();}
});
