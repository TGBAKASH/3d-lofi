import { D, percent, sum, totalUsd } from "./money.ts";
import type { Holding, Position } from "./model.ts";

export interface Slice { id:string; label:string; usd:string; pct:string; }
export function groupValue(parts:{id:string;label:string;usd?:string}[]):Slice[] {
  const map=new Map<string,{label:string;usd:string}>();
  for(const p of parts) if(p.usd!==undefined) {
    const total=new D(map.get(p.id)?.usd??0).plus(p.usd);
    map.set(p.id,{label:p.label,usd:total.toFixed()});
  }
  const total=sum([...map.values()].map(p=>p.usd));
  return [...map].map(([id,p])=>({id,...p,pct:percent(p.usd,total)??"0"}))
    .sort((a,b)=>new D(b.usd).cmp(a.usd));
}
export function aggregateTokens(items:Holding[]) {
  const tokens=new Map<string,Holding>();
  for(const h of items){
    const old=tokens.get(h.token.type);
    if(!old)tokens.set(h.token.type,h);
    else {
      if(old.token.decimals!==h.token.decimals) throw Error("Conflicting metadata for one coin type");
      tokens.set(h.token.type,{token:h.token,raw:String(BigInt(old.raw)+BigInt(h.raw)),
        units:new D(old.units).plus(h.units).toFixed(),usd:old.usd!==undefined&&h.usd!==undefined?new D(old.usd).plus(h.usd).toFixed():undefined});
    }
  }
  return [...tokens.values()];
}
export function portfolio(items:Position[]) {
  const key=(p:Position)=>[p.network,p.protocol,p.kind,p.id].join(":");
  const positions=[...new Map(items.map(p=>[key(p),p])).values()];
  if(new Set(positions.map(p=>p.network+":"+p.owner)).size>1)throw Error("Cannot aggregate different wallets or networks");
  const priced=positions.filter(p=>p.value!==undefined);
  const holdings=priced.flatMap(p=>p.holdings);
  const fees=aggregateTokens(positions.flatMap(p=>p.fees??[]));
  const rewards=aggregateTokens(positions.flatMap(p=>p.incentives??[]));
  const active=positions.filter(p=>p.range.active&&!p.pool.paused).length;
  return {positions,fees,rewards,active,inactive:positions.length-active,priced:priced.length,
    value:totalUsd(holdings),feeValue:totalUsd(fees),rewardValue:totalUsd(rewards),
    unpriced:positions.length-priced.length,partialFees:positions.some(p=>p.kind==="direct"&&!p.fees),
    partialRewards:positions.some(p=>p.kind==="direct"&&!p.incentives),
    byPool:groupValue(priced.map(p=>({id:p.pool.id,label:p.pool.a.symbol+" / "+p.pool.b.symbol,usd:p.value}))),
    byToken:groupValue(holdings.map(h=>({id:h.token.type,label:h.token.symbol,usd:h.usd}))),
    byProtocol:groupValue(priced.map(p=>({id:p.protocol,label:p.protocol,usd:p.value}))),
    concentrations:groupValue(priced.map(p=>({id:p.id,label:p.kind,usd:p.value})))};
}
