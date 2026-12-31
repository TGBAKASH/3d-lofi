import { TickMath } from "@cetusprotocol/common-sdk";
import { clmmMainnet, clmmTestnet } from "@cetusprotocol/sui-clmm-sdk";
import { address, coinType, D, integer, optional, Q64, scale, signedTick, uint } from "@citadel/liquidity/money";
import { source, type Batch, type Deployment, type Pool, type Source, type Token, type Venue } from "@citadel/liquidity/model";
import { spot, MAX_TICK } from "@citadel/liquidity/range";
import { type Chain, type MoveObject, typeArgs } from "./chain.ts";
import { aftermath } from "./aftermath.ts";
import { collect, flag, list, record, unavailable, unique } from "./shared.ts";

export const cetus = {mainnet:clmmMainnet,testnet:clmmTestnet};
export const turbos = {
  origin:"0x91bfbc386a41afcfd9b2533058d7e915a1d3829089cc268ff4333d54d6339ca1",
  published:"0xa5a0c25c79e428eba04fb98b3fb2a34db45ab26d4c8faf0d7e39d66a63891e64",
};
export const vaultPackage={
  origin:"0xd3453d9be7e35efe222f78a810bb3af1859fd1600926afced8b4936d825c9a05",
  published:"0x4127100c0a2beb323f7c15654271623d4b942ecf5f96cb47a6662cb6b366f690",
  table:"0x9036bcc5aa7fd2cceec1659a6a1082871f45bc400c743f50063363457d1738bd",
  key:"0x9eeac6aa7bd9059fb61b26d031152c2d9e87f120f391aa58b54f4d23e7f52d05::vaults::PositionKey",
};
export const GECKO="https://api.geckoterminal.com/api/v2/networks/sui-network";
export const sqrtAt=(tick:number)=>BigInt(TickMath.tickIndexToSqrtPriceX64(tick).toString());
export const poolKey=(p:Pick<Pool,"protocol"|"id"|"network">)=>[p.network,p.protocol,p.id].join(":");
export interface Listing {
  id:string; types:string[]; tvl?:string; volume24?:string; grossFees24?:string; source:Source;
}
const PAGE_SIZE=24;
export function cetusListing(raw:unknown,evidence:Source):Listing {
  const m=record(raw);
  return {id:address(m.address),types:[coinType(m.coin_a_address),coinType(m.coin_b_address)],source:evidence,
    tvl:optional(m.pure_tvl_in_usd),volume24:optional(m.vol_in_usd_24h),grossFees24:optional(m.fee_24_h)};
}
export function turbosListing(raw:unknown,evidence:Source):Listing {
  const item=record(raw),m=record(item.attributes),rel=record(item.relationships);
  const related=(key:string)=>record(record(rel[key]).data).id;
  if(related("dex")!=="turbos-finance") throw Error("Incorrect DEX");
  const types=["base_token","quote_token"].map(key=>coinType(String(related(key)).replace(/^sui-network_/,"")));
  return {id:address(m.address),types,source:evidence,tvl:optional(m.reserve_in_usd),volume24:optional(record(m.volume_usd).h24)};
}
export function decodeShape(obj: MoveObject, venue:Venue, origin:string) {
  if(!obj.shared) throw Error("Expected a shared pool");
  const isC=venue==="cetus", f=obj.fields;
  const types=typeArgs(obj.type,origin+"::pool::Pool",isC?2:3);
  // Turbos has separately published fee marker types. The shared Pool
  // origin is pinned above. Match the marker to the actual on-chain tier.
  if(types[0]===types[1] || !isC && !types[2]!.endsWith("::fee"+f.fee+"bps::FEE"+f.fee+"BPS")) throw Error("Incorrect pool type");
  const tick=signedTick(record(isC?f.current_tick_index:f.tick_current_index).bits);
  const sqrtX64=uint(isC?f.current_sqrt_price:f.sqrt_price,128);
  const price=BigInt(sqrtX64);
  if(price<sqrtAt(tick) || price>sqrtAt(Math.min(MAX_TICK,tick+1))) throw Error("Pool tick and square root price disagree");
  const rewards=list(isC?record(f.rewarder_manager).rewarders:f.reward_infos,16).map(raw=>{
    const item=record(raw);
    return {type:coinType(isC?item.reward_coin:item.vault_coin_type),rawPerSecondX64:uint(item.emissions_per_second,128)};
  });
  return {obj,types,tick,sqrtX64,rewards};
}

