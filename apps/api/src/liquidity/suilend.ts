import { suilendMarket, suilendReserves } from "@citadel/liquidity/lendingMarkets";
import { stale, type Batch, type Token } from "@citadel/liquidity/model";
import { address, coinType, integer, uint } from "@citadel/liquidity/money";
import { reserveMetrics, type ReserveState, type SuilendReserve } from "@citadel/liquidity/suilend";
import type { Chain, MoveObject } from "./chain.ts";
import { collect, list, record, unavailable } from "./shared.ts";

// @suilend/sdk 19.0.1 Mainnet package lineage and MAIN_POOL type.
const origin="0xf95b06141ed4a174f239417323bde3f209b972f5930d8521ea38a52aff3a6ddf";
const published="0x7ca142c84da788380c3d96f6fa4684ed597c53e2a47f3715635e3999d11dfb82";
const marketType=origin+"::lending_market::LendingMarket<"+origin+"::suilend::MAIN_POOL>";
const clockId=address("0x6",true);
const invalid=()=>unavailable("Could not verify Suilend reserves at this checkpoint.");
const wad=(raw:unknown)=>uint(record(raw).value,256);
function utilizationPoints(input:unknown) {
  if(typeof input!=="string" || input.length>136)throw invalid();
  const bytes=Buffer.from(input,"base64");
  if(bytes.toString("base64")!==input)throw invalid();
  return [...bytes];
}

export function parseReserveState(row:Record<string,unknown>):ReserveState {
  const c=record(record(row.config).element);
  return {
    cash:uint(row.available_amount),shares:uint(row.ctoken_supply),debtWad:wad(row.borrowed_amount),
    feesWad:wad(row.unclaimed_spread_fees),cumulativeRate:wad(row.cumulative_borrow_rate),
    updatedSeconds:integer(row.interest_last_update_timestamp_s,1,Number.MAX_SAFE_INTEGER),
    curve:{utilizationPct:utilizationPoints(c.interest_rate_utils),
      borrowBps:list(c.interest_rate_aprs,101).map(n=>uint(n)),spreadBps:uint(c.spread_fee_bps)},
  };
}

export function parseReserves(m:MoveObject,time:MoveObject,tokens:Map<string,Token>,now:number):Batch<SuilendReserve> {
  const s=m.source;
  if(!m.shared || m.id!==suilendMarket || m.type!==marketType || address(m.fields.id)!==m.id ||
    uint(m.fields.version)!=="9" || !time.shared || time.id!==clockId || time.type!==coinType("0x2::clock::Clock") ||
    !s.checkpoint || !s.observedAt || s.quality!=="chain" || time.source.checkpoint!==s.checkpoint ||
    stale(s,now))throw invalid();
  const clock=integer(time.fields.timestamp_ms,1,Number.MAX_SAFE_INTEGER);
  if(Math.abs(clock-s.observedAt)>15_000)throw invalid();
  const source={...s,label:"Suilend · Sui Mainnet"};
  const rows=list(m.fields.reserves,256).map(record);
  const ids=new Set<string>(),types=new Set<string>();
  for(const row of rows){
    const id=address(row.id);
    if(ids.has(id))throw invalid();
    ids.add(id);
    // Other reserves may contain generic types. They are outside this comparison.
    let type:string;
    try{type=coinType(row.coin_type);}catch{continue;}
    if(types.has(type))throw invalid();
    types.add(type);
  }
  const warnings:string[]=[];
  const items=collect(suilendReserves,({id,index,type,decimals}):SuilendReserve=>{
    const row=rows[index],asset=tokens.get(type);
    if(!row || address(row.id)!==id || address(row.lending_market_id)!==suilendMarket ||
      uint(row.array_index)!==String(index) || coinType(row.coin_type)!==type || row.mint_decimals!==decimals ||
      !asset || asset.type!==type || asset.decimals!==decimals)throw invalid();
    const state=parseReserveState(row);
    return {network:"mainnet",protocol:"suilend",market:m.id,id,index,asset,clock,source,
      ...state,metrics:reserveMetrics(state,clock)};
  },warnings,"Suilend comparison reserves");
  if(!items.length)throw invalid();
  return {items,warnings,total:rows.length,partial:items.length<suilendReserves.length};
}

export async function readReserves(chain:Chain) {
  if(chain.net!=="mainnet")throw unavailable("Suilend reads require Mainnet.");
  const [objects,deploy,tokens]=await Promise.all([
    chain.objects([suilendMarket,clockId]),chain.deployment(origin,published),
    chain.tokens(suilendReserves.map(r=>r.type)),
  ]);
  const market=objects.get(suilendMarket), time=objects.get(clockId);
  if(deploy.version!==27 || deploy.published!==published || !market || !time)throw invalid();
  return parseReserves(market,time,tokens,chain.http.now());
}
