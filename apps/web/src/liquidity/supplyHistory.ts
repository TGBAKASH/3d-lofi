import { stale } from "@citadel/liquidity/model";
import { address, coinType, DAY, integer, uint } from "@citadel/liquidity/money";
import type { MarginPortfolio } from "@citadel/liquidity/margin";

interface Balance {
  pool:string;
  type:string;
  decimals:number;
  shares:string;
  raw:string;
}
export interface SupplySample {
  at:number;
  checkpoint:number;
  balances:Balance[];
}
export const supplyKey=(owner:string)=>"glacier.supply.v1.mainnet."+address(owner);
const limit=384;
const bucket=(at:number)=>Math.floor(at/900_000);

export function appendSupply(previous:SupplySample[],data:MarginPortfolio,owner:string,now:number) {
  const {observedAt:at,checkpoint}=data.source;
  if(data.partial||data.network!=="mainnet"||data.owner!==owner||!at||!checkpoint||stale(data.source,now))return previous;
  const last=previous.at(-1);
  if(last&&(last.checkpoint>=checkpoint||last.at>=at))return previous;
  const balances=new Map<string,Balance>();
  for(const {pool,amount,shares} of data.items) {
    if(pool.source.checkpoint!==checkpoint||pool.network!=="mainnet"||stale(pool.source,now))return previous;
    const {type,decimals}=pool.asset;
    const current=balances.get(pool.id)??{pool:pool.id,type,decimals,shares:"0",raw:"0"};
    if(current.type!==type||current.decimals!==decimals)return previous;
    current.shares=uint(BigInt(current.shares)+BigInt(uint(shares)));
    current.raw=uint(BigInt(current.raw)+BigInt(uint(amount)));
    balances.set(pool.id,current);
  }
  const keep=previous.filter(row=>row.at>now-120*DAY&&bucket(row.at)!==bucket(at));
  return [...keep,{at,checkpoint,balances:[...balances.values()]}].slice(-limit);
}

export function readSupply(text:string|null,now:number):SupplySample[]|null {
  if(text===null)return null;
  if(text.length>1_500_000)throw Error("History too large");
  const items=JSON.parse(text) as SupplySample[];
  if(!Array.isArray(items)||items.length>limit)throw Error("Invalid supply history");
  let last=0,checkpoint=0;
  for(const row of items) {
    last=integer(row.at,last+1,now+15_000);
    checkpoint=integer(row.checkpoint,checkpoint+1,Number.MAX_SAFE_INTEGER);
    if(typeof row.at!=="number"||typeof row.checkpoint!=="number"||!Array.isArray(row.balances)||row.balances.length>7)
      throw Error("Invalid observation");
    const pools=new Set<string>();
    for(const item of row.balances) {
      const id=address(item.pool);
      if(pools.has(id)||id!==item.pool||coinType(item.type)!==item.type||integer(item.decimals,0,38)!==item.decimals||
        uint(item.shares)!==item.shares||uint(item.raw)!==item.raw)throw Error("Invalid recorded amount");
      pools.add(id);
    }
  }
  return items.filter(row=>row.at>now-120*DAY);
}