export function makePool(shape: ReturnType<typeof decodeShape>, venue:Venue, chain:Chain, tokens:Map<string,Token>,
  listing?: Listing, deployment?:Deployment, cut?:number):Pool {
  const {obj,types,tick,sqrtX64,rewards}=shape;
  const f=obj.fields,isC=venue==="cetus";
  const a=tokens.get(types[0]!),b=tokens.get(types[1]!);
  if(!a || !b || (listing && (listing.id!==obj.id || ![a.type,b.type].every(t=>listing.types.includes(t)))))
    throw Error("Unverified pool metadata");
  const warnings:string[]=[];
  if(!deployment) warnings.push("Current package version unavailable.");
  else if(deployment.expected!==deployment.published) warnings.push("Package upgrade detected. Review required.");
  const protocolSharePpm=isC?cut:integer(f.fee_protocol,0,1_000_000);
  if(protocolSharePpm===undefined) warnings.push("Protocol fee share unavailable.");
  if(chain.net==="mainnet" && (!a.usd || !b.usd)) warnings.push("One or more dollar marks unavailable.");
  return {id:obj.id,network:chain.net,protocol:venue,a,b,tick,spacing:integer(f.tick_spacing,1,443636),sqrtX64,
    price:spot(sqrtX64,a.decimals,b.decimals).toFixed(),liquidity:uint(f.liquidity,128),
    reserveA:uint(f.coin_a),reserveB:uint(f.coin_b),feePpm:integer(isC?f.fee_rate:f.fee,0,1_000_000),protocolSharePpm,
    paused:isC?flag(f.is_pause):!flag(f.unlocked),createdAt:isC?undefined:integer(f.deploy_time_ms,1,chain.http.now()+15_000),
    rewards:collect(rewards,({type,rawPerSecondX64})=>{
      const token=tokens.get(type);
      if(!token)throw Error("Missing reward metadata");
      return {token,rawPerSecondX64,unitsPerSecond:new D(rawPerSecondX64).div(String(Q64)).div(scale(token.decimals)).toFixed()};
    },warnings,"reward tokens"),
    tvl:listing?.tvl,volume24:listing?.volume24,grossFees24:listing?.grossFees24,market:listing?.source,
    lastTx:obj.lastTx,lastMutation:obj.lastMutation,source:obj.source,deployment,warnings};
}
export function publicFallback<T extends Batch<Pool>>(data:T,message:string) {
  const expired=(s:Source)=>({...s,expiresAt:0});
  return {...data,partial:true,warnings:[message,"Showing a dated snapshot. Refresh before acting.",...data.warnings],
    items:data.items.map(p=>({...p,source:expired(p.source),market:p.market?expired(p.market):undefined}))};
}

