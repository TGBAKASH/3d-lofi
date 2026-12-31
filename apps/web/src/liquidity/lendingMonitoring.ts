import type { Finding } from "@citadel/liquidity/alerts";
import { suilendMarket, suilendReserves } from "@citadel/liquidity/lendingMarkets";
import { marginMetrics, type MarginPool } from "@citadel/liquidity/margin";
import { stale, type Batch, type Source } from "@citadel/liquidity/model";
import { D, integer, units } from "@citadel/liquidity/money";
import { check } from "@citadel/liquidity/risk";
import { reserveMetrics, type SuilendReserve } from "@citadel/liquidity/suilend";

type Market = MarginPool | SuilendReserve;
export const marketRefresh = 90_000;
const positive = (n:unknown):n is number => typeof n==="number" && Number.isSafeInteger(n) && n>0;
function observed(s:Source,clock:number) {
  return s.quality==="chain" && positive(s.checkpoint) && positive(s.observedAt) && positive(s.fetchedAt) &&
    positive(clock) && Math.abs(clock-s.observedAt)<=15_000 && positive(s.expiresAt) &&
    s.expiresAt<=Math.min(s.observedAt,s.fetchedAt)+120_000;
}

// Only the canonical object, coin and decimals establish a match. Never reuse
// the supplied display metrics or symbol as evidence for an alert.
export function checkedMarginPool(p:MarginPool):MarginPool {
  const pin=suilendReserves.find(r=>r.pool===p.id);
  if(!pin || p.network!=="mainnet" || p.protocol!=="deepbook" || pin.type!==p.asset.type ||
    pin.decimals!==p.asset.decimals || !observed(p.source,p.clock))
    throw Error("Inconsistent DeepBook pool identity.");
  return {...p,asset:{...p.asset,symbol:pin.symbol},source:{...p.source,label:"DeepBook Margin · Sui Mainnet"},
    metrics:marginMetrics(p,p.clock)};
}

export function checkedReserve(r:SuilendReserve):SuilendReserve {
  const pin=suilendReserves.find(p=>p.id===r.id);
  if(!pin || r.network!=="mainnet" || r.protocol!=="suilend" || r.market!==suilendMarket ||
    pin.index!==r.index || pin.type!==r.asset.type || pin.decimals!==r.asset.decimals || !observed(r.source,r.clock))
    throw Error("Inconsistent Suilend reserve identity.");
  return {...r,asset:{...r.asset,symbol:pin.symbol},source:{...r.source,label:"Suilend · Sui Mainnet"},
    metrics:reserveMetrics(r,r.clock)};
}

export function checkedMarkets<T extends Market>(batch:Batch<T>,validate:(p:T)=>T):Batch<T> {
  if(!Array.isArray(batch.items) || !batch.items.length || batch.items.length>suilendReserves.length ||
    new Set(batch.items.map(p=>p.id)).size!==batch.items.length)
    throw Error("Missing or duplicate lending markets.");
  const items=batch.items.map(validate);
  if(items.some(p=>p.source.checkpoint!==items[0]!.source.checkpoint || p.clock!==items[0]!.clock))
    throw Error("The lending markets are from different checkpoints.");
  return {...batch,items};
}

export function watchedMarkets(ids:unknown) {
  return suilendReserves.filter(pin=>Array.isArray(ids)&&ids.includes(pin.pool));
}

function utilization(m:Market|undefined,threshold:number,now:number) {
  const title="High lending utilization";
  if(!m || stale(m.source,now))return {
    check:check("utilization",title,undefined,"warning",m?"The observation expired.":"No verified observation."),
    percent:undefined
  };
  const digits=m.protocol==="deepbook"?7:16;
  const raw=BigInt(m.metrics.utilization);
  const limit=BigInt(integer(threshold,5,100))*10n**BigInt(digits);
  const percent=units(raw,digits);
  // Do not round an observation just below the boundary up to the threshold.
  const rounded=new D(percent).toDecimalPlaces(3);
  const display=raw<limit&&rounded.eq(threshold)?"just under "+threshold:rounded.toFixed();
  const detail="Utilization is "+display+"%. Your alert starts at "+threshold+
    "%. High utilization can leave less cash for withdrawals and raise borrowing costs.";
  return {check:check("utilization",title,raw>=limit,"warning",detail,m.source),percent};
}

export function lendingObservations(ids:unknown,pools:MarginPool[]|undefined,reserves:SuilendReserve[]|undefined,
    threshold:number,now:number) {
  return watchedMarkets(ids).map(pin=>{
    const target="#glacier/lending/"+pin.pool;
    function market(name:string,subject:string,item?:Market) {
      const {check,percent}=utilization(item,threshold,now);
      const finding:Finding={subject,label:pin.symbol+" · "+name,target,checks:[check]};
      return {name,check,percent,finding};
    }
    const markets=[
      market("DeepBook","mainnet:deepbook:"+pin.pool,pools?.find(p=>p.id===pin.pool)),
      market("Suilend","mainnet:suilend:"+pin.id,reserves?.find(r=>r.id===pin.id))
    ];
    return {id:pin.pool,symbol:pin.symbol,target,markets};
  });
}
