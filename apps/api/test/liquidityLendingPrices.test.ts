import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { lendingPriceMarkets, lendingPriceStudy, utcDay, type PriceMarket } from "@citadel/liquidity/lendingPrices";
import { DAY, SUI } from "@citadel/liquidity/money";
import { parseLendingPrices, readLendingPrices } from "../src/liquidity/lendingPrices.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { createCitadelServer } from "../src/server.ts";

const now=Date.UTC(2026,11,29,23,59),end=utcDay(now);
const sui=lendingPriceMarkets[0]!,usdc=lendingPriceMarkets[1]!;
const type=(v:string)=>v===SUI?"0x2::sui::SUI":v;
function response(pin:PriceMarket=sui){
  const rows=Array.from({length:32},(_,i)=>[(end-DAY*i)/1000,"1","2","0.1","0.555501","240563.64"]);
  return {meta:{base:{address:type(pin.coin)},quote:{address:type(pin.counter)}},
    data:{type:"ohlcv_request_response",attributes:{ohlcv_list:rows}}};
}
test("exact base and quote requests only accept the requested coin as the response base",async()=>{
  const urls:string[]=[];
  const http=new Transport({env:{},fetcher:async input=>{
    const url=new URL(String(input));urls.push(url.href);
    assert.equal(url.hostname,"api.geckoterminal.com");
    assert.equal(url.pathname,"/api/v2/networks/sui-network/pools/"+sui.id+"/ohlcv/day");
    assert.equal(url.searchParams.get("currency"),"usd");
    assert.equal(url.searchParams.get("limit"),"32");
    return Response.json(response(url.searchParams.get("token")==="quote"?sui:usdc));
  }},()=>now);
  const [a,b,c]=await Promise.all([sui,usdc,sui].map(pin=>readLendingPrices(http,pin)));
  assert.equal(a!.coin,SUI);assert.equal(b!.coin,usdc.coin);
  assert.deepEqual(a,c);assert.equal(urls.length,2);
  assert.throws(()=>parseLendingPrices(usdc,response(sui),now),/pair/);
  const bad=response();bad.meta.quote.address=usdc.counter;
  assert.throws(()=>parseLendingPrices(sui,bad,now),/pair/);
});
test("completed UTC closes exclude the open day, carry-forward rows with no volume, and old history",()=>{
  const r=response(),rows=r.data.attributes.ohlcv_list;
  rows[0]![4]="999";rows[10]![5]="0";rows[31]![0]=(end-32*DAY)/1000;
  const p=parseLendingPrices(sui,r,now);
  assert.equal(p.candles.length,29);assert.equal(p.source.observedAt,end);
  assert.equal(p.candles.at(-1)!.price,"0.555501");
  assert.equal(lendingPriceStudy(p,sui.pool,now).count,27);
  rows.length=0;
  assert.equal(parseLendingPrices(sui,r,now).candles.length,0);
});
test("a duplicate, reordered, misaligned, future or malformed daily row rejects the entire response",()=>{
  for(const [index,v] of [[0,end/1000],[0,(end+DAY)/1000],[0,(end-DAY)/1000+1],[0,(end-3*DAY)/1000],
    [1,"bad"],[2,"0.5"],[3,"1.2"],[4,"0"],[4,"-1"],[5,"-1"],[5,"NaN"],[6,"excess"]] as const){
    const r=response();r.data.attributes.ohlcv_list[1]![index]=v;
    assert.throws(()=>parseLendingPrices(sui,r,now));
  }
  const r=response();r.data.attributes.ohlcv_list.push([]);
  assert.throws(()=>parseLendingPrices(sui,r,now));
});
test("price history rolls its cache key at UTC midnight and respects provider cooldown",async()=>{
  let calls=0,clock=now,limited=false;
  const http=new Transport({env:{},fetcher:async()=>{
    calls++;
    return limited?new Response("",{status:429,headers:{"Retry-After":"60"}}):Response.json(response());
  }},()=>clock);
  const read=()=>readLendingPrices(http,sui);
  await read();await read();assert.equal(calls,1);
  clock+=60_000;limited=true;
  await assert.rejects(read(),/rate limited/);
  clock+=10_000;await assert.rejects(read(),/limit/);assert.equal(calls,2);
  clock+=60_000;limited=false;assert.equal((await read()).source.observedAt,end+DAY);assert.equal(calls,3);
});
test("public margin-prices accepts only the registered pool and allows no caller-supplied side or asset",async t=>{
  let calls=0;
  const app=createCitadelServer({env:{},fetcher:async()=>{calls++;return Response.json(response());},liquidityFile:":memory:",clock:()=>now});
  app.listen(0,"127.0.0.1");await once(app,"listening");
  t.after(()=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
  const socket=app.address();assert.ok(socket&&typeof socket!=="string");
  const base="http://127.0.0.1:"+socket.port+"/api/liquidity/margin-prices?id=";
  const url=base+sui.pool;
  for(const bad of [base,base+sui.id,url+"&id="+usdc.pool,url+"&network=testnet",url+"&side=base",url+"&owner="+sui.id])
    assert.equal((await fetch(bad)).status,400);
  assert.equal((await fetch(url,{method:"POST"})).status,405);assert.equal(calls,0);
  const r=await fetch(url);assert.equal(r.status,200);assert.equal(calls,1);
  const result=await r.json();assert.equal(result.coin,sui.coin);assert.equal(result.candles.length,31);
});