export class PoolReader {
  readonly chain:Chain;
  readonly venue:Venue;
  readonly origin:string;
  readonly published:string;
  private listings=new Map<string,Listing>();
  constructor(chain:Chain,venue:Venue) {
    this.chain=chain; this.venue=venue;
    const config=cetus[chain.net].clmm_pool;
    this.origin=venue==="cetus"?config.package_id:turbos.origin;
    this.published=venue==="cetus"?config.published_at:turbos.published;
  }
  async protocolCut() {
    const chain=this.chain;
    if(this.venue!=="cetus")return;
    return chain.http.cache.read(chain.net+":cut",60_000,async()=>{
      const id=cetus[chain.net].clmm_pool.config!.global_config_id;
      const obj=(await chain.objects([id])).get(id);
      if (!obj?.shared || obj.type!==this.origin+"::config::GlobalConfig") throw Error("Wrong configuration");
      return integer(obj.fields.protocol_fee_rate,0,10_000)*100;
    });
  }
  async withMarket(pool:Pool):Promise<Pool> {
    if(pool.market || pool.network!=="mainnet")return pool;
    const isC=this.venue==="cetus", http=this.chain.http;
    const listing=await http.cache.read("market:"+poolKey(pool),60_000,async()=>{
      const evidence=source(isC?"Cetus · rolling 24h":"GeckoTerminal · rolling 24h","indexed",http.now(),180_000);
      if(!isC)return turbosListing(record(await http.json("GeckoTerminal",GECKO+"/pools/"+pool.id)).data,evidence);
      const url=cetus.mainnet.stats_pools_url+"?order_by=-tvl&limit=100&offset=0&coin_type="+pool.a.type+","+pool.b.type;
      const raw=record(await http.json("Cetus",url));
      if(raw.code!==0)throw Error("No market coverage");
      const row=list(record(raw.data).lp_list,100).find(x=>record(x).address===pool.id);
      return cetusListing(row,evidence);
    });
    if(listing.id!==pool.id||![pool.a.type,pool.b.type].every(t=>listing.types.includes(t)))throw Error("Wrong market");
    this.listings.set(listing.id,listing);
    if(this.listings.size>600)this.listings.delete(this.listings.keys().next().value!);
    return {...pool,tvl:listing.tvl,volume24:listing.volume24,grossFees24:listing.grossFees24,market:listing.source};
  }
  async resolve(ids:string[],checkpoint?:number,provided?:Map<string,MoveObject>) {
    const {chain,venue}=this;
    const warnings:string[]=[];
    if(!ids.length)return {items:[],warnings};
    const [objects,deployment,cut]=await Promise.all([
      provided??chain.objects(ids,checkpoint),
      chain.deployment(this.origin,this.published).catch(()=>undefined),this.protocolCut().catch(()=>undefined)
    ]);
    const shapes=collect([...new Set(ids)],id=>decodeShape(objects.get(id)!,venue,this.origin),warnings,"pool objects");
    const types=shapes.flatMap(s=>[...s.types.slice(0,2),...s.rewards.map(r=>r.type)]);
    const prices=chain.net==="mainnet"?aftermath(chain.http).prices(types).catch(()=>null):null;
    const tokens=await chain.tokens(types);
    const result=await prices;
    if(chain.net==="mainnet" && !result)warnings.push("Price service unavailable. Dollar values may be incomplete.");
    if(result)for(const [type,usd] of result.marks) {
      const meta=tokens.get(type);
      if(meta)tokens.set(type,{...meta,usd,mark:result.source});
    }
    const items=collect(shapes,s=>{
      const listing=this.listings.get(s.obj.id);
      return makePool(s,venue,chain,tokens,listing && listing.source.expiresAt>chain.http.now()?listing:undefined,deployment,cut);
    },warnings,"pairs");
    if(!items.length)throw unavailable("No "+venue+" pool identities and token decimals could be verified.");
    return {items,warnings,partial:warnings.length>0};
  }
  async pools(page=0):Promise<Batch<Pool>> {
    const {chain,venue}=this;
    if(chain.net!=="mainnet")throw unavailable("This catalog is Mainnet only.");
    const http=chain.http;
    return http.cache.read<Batch<Pool>>("page:"+venue+":"+page,45_000,async()=>{
      const isC=venue==="cetus";
      const url=isC?cetus.mainnet.stats_pools_url+"?order_by=-tvl&limit="+PAGE_SIZE+"&offset="+page*PAGE_SIZE:
        GECKO+"/dexes/turbos-finance/pools?page="+(page+1);
      const raw=record(await http.json(isC?"Cetus":"GeckoTerminal",url));
      const sourceInfo=source(isC?"Cetus · rolling 24h":"GeckoTerminal · rolling 24h","indexed",http.now(),180_000);
      const body=isC?record(raw.data):undefined;
      if(isC && raw.code!==0)throw unavailable("Cetus market statistics unavailable.");
      const total=body?integer(body.total,0,100_000_000):undefined;
      const rows=list(body?body.lp_list:raw.data,PAGE_SIZE);
      const warnings:string[]=[];
      const entries=unique(collect(rows,r=>(isC?cetusListing:turbosListing)(r,sourceInfo),warnings,"catalog entries"),x=>x.id);
      if(rows.length&&!entries.length)throw unavailable("Market catalog could not be validated.");
      for(const row of entries) {
        if(this.listings.size>=600)this.listings.delete(this.listings.keys().next().value!);
        this.listings.set(row.id,row);
      }
      const result=await this.resolve(entries.map(l=>l.id));
      const more=total===undefined?rows.length===20:(page+1)*PAGE_SIZE<total && rows.length>0;
      return {...result,total,next:more?page+1:undefined,warnings:[...warnings,...result.warnings],
        partial:!!(warnings.length||result.partial),cachedAt:http.now()};
    },publicFallback);
  }
}
