import { marginPools } from "./lendingMarkets.ts";
import { stale, type Source } from "./model.ts";
import { integer, percent, uint } from "./money.ts";

export const scanLimit=6_400;
export const scanBatch=400;
export interface SupplierSnapshot {
  network:"mainnet";
  protocol:"deepbook";
  pool:string;
  asset:string;
  source:Source;
  entries:number;
  scanned:number;
  active:number;
  total:string;
  observed:string;
  // The largest observed nonzero balances, descending. Never include IDs.
  largest:string[];
}

const descending=(a:bigint,b:bigint)=>a===b?0:a>b?-1:1;
const sum=(items:bigint[])=>items.reduce((a,b)=>a+b,0n);
const invalid=()=>Error("Inconsistent supplier share evidence.");

export function concentration(s:SupplierSnapshot) {
  const size=integer(s.entries,0,Number.MAX_SAFE_INTEGER);
  const scanned=integer(s.scanned,0,Math.min(size,scanLimit));
  const active=integer(s.active,0,scanned);
  const total=BigInt(uint(s.total)),observed=BigInt(uint(s.observed));
  if(typeof s.total!=="string" || typeof s.observed!=="string" ||
     s.entries!==size || s.scanned!==scanned || s.active!==active || !Array.isArray(s.largest) ||
     s.largest.length!==Math.min(active,5) || observed>total || scanned===size&&observed!==total)
    throw invalid();
  const leaders=s.largest.map(v=>{if(typeof v!=="string")throw invalid();return BigInt(uint(v));});
  if(leaders.some((v,i)=>!v || i>0 && leaders[i-1]!<v))throw invalid();
  const other=BigInt(active-leaders.length),rest=observed-sum(leaders);
  if(rest<other || rest>other*(leaders.at(-1)??0n))throw invalid();
  const unseen=BigInt(size-scanned),remaining=total-observed;
  // Equal distribution of the remaining integer shares minimizes every top-k
  // sum. Concentrating them in one unseen capability maximizes each sum.
  // Only the five largest unseen balances can affect either reported bound.
  const flat=Array.from({length:Math.min(5,size-scanned)},(_,i)=>
    remaining/unseen+(BigInt(i)<remaining%unseen?1n:0n));
  const low=[...leaders,...flat].sort(descending);
  const high=[...leaders,remaining].sort(descending);
  function bounds(k:number) {
    const min=sum(low.slice(0,k)),max=sum(high.slice(0,k));
    return {min:String(min),max:String(max),minPct:percent(String(min),s.total),maxPct:percent(String(max),s.total)};
  }
  return {complete:scanned===size,coverage:percent(s.observed,s.total),
    more:scanned<size&&scanned<scanLimit,largest:bounds(1),topFive:bounds(5)};
}

export function verifiedConcentration(s:SupplierSnapshot,id:string,now:number,prior?:SupplierSnapshot) {
  const pin=marginPools.find(([pool])=>pool===id),v=s.source;
  if(!pin || s.pool!==id || s.network!=="mainnet" || s.protocol!=="deepbook" || s.asset!==pin[1] ||
    v.quality!=="chain" || !Number.isSafeInteger(v.checkpoint) || !(v.checkpoint!>0) ||
    !Number.isSafeInteger(v.observedAt) || !Number.isSafeInteger(v.fetchedAt) ||
    v.expiresAt>Math.min(v.fetchedAt,v.observedAt!)+120_000 || stale(v,now) ||
    s.scanned===0&&s.entries!==0)throw invalid();
  if(prior&&(prior.pool!==id || prior.source.checkpoint!==v.checkpoint || prior.source.observedAt!==v.observedAt ||
    prior.total!==s.total || prior.entries!==s.entries || prior.scanned>=s.scanned || prior.active>s.active ||
    s.active-prior.active>s.scanned-prior.scanned || BigInt(prior.observed)>BigInt(s.observed) ||
    prior.largest.some((n,i)=>s.largest[i]===undefined||BigInt(s.largest[i]!)<BigInt(n))))throw invalid();
  return concentration(s);
}
