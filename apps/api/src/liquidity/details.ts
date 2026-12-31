import { bcs } from "@mysten/sui/bcs";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { source, type Activity, type Candle, type DepthBand, type Details, type Pool, type Source } from "@citadel/liquidity/model";
import { address, coinType, D, DAY, integer, optional, positive, signedTick, sum, uint, units } from "@citadel/liquidity/money";
import { MAX_TICK, MIN_TICK, spot } from "@citadel/liquidity/range";
import { type Chain, type MoveObject } from "./chain.ts";
import { GECKO, type PoolReader, sqrtAt, turbos } from "./pools.ts";
import { list, record, timestamp, unavailable } from "./shared.ts";

export function foldDepth(pool:Pool,changes:Map<number,bigint>,ticks:number[]):DepthBand[] {
  const center=Math.floor(pool.tick/pool.spacing)*pool.spacing;
  const bands=new Map([[center,BigInt(pool.liquidity)]]);
  for(let dir of [-1,1]) {
    let active=BigInt(pool.liquidity);
    for(let i=1;i<=ticks.length;i++) {
      const next=center+dir*i*pool.spacing;
      if(!ticks.includes(next))break;
      const delta=changes.get(dir===1?next:next+pool.spacing)??0n;
      active+=BigInt(dir)*delta;
      if(active<0n || active>=1n<<128n) throw Error("Inconsistent tick changes");
      bands.set(next,active);
    }
  }
  return ticks.map(tick=>({tick,liquidity:String(bands.get(tick)!),price:spot(sqrtAt(tick),pool.a.decimals,pool.b.decimals).toFixed()}));
}
export async function depth(chain:Chain,pool:Pool,obj:MoveObject) {
  const isC=pool.protocol==="cetus";
  const parent=isC?address(record(record(obj.fields.tick_manager).ticks).id):obj.id;
  const center=Math.floor(pool.tick/pool.spacing)*pool.spacing;
  const ticks=Array.from({length:33},(_,i)=>center+(i-16)*pool.spacing).filter(t=>t>=MIN_TICK&&t<=MAX_TICK);
  const keys=ticks.map(t=>isC?
    {type:"u64",bcs:bcs.u64().serialize(t+MAX_TICK).toBase64()}:
    {type:turbos.origin+"::i32::I32",bcs:bcs.u32().serialize(t>>>0).toBase64()});
  const {data}=await chain.read("address(address:$id,atCheckpoint:$at){multiGetDynamicFields(keys:$keys){name{json} value{...on MoveValue{json}}}}",
    {id:parent,keys,at:obj.source.checkpoint},"($id:SuiAddress!,$keys:[DynamicFieldName!]!,$at:UInt53!)");
  const rows=list(record(data.address).multiGetDynamicFields,33);
  if(rows.length!==keys.length)throw Error("Incomplete tick coverage");
  const changes=new Map<number,bigint>();
  rows.forEach((raw,i)=>{
    if(raw===null)return; // uninitialized boundary at this exact checkpoint
    const row=record(raw),name=record(row.name).json;
    const index=isC?integer(name,0,2*MAX_TICK)-MAX_TICK:signedTick(record(name).bits);
    const node=record(record(row.value).json);
    const value=isC?record(node.value):node;
    if(index!==ticks[i] || isC && signedTick(record(value.index).bits)!==index)throw Error("Tick identity mismatch");
    changes.set(index,BigInt.asIntN(128,BigInt(uint(record(value.liquidity_net).bits,128))));
  });
  return foldDepth(pool,changes,ticks);
}

function candleRows(raw:unknown,pool:Pool) {
  const res=record(raw),meta=record(res.meta);
  const base=coinType(record(meta.base).address),quote=coinType(record(meta.quote).address);
  const reverse=pool.a.type===quote && pool.b.type===base;
  if(!reverse && !(pool.a.type===base && pool.b.type===quote)) throw Error("Candle pair mismatch");
  return {reverse,rows:list(record(record(res.data).attributes).ohlcv_list,200).map(r=>{
    const row=list(r,6);
    return {at:integer(row[0],1,10_000_000_000)*1000,price:positive(row[4]),volume:optional(row[5])};
  })};
}
export function joinCandles(pool:Pool,relative:unknown,dollar:unknown,interval:"hour"|"day",now:number) {
  const step=interval==="day"?DAY:DAY/24;
  const {reverse,rows}=candleRows(relative,pool);
  const volumes=dollar?new Map(candleRows(dollar,pool).rows.map(c=>[c.at,c.volume])):new Map<number,string>();
  const current=Math.floor(now/step)*step;
  const windowStart=current-(interval==="day"?90:7)*DAY;
  const seen=new Set<number>();
  const candles:Candle[]=[];
  for(const row of rows) {
    if(row.at<windowStart || row.at+step>now || seen.has(row.at) || row.at%step!==0)continue;
    seen.add(row.at);
    candles.push({at:row.at,price:(reverse?new D(1).div(row.price):row.price).toFixed(),volumeUsd:volumes.get(row.at)});
  }
  candles.sort((a,b)=>a.at-b.at);
  const week=candles.filter(c=>c.at>=current-7*DAY);
  const volume7d=week.length===7*DAY/step && week.every(c=>c.volumeUsd!==undefined)?sum(week.map(c=>c.volumeUsd!)).toFixed():undefined;
  const end=candles.at(-1)?.at;
  return {candles,volume7d,candleSource:source("GeckoTerminal · closed "+interval+"s","indexed",now,step+30*60_000,end?end+step:undefined)};
}
async function candles(chain:Chain,pool:Pool,interval:"hour"|"day") {
  const http=chain.http;
  const url=GECKO+"/pools/"+pool.id+"/ohlcv/"+interval+"?aggregate=1&limit="+(interval==="hour"?169:91)+"&token=base&currency=";
  return http.cache.read("chart:"+url,600_000,async()=>{
    const [relative,dollar]=await Promise.all([http.json("Price history",url+"token"),http.json("Volume history",url+"usd").catch(()=>undefined)]);
    return joinCandles(pool,relative,dollar,interval,http.now());
  });
}

