import { bcs } from "@mysten/sui/bcs";
import { marginMetrics, supplierValue, type MarginPool, type MarginPortfolio, type MarginState, type MarginSupply } from "@citadel/liquidity/margin";
import { stale, type Batch, type Source, type Token } from "@citadel/liquidity/model";
import { address, coinType, integer, uint } from "@citadel/liquidity/money";
import { marginPools } from "@citadel/liquidity/lendingMarkets";
import type { Chain, MoveObject } from "./chain.ts";
import { collect, flag, list, record, unavailable } from "./shared.ts";

// @mysten/deepbook-v3 3.5.0 Mainnet configuration. Also verify registry
// membership at the read checkpoint before interpreting a pool.
export const margin = {
  origin:"0x97d9473771b01f77b0940c589484184b49f6444627ec121314fae6a6d36fb86b",
  published:"0x40fa183b5602cd0f6c4d7b16c08766ad8d7d581608fbe3b2570fe72ab4f5625f",
  registry:"0x0e40998b359a9ccbab22a98ed21bd4346abf19158bc7980c8291908086b3a742",
  clock:address("0x6",true),
  pools:marginPools,
} as const;
const idType = coinType("0x2::object::ID");
const field = "name{json type{repr}} value{...on MoveValue{json type{repr}}}";
const unsafe = () => unavailable("Could not verify DeepBook Margin records at this checkpoint.");
const capType = margin.origin+"::margin_pool::SupplierCap";
function requireMainnet(chain:Chain) {
  if (chain.net !== "mainnet") throw unavailable("DeepBook supply reads require Mainnet.");
}

async function registered(chain:Chain,registry:MoveObject,at:number) {
  if (!registry.shared || registry.id!==margin.registry ||
    registry.type!==margin.origin+"::margin_registry::MarginRegistry") throw unsafe();
  const inner=record(registry.fields.inner), version=uint(inner.version);
  const parent=address(inner.id);
  const {data}=await chain.read("address(address:$id,atCheckpoint:$at){address dynamicField(name:$name){"+field+"}}",
    {id:parent,at,name:{type:"u64",bcs:bcs.U64.serialize(version).toBase64()}},
    "($id:SuiAddress!,$at:UInt53!,$name:DynamicFieldName!)");
  const result=record(data.address), row=record(result.dynamicField), name=record(row.name);
  const val=record(row.value), fields=record(val.json);
  if (address(result.address)!==parent || record(name.type).repr!=="u64" || uint(name.json)!==version ||
    record(val.type).repr!==margin.origin+"::margin_registry::MarginRegistryInner" ||
    address(fields.registry_id)!==margin.registry || !list(record(fields.allowed_versions).contents,24).includes("8")) throw unsafe();
  const table=record(fields.margin_pools), id=address(table.id);
  const page=await chain.read("address(address:$id,atCheckpoint:$at){address dynamicFields(first:32){nodes{"+field+"} pageInfo{hasNextPage}}}",
    {id,at},"($id:SuiAddress!,$at:UInt53!)");
  const root=record(page.data.address), index=record(root.dynamicFields), nodes=list(index.nodes,32);
  if (address(root.address)!==id || flag(record(index.pageInfo).hasNextPage) || nodes.length!==integer(table.size,1,32)) throw unsafe();
  const map=new Map<string,string>();
  for (const item of nodes) {
    const node=record(item), key=record(node.name), value=record(node.value);
    const type=coinType(key.json), pool=address(value.json);
    if (record(key.type).repr!==coinType("0x1::type_name::TypeName") || record(value.type).repr!==idType ||
      map.has(type) || [...map.values()].includes(pool)) throw unsafe();
    map.set(type,pool);
  }
  return map;
}

export function parseMarginPool(obj:MoveObject,asset:Token,clock:number,source:Source):MarginPool {
  const pin=margin.pools.find(([id])=>id===obj.id);
  if (!pin || asset.type!==pin[1] || asset.decimals!==pin[2] || !obj.shared || address(obj.fields.id)!==pin[0] ||
    obj.type!==margin.origin+"::margin_pool::MarginPool<"+asset.type+">" || obj.source.checkpoint!==source.checkpoint) throw unsafe();
  const f=obj.fields, s=record(f.state), config=record(f.config);
  const c=record(config.margin_pool_config), r=record(config.interest_config), l=record(f.rate_limiter);
  const table=record(record(f.positions).positions);
  if (flag(c.rate_limit_enabled)!==flag(l.enabled) || uint(c.rate_limit_capacity)!==uint(l.capacity) ||
      uint(c.rate_limit_refill_rate_per_ms)!==uint(l.refill_rate_per_ms) ||
      l.enabled && (uint(l.capacity)==="0" || uint(l.refill_rate_per_ms)==="0") ||
      BigInt(uint(c.min_borrow))<1000n || BigInt(uint(c.protocol_spread))>200_000_000n) throw unsafe();
  const state:MarginState={
    cash:uint(f.vault), supply:uint(s.total_supply), borrow:uint(s.total_borrow),
    supplyShares:uint(s.supply_shares), borrowShares:uint(s.borrow_shares),
    updatedAt:integer(s.last_update_timestamp,1,clock), supplyCap:uint(c.supply_cap),
    maxUtilization:uint(c.max_utilization_rate), minBorrow:uint(c.min_borrow),
    curve:{base:uint(r.base_rate),slope:uint(r.base_slope),optimal:uint(r.optimal_utilization),
      excess:uint(r.excess_slope),spread:uint(c.protocol_spread)},
    limiter:{enabled:flag(l.enabled),capacity:uint(l.capacity),available:uint(l.available),
      updatedAt:integer(l.last_updated_ms,1,clock),refillPerMs:uint(l.refill_rate_per_ms)},
  };
  return {protocol:"deepbook", network:"mainnet", id:obj.id, asset, source, clock, ...state,
    table:address(table.id),entries:uint(table.size),metrics:marginMetrics(state,clock)};
}

