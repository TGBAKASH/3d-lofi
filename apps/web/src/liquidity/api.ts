import { createContext, useContext } from "react";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import type { Activity, Batch, Details, Network, Pool, Position, Source, Vault, Venue } from "@citadel/liquidity/model";
import { address } from "@citadel/liquidity/money";
import { portfolio } from "@citadel/liquidity/portfolio";
import type { BorrowerRead } from "@citadel/liquidity/borrower";
import { verifiedBorrower } from "./marginMonitoring";
import { checkedMarkets, checkedMarginPool, checkedReserve, marketRefresh } from "./lendingMonitoring";
import type { MarginPool } from "@citadel/liquidity/margin";
import type { SuilendReserve } from "@citadel/liquidity/suilend";

export const path = (page = "") => "#glacier" + (page ? "/" + page : "");
export const poolPath = (pool:Pool,page="pool") => path([page,pool.protocol,pool.id].join("/"));
export const positionPath = (p:Position,page="position") => path([page,p.id].join("/"));
export const validId=(value:unknown)=>{try{return address(value);}catch{return undefined;}};
export type Account = {
  network:Network; owner?:string; connected:string|null; watching:boolean;
  inspect:(address?:string)=>void; selectNetwork:(network:Network)=>void;
};
export const AccountContext = createContext<Account|null>(null);
export function useAccount() {
  const value=useContext(AccountContext);
  if(!value) throw Error("Wallet context missing");
  return value;
}
export async function request<T>(endpoint:string,signal?:AbortSignal,body?:object,ms=30_000):Promise<T> {
  let response:Response;
  const timeout=AbortSignal.timeout(ms);
  try {
    response=await fetch("/api/liquidity/"+endpoint,{
      signal:signal?AbortSignal.any([timeout,signal]):timeout,cache:"no-store",credentials:"omit",redirect:"error",
      referrerPolicy:"no-referrer",
      ...body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{}
    });
  } catch {
    throw Error(timeout.aborted?"The request timed out. Retry when the provider responds.":"Could not reach the local liquidity service.");
  }
  if(!response.headers.get("content-type")?.includes("application/json"))throw Error("The liquidity API is unavailable.");
  const data=await response.json();
  if(!response.ok || !data || typeof data!=="object")throw Error(typeof data?.error==="string"?data.error:"The provider could not verify this request.");
  return data;
}
const publicRead={retry:false,staleTime:40_000,gcTime:180_000} as const;
export const privateRead={retry:false,staleTime:25_000,gcTime:0} as const;
export const key="liquidity";
function marketOptions<T extends MarginPool|SuilendReserve>(endpoint:string,validate:(row:T)=>T) {
  return {...publicRead,queryKey:[key,endpoint],staleTime:30_000,refetchInterval:marketRefresh,
    refetchIntervalInBackground:false,refetchOnWindowFocus:"always" as const,refetchOnReconnect:"always" as const,
    queryFn:async({signal}:{signal:AbortSignal})=>checkedMarkets(await request<Batch<T>>(endpoint,signal),validate)};
}
export const marginPoolOptions=marketOptions("margin-pools",checkedMarginPool);
export const reserveOptions=marketOptions("suilend-reserves",checkedReserve);
export function marginOptions(owner?:string,manager?:string) {
  return {...privateRead,queryKey:[key,"margin-accounts",owner,manager],staleTime:0,
    queryFn:async({signal}:{signal:AbortSignal})=>{
      if(!owner)throw Error("Select a Mainnet address.");
      const d=await request<BorrowerRead>("margin-accounts",signal,{network:"mainnet",owner,manager});
      return verifiedBorrower(d,owner,manager,Date.now());
    }};
}
export function useCatalog(protocol:Venue,enabled=true) {
  const query=useInfiniteQuery({
    ...publicRead,queryKey:[key,"catalog",protocol],enabled,initialPageParam:0,
    queryFn:async({pageParam,signal})=>{
      const batch=await request<Batch<Pool>>("pools?protocol="+protocol+"&page="+pageParam,signal);
      if(batch.items.some(p=>p.protocol!==protocol||p.network!=="mainnet"||!validId(p.id)))throw Error("Inconsistent pool identities.");
      return batch;
    },
    getNextPageParam:page=>page.next
  });
  const pages=query.data?.pages??[];
  const pools=[...new Map(pages.flatMap(p=>p.items).map(p=>[p.id,p])).values()];
  return {...query,pools,warnings:pages.flatMap(p=>p.warnings),total:pages[0]?.total,protocol};
}
export function usePools(visible=true) {
  const cetus=useCatalog("cetus",visible);
  const turbos=useCatalog("turbos",visible);
  return {pools:[...cetus.pools,...turbos.pools],catalogs:[cetus,turbos]};
}
export function useVaults(enabled=true) {
  return useQuery({...publicRead,queryKey:[key,"vaults"],enabled,
    queryFn:({signal})=>request<Batch<Vault>>("vaults",signal)});
}
export function detailOptions(protocol:Venue,id:string,interval:"hour"|"day"="hour") {
  return {...publicRead,queryKey:[key,"pool",protocol,id,interval],queryFn:async({signal}:{signal:AbortSignal})=>{
    const d=await request<Details>("pool?"+new URLSearchParams({protocol,id,interval}),signal);
    if(d.pool.id!==id||d.pool.protocol!==protocol||d.pool.network!=="mainnet"||d.network!=="mainnet"||d.interval!==interval)
      throw Error("Pool identity mismatch.");
    return d;
  }};
}
export function useDetails(protocol:Venue,id:string,interval:"hour"|"day"="hour",enabled=true) {
  return useQuery({...detailOptions(protocol,id,interval),enabled:enabled&&!!validId(id)});
}
export type Sample=import("@citadel/liquidity/yield").PublicSample;
export const sampleAt=(s:Sample)=>s.source.observedAt??s.source.fetchedAt;
export function useHistory(p:Pool,kind="pool") {
  return useQuery({...publicRead,queryKey:[key,"history",p.protocol,p.id,kind],enabled:p.network==="mainnet",
    queryFn:({signal})=>request<{samples:Sample[]}>("history?"+new URLSearchParams({protocol:p.protocol,id:p.id,days:"120",kind}),signal)});
}
export function usePositions(enabled=true,refresh:number|false=false,target?:string) {
  const {owner,network}=useAccount();
  const sections=network==="mainnet"?["cetus","turbos","vaults"] as const:["cetus"] as const;
  const queries=useQueries({queries:sections.map(protocol=>({
    ...privateRead,queryKey:[key,"positions",network,owner,protocol],enabled:enabled&&!!owner,refetchInterval:refresh,
    queryFn:async({signal}:{signal:AbortSignal})=>{
      const batch=await request<Batch<Position>>("positions",signal,{owner,network,protocol},45_000);
      if(batch.items.some(p=>p.network!==network||p.owner!==owner||!validId(p.id)||p.pool.network!==network||
        p.pool.protocol!==p.protocol||(protocol==="vaults"?p.kind!=="vault"||p.protocol!=="cetus":p.kind!=="direct"||p.protocol!==protocol)))
        throw Error("Position identity mismatch. Refresh this account.");
      return batch;
    }
  }))});
  const reports=queries.map((query,i)=>({...query,section:sections[i]!}));
  const entries=owner&&enabled?reports.flatMap(r=>r.data?.items??[]):[];
  const listing=!!owner&&enabled&&reports.some(q=>q.isPending);
  const partial=reports.some(r=>r.isError||r.data?.partial);
  const lookup=!!owner&&enabled&&!!target&&!!validId(target)&&partial&&!listing&&!entries.some(p=>p.id===target);
  const direct=useQuery({...privateRead,queryKey:[key,"position",network,owner,target],enabled:lookup,
    queryFn:async({signal})=>{
      const p=await request<Position>("position",signal,{owner,network,id:target});
      if(p.id!==target||p.owner!==owner||p.network!==network||p.pool.network!==network||p.kind!=="direct"||
        p.pool.protocol!==p.protocol||!(p.protocol==="cetus"||network==="mainnet"&&p.protocol==="turbos")||
        !validId(p.pool.id)||!p.source.checkpoint||p.source.checkpoint!==p.pool.source.checkpoint)
        throw Error("Direct position identity mismatch.");
      return p;
    }});
  const extra=lookup&&direct.isSuccess?direct.data:undefined;
  return {...portfolio(extra?[...entries,extra]:entries),reports,loading:listing||lookup&&direct.isPending,
    partial,failed:!extra&&reports.every(r=>r.isError),lookup:lookup?direct:undefined};
}
export function useActivity(p:Position) {
  return useQuery({...privateRead,queryKey:[key,"transactions",p.network,p.owner,p.id],
    queryFn:({signal})=>request<{source:Source;activity:Activity[]}>("activity",signal,
      {network:p.network,protocol:p.protocol,id:p.pool.id,position:p.vault?.wrapped??p.id})});
}