// Sui uses the package in which each event type was first introduced.
const cetusEvents=new Set([
  "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb",
  "0xdb5cd62a06c79695bfc9982eb08534706d3752fe123b48e0144f480209b3117f",
  "0xdc67d6de3f00051c505da10d8f6fbab3b3ec21ec65f0dc22a2f36c13fc102110",
]);
export async function readTransactions(chain:Chain,pool:Pool,id=pool.id):Promise<{activity:Activity[];source:Source}> {
  const {data,source}=await chain.read("transactions(last:12,filter:{affectedObject:$id}){nodes{digest effects{timestamp events(first:10){nodes{contents{type{repr} json}}}}}}",
    {id:address(id)},"($id:SuiAddress!)");
  const out:Activity[]=[];
  for(const row of list(record(data.transactions).nodes,12).reverse()) {
    const tx=record(row),digest=tx.digest,effects=record(tx.effects),at=timestamp(effects.timestamp);
    if(!at || typeof digest!=="string" || !isValidTransactionDigest(digest)) continue;
    const before=out.length;
    for (const item of list(record(effects.events).nodes,10)) {
      const c=record(record(item).contents),[pkg,module,name]=String(record(c.type).repr).split("::");
      if(!pkg || !name || module!=="pool" || !/^(AddLiquidityV2|RemoveLiquidityV2|CollectFee|CollectRewardV2|Swap|OpenPosition|ClosePosition)Event$/.test(name))continue;
      if(!(pool.protocol==="cetus"&&chain.net==="mainnet"?cetusEvents.has(pkg):pkg===pool.deployment?.origin))continue;
      const ev=record(c.json);
      if(ev.pool!==pool.id || id!==pool.id && ev.position!==id)continue;
      const event=name.replace(/(V2)?Event$/,"").replace(/([a-z])([A-Z])/g,"$1 $2");
      out.push({digest,at,event,positionId:ev.position?address(ev.position):undefined,
        a:ev.amount_a===undefined?undefined:units(uint(ev.amount_a),pool.a.decimals),
        b:ev.amount_b===undefined?undefined:units(uint(ev.amount_b),pool.b.decimals),
        liquidity:ev.liquidity===undefined?undefined:uint(ev.liquidity,128),
        rewardType:ev.rewarder_type?coinType(ev.rewarder_type):undefined,rewardRaw:ev.rewarder_type?uint(ev.amount):undefined});
    }
    if(out.length===before)out.push({digest,at,event:id===pool.id?"Pool interaction":"Object interaction"});
  }
  return {activity:out,source};
}
export async function transactions(chain:Chain,pool:Pool,id=pool.id):Promise<Activity[]> {
  return (await readTransactions(chain,pool,id)).activity;
}
export async function poolDetails(reader:PoolReader,id:string,interval:"hour"|"day",position?:string):Promise<Details> {
  const chain=reader.chain;
  const objects=await chain.objects([id]);
  const result=await reader.resolve([id],undefined,objects);
  const pool=result.items[0];
  if(!pool)throw unavailable("Pool details are unavailable.");
  const warnings=[...result.warnings];
  const [bands,chart,activity,priced]=await Promise.all([
    depth(chain,pool,objects.get(id)!).catch(()=>{ warnings.push("Adjacent tick data unavailable."); return []; }),
    chain.net==="mainnet"?candles(chain,pool,interval).catch(()=>{warnings.push("Indexed price history unavailable.");return null;}):null,
    transactions(chain,pool,position).catch(()=>{warnings.push("Recent object transactions unavailable.");return [];}),
    reader.withMarket(pool).catch(()=>{warnings.push("Rolling market statistics unavailable for this pair.");return pool;})
  ]);
  if(chart && !chart.candles.length)warnings.push("No complete price intervals for this pool.");
  return {network:chain.net,source:pool.source,warnings,pool:priced,depth:bands,interval,candles:[],...chart,activity};
}