export async function readMarginPools(chain:Chain,anchor?:Source):Promise<Batch<MarginPool>> {
  requireMainnet(chain);
  const {pools,registry,origin,published}=margin;
  const [objects,deploy,tokens]=await Promise.all([
    chain.objects([registry,margin.clock,...pools.map(p=>p[0])],anchor?.checkpoint),
    chain.deployment(origin,published),chain.tokens(pools.map(p=>p[1])),
  ]);
  const reg=objects.get(registry), time=objects.get(margin.clock);
  const src=anchor??reg?.source;
  if (deploy.published!==published || deploy.version!==8 || !reg || !time || !time.shared ||
      time.type!==coinType("0x2::clock::Clock") || !src?.checkpoint || !src.observedAt ||
      time.source.checkpoint!==src.checkpoint || reg.source.checkpoint!==src.checkpoint) throw unsafe();
  const clock=integer(time.fields.timestamp_ms,1,Number.MAX_SAFE_INTEGER);
  if (Math.abs(clock-src.observedAt)>15_000) throw unsafe();
  const catalog=await registered(chain,reg,src.checkpoint);
  const source={...src,label:"DeepBook Margin · Sui Mainnet"};
  const warnings:string[]=[];
  const items=collect(pools,([id,type])=>{
    if (catalog.get(type)!==id) throw unsafe();
    return parseMarginPool(objects.get(id)!,tokens.get(type)!,clock,source);
  },warnings,"DeepBook pools");
  if (!items.length || new Set(items.map(p=>p.table)).size!==items.length || stale(src,chain.http.now())) throw unsafe();
  if (catalog.size>pools.length) warnings.push("The registry contains additional pools outside this release.");
  return {items,warnings,partial:warnings.length>0,total:catalog.size};
}

export function supplierRow(raw:unknown) {
  const row=record(raw),key=record(row.name),value=record(row.value);
  if(record(key.type).repr!==idType || record(value.type).repr!==margin.origin+"::position_manager::Position")
    throw unsafe();
  return {cap:address(key.json),shares:uint(record(value.json).shares)};
}

export function parseSupplyRows(parent:unknown,pool:MarginPool,caps:string[]) {
  const result=record(parent);
  if (address(result.address)!==pool.table || new Set(caps).size!==caps.length) throw unsafe();
  const fields=list(result.multiGetDynamicFields,10);
  if (fields.length!==caps.length) throw unsafe();
  const found:MarginSupply[]=[];
  for (const [i,raw] of fields.entries()) {
    if (raw===null) continue;
    const {cap,shares}=supplierRow(raw);
    if(cap!==caps[i])throw unsafe();
    if (shares!=="0") found.push(supplierValue(pool,cap,shares));
  }
  return found;
}

export async function readMarginSupply(chain:Chain,wallet:string):Promise<MarginPortfolio> {
  requireMainnet(chain);
  const owner=address(wallet);
  const owned=await chain.owned(owner,capType,1);
  const source=owned.source;
  if (!source.checkpoint || stale(source,chain.http.now())) throw unsafe();
  const caps=owned.items.map(o=>address(o.id)), items:MarginSupply[]=[],warnings:string[]=[];
  if (owned.partial) warnings.push("Only the first 32 supplier capabilities were checked.");
  if (caps.length) {
    const pools=await readMarginPools(chain,source);
    warnings.push(...pools.warnings);
    const selection=pools.items.map((p,i)=>'p'+i+':address(address:"'+p.table+'",atCheckpoint:$at){address multiGetDynamicFields(keys:$keys){'+field+'}}').join(" ");
    for (let i=0;i<caps.length;i+=8) {
      const chunk=caps.slice(i,i+8);
      const keys=chunk.map(id=>({type:"0x2::object::ID",bcs:bcs.Address.serialize(id).toBase64()}));
      const {data}=await chain.read(selection,{keys,at:source.checkpoint},"($keys:[DynamicFieldName!]!,$at:UInt53!)");
      pools.items.forEach((pool,j)=>items.push(...parseSupplyRows(data["p"+j],pool,chunk)));
    }
    for (const pool of pools.items) {
      const shares=items.filter(x=>x.pool.id===pool.id).reduce((n,r)=>n+BigInt(r.shares),0n);
      if (shares>BigInt(pool.supplyShares)) throw unsafe();
    }
  }
  if (stale(source,chain.http.now())) throw unsafe();
  return {owner,network:"mainnet",caps:caps.length,source,items,warnings,partial:warnings.length>0};
}
