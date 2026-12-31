import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { names, type Network, type Pool, type Venue } from "@citadel/liquidity/model";
import { pairName } from "@citadel/liquidity/money";
import { check, defaults, levels, poolRisk, positionChecks, readRules, type Assessment, type Rules } from "@citadel/liquidity/risk";
import { reconcile, review, type Finding, type Incident, type Overrides } from "@citadel/liquidity/alerts";
import { detailOptions, key, marginOptions, marginPoolOptions, path, positionPath, request, reserveOptions, useAccount, usePositions, validId, type Sample } from "./api";
import { marginFinding } from "./marginMonitoring";
import { lendingObservations, watchedMarkets } from "./lendingMonitoring";
import { useNow } from "./ui";
import { useObservations } from "./snapshots";

export type WatchPool={protocol:Venue;id:string;name:string};
type GlobalPrefs={rules:Rules;overrides:Overrides;interval:number;pools:WatchPool[];lending:string[]};
const empty:GlobalPrefs={rules:defaults,overrides:{},interval:120,pools:[],lending:[]};
const root="glacier.guardian.v1.";
type Persistence<T>={value:T;error:string};
function cleanPrefs(raw:unknown):GlobalPrefs {
  const x=raw as GlobalPrefs;
  const overrides:Overrides={};
  for(const [id,v] of Object.entries(x.overrides??{}))if(/^[a-z0-9-]{1,60}$/.test(id)&&v&&(v==="off"||Object.hasOwn(levels,v)))overrides[id]=v;
  if(!Array.isArray(x.pools))throw Error();
  const pools=x.pools.filter(p=>!!validId(p.id)&&["cetus","turbos"].includes(p.protocol)&&typeof p.name==="string"&&p.name.length<120).slice(0,5);
  const lending=watchedMarkets(x.lending).map(p=>p.pool);
  return {rules:readRules(x.rules),overrides,interval:[60,120,300].includes(x.interval)?x.interval:120,pools,lending};
}
function incidents(raw:unknown):Incident[] {
  if(!Array.isArray(raw)||raw.length>350)throw Error();
  return raw.filter((x:Incident)=>typeof x.subject==="string"&&typeof x.label==="string"&&typeof x.target==="string"&&
    /^#glacier\/(pool\/(cetus|turbos)\/0x[a-f0-9]{64}|position\/0x[a-f0-9]{64}|portfolio|lending(?:\/0x[a-f0-9]{64})?|guardian|activity)$/.test(x.target)&&
    typeof x.check.title==="string"&&typeof x.check.detail==="string"&&typeof x.check.id==="string"&&Object.hasOwn(levels,x.check.severity)&&
    [x.started,x.last,x.ended,x.reviewed,x.unconfirmed].every(n=>n===undefined||Number.isSafeInteger(n)&&n>0&&n<=Date.now()+15000));
}
function read<T>(name:string,fallback:T,parse:(x:unknown)=>T):Persistence<T>{
  try {
    if(!name)return {value:fallback,error:""};
    const text=localStorage.getItem(name);
    if(text&&text.length>1_500_000)throw Error();
    return {value:text===null?fallback:parse(JSON.parse(text)),error:""};
  } catch {return {value:fallback,error:"Saved monitoring data could not be read. Check device storage."};}
}
function useLocal<T>(name:string,fallback:T,parse:(v:unknown)=>T) {
  const [record,set]=useState(()=>({name,...read(name,fallback,parse)}));
  const current=record.name===name?record: {name,...read(name,fallback,parse)};
  useEffect(()=>{
    function reload(e?:StorageEvent) {
      if(e&&e.key!==name&&e.key!==null)return;
      set({name,...read(name,fallback,parse)});
    }
    if(record.name!==name)reload();
    window.addEventListener("storage",reload);
    return ()=>window.removeEventListener("storage",reload);
  },[name]);
  const change=(value:T,remove=false)=>{
    if(!name)return;
    let error="";
    try {if(remove)localStorage.removeItem(name);else localStorage.setItem(name,JSON.stringify(value));}
    catch {error="Saving failed. This change is available only in the current tab.";}
    set({name,value,error});
  };
  return {...current,change};
}
const noRows:Incident[]=[];
function useJournal(name:string,findings:Finding[],allowed:boolean,overrides:Overrides,now:number,revision:string,ownership?:Parameters<typeof reconcile>[4]) {
  const saved=useLocal(name,noRows,incidents);
  useEffect(()=>{
    if(!allowed||!name||saved.error)return;
    const next=reconcile(saved.value,findings,now,overrides,ownership);
    if(JSON.stringify(next)!==JSON.stringify(saved.value))saved.change(next);
  },[name,revision,JSON.stringify(overrides),allowed]);
  return saved;
}
export type ObservedPool={subject:WatchPool;report?:Assessment;fetching:boolean;error?:string;historyError?:string;detailError?:string;ready:boolean;at:number};
const needsHistory=new Set(["withdrawal","tvl","volume","emission","reward-price"]);
export interface GuardianState {
  prefs:GlobalPrefs;setPrefs:(value:GlobalPrefs)=>void;
  watch:(p:Pool)=>void;removePool:(id:string)=>void;monitor:boolean;toggle:()=>void;watched:ObservedPool[];
  alerts:Incident[];mark:(id:string)=>void;forget:()=>void;errors:string[];
  portfolio:ReturnType<typeof usePositions>;last:number;
  walletFindings:Finding[];
  marginWatch:{manager:string;start:(id:string)=>void;stop:()=>void;finding?:Finding;error?:string;updating:boolean};
  lendingWatch:{items:ReturnType<typeof lendingObservations>;toggle:(id:string)=>void;updating:boolean;errors:string[]};
  notices:Finding[];submit:(finding:Finding)=>void;
}
const GuardianContext=createContext<GuardianState|null>(null);
export function useGuardian() {
  const v=useContext(GuardianContext);
  if(!v)throw Error("Guardian context missing");
  return v;
}
export const accountScope=(owner:string,network:Network)=>root+network+"."+owner;
export function GuardianProvider({children}:{children:ReactNode}) {
  const now=useNow();
  const {owner,network}=useAccount();
  const main=network==="mainnet";
  const settings=useLocal(root+"settings",empty,cleanPrefs);
  const prefs=settings.value;
  const {rules,interval,overrides}=prefs;
  const selection=owner?accountScope(owner,network):"";
  const wallet=useLocal(selection,false,v=>v===true);
  const monitor=!!owner&&wallet.value;
  // One opt-in manager per Mainnet address. Its polling and records are
  // independent of LP monitoring, and never start from the account list alone.
  const marginScope=main&&selection?selection+".margin":"";
  const savedManager=useLocal(marginScope,"",v=>validId(v)??"");
  const manager=marginScope?savedManager.value:"";
  const margin=useQuery({...marginOptions(manager?owner:undefined,manager||undefined),enabled:!!manager,
    refetchInterval:20_000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",refetchOnReconnect:"always"});
  const marginNow=Date.now();
  const finding=manager?marginFinding(manager,margin.isSuccess?margin.data:undefined,rules.liquidationBuffer,marginNow):undefined;
  const marginJournal=useJournal(marginScope?marginScope+".events":"",finding?[finding]:[],!!manager,
    overrides,marginNow,JSON.stringify(finding)??"");
  const marginWatch={
    manager,finding,error:margin.error?.message,updating:margin.isFetching,
    start:(id:string)=>{if(marginScope&&!manager&&validId(id)===id)savedManager.change(id);},
    stop:()=>{savedManager.change("",true);marginJournal.change([],true);},
  };
  // Public markets share one request per venue, regardless of how many assets
  // are monitored. A failed venue must not clear incidents using cached data.
  const lendingActive=main&&prefs.lending.length>0;
  const loans=useQuery({...marginPoolOptions,enabled:lendingActive});
  const reserves=useQuery({...reserveOptions,enabled:lendingActive});
  const checkedAt=Date.now();
  const lendingItems=lendingObservations(main?prefs.lending:[],loans.isSuccess?loans.data.items:undefined,
    reserves.isSuccess?reserves.data.items:undefined,rules.utilization,checkedAt);
  const lendingFindings=lendingItems.flatMap(p=>p.markets.map(m=>m.finding));
  const lendingJournal=useJournal(root+"lending",lendingFindings,lendingActive,overrides,checkedAt,JSON.stringify(lendingFindings));
  const lendingWatch={
    items:lendingItems,updating:loans.isFetching||reserves.isFetching,
    errors:[loans.error&&"DeepBook · "+loans.error.message,reserves.error&&"Suilend · "+reserves.error.message].filter((e):e is string=>!!e),
    toggle:(id:string)=>{
      if(!main||!watchedMarkets([id]).length)return;
      const existing=lendingItems.find(t=>t.id===id);
      const lending=existing?prefs.lending.filter(i=>i!==id):[...prefs.lending,id];
      setPrefs({...prefs,lending});
      if(existing)lendingJournal.change(lendingJournal.value.filter(e=>e.target!==existing.target),!lending.length);
    }
  };
  const positions=usePositions(monitor,monitor?interval*1000:false);
  const history=useObservations(monitor?positions.positions:[],monitor&&!positions.partial&&!positions.loading);
  const targets=main?prefs.pools:[];
  const details=useQueries({queries:targets.map(t=>({...detailOptions(t.protocol,t.id),refetchInterval:interval*1000}))});
  const trends=useQueries({queries:targets.map(t=>({
    queryKey:[key,"recent",t.protocol,t.id],retry:false,refetchInterval:interval*1000,staleTime:40_000,
    queryFn:({signal}:{signal:AbortSignal})=>request<{samples:Sample[]}>("history?"+new URLSearchParams({protocol:t.protocol,id:t.id,days:"2"}),signal)
  }))});
  const [notes,setNotes]=useState<{selection:string;data:Finding[]}>({selection,data:[]});
  const notices=selection===notes.selection?notes.data:[];
  const submit=(finding:Finding)=>setNotes(prev=>({selection,data:[...(prev.selection===selection?prev.data:[]).filter(f=>f.subject!==finding.subject).slice(-12),finding]}));
  const refresh=details.map((q,i)=>[q.status,q.dataUpdatedAt,q.errorUpdatedAt,trends[i]?.status,trends[i]?.dataUpdatedAt,trends[i]?.errorUpdatedAt,q.isFetching]).flat().join(".");
  const watched:ObservedPool[]=useMemo(()=>targets.map((subject,i)=>{
    const q=details[i]!,h=trends[i]!;
    const report=q.data?poolRisk(q.data,h.data?.samples??[],now,rules):undefined;
    return {subject,report,fetching:q.isFetching,error:q.error?.message??h.error?.message,historyError:h.error?.message,
      detailError:q.error?.message,ready:q.isSuccess&&h.isSuccess,at:q.dataUpdatedAt};
  }),[refresh,JSON.stringify(targets),JSON.stringify(rules),now]);
  const publicFindings:Finding[]=watched.map(({subject:t,report,error,detailError,historyError,ready})=>({
    subject:"mainnet:"+t.protocol+":"+t.id,label:t.name,target:path("pool/"+t.protocol+"/"+t.id),
    checks:[...(report?.checks??[]).map(c=>(detailError&&c.id!=="stale")||(historyError&&needsHistory.has(c.id))?
      {...c,state:"unknown" as const}:c),check("availability","Data provider unavailable",error?true:ready?false:undefined,
        "warning",error??"Both pool and history requests responded.",undefined,"observation")]
  }));
  const walletFindings:Finding[]=monitor?positions.positions.map(p=>{
    const failed=positions.reports.some(r=>r.section===(p.kind==="vault"?"vaults":p.protocol)&&r.isError);
    return {subject:"position:"+p.id,label:pairName(p.pool)+(p.kind==="vault"?" · vault":" · NFT"),target:positionPath(p),
      checks:positionChecks(p,!positions.partial&&!positions.loading&&!positions.unpriced?positions.concentrations.find(s=>s.id===p.id)?.pct:undefined,now,rules)
        .map(c=>failed&&c.id!=="position-stale"?{...c,state:"unknown" as const}:c)};
  }):[];
  if(monitor&&!positions.loading)walletFindings.push({subject:"positions",target:path("portfolio"),label:"Portfolio",
    checks:[check("ownership-read","Incomplete position data",positions.partial,"warning",
      "One or more sources failed or returned incomplete positions. Unconfirmed alerts remain open.",undefined,"observation")]});
  const bucket=Math.floor(now/30000);
  const revision=positions.reports.map(q=>[q.dataUpdatedAt,q.errorUpdatedAt].join(".")).join(".");
  const ownershipAt=positions.reports.every(q=>q.isSuccess&&q.data?.cachedAt!==undefined)?
    Math.min(...positions.reports.map(q=>q.data!.cachedAt!)):0;
  const ownership=monitor&&!positions.loading&&!positions.partial&&ownershipAt>0&&ownershipAt<=now&&now-ownershipAt<120_000?
    {checkedAt:ownershipAt,subjects:new Set(positions.positions.map(p=>"position:"+p.id))}:undefined;
  const publicJournal=useJournal(root+"markets",publicFindings,main&&targets.length>0&&!details.some(q=>q.isPending),overrides,now,refresh+":"+bucket+":"+JSON.stringify(prefs));
  const privateJournal=useJournal(selection?selection+".events":"",[...walletFindings,...notices],monitor&&!positions.loading,overrides,now,
    revision+":"+bucket+":"+(ownership?.checkedAt??0)+":"+JSON.stringify([rules,notices]),ownership);
  function setPrefs(value:GlobalPrefs){settings.change(cleanPrefs(value));}
  const removePool=(id:string)=>{
    if(!main)return;
    setPrefs({...prefs,pools:targets.filter(t=>t.id!==id)});
    publicJournal.change(publicJournal.value.filter(r=>!r.subject.endsWith(id)));
  };
  const watch=(p:Pool)=>{
    if(p.network!=="mainnet")return;
    const exists=targets.some(t=>t.id===p.id);
    if(!exists&&targets.length>=5)return;
    if(exists)return removePool(p.id);
    setPrefs({...prefs,pools:[...targets,{protocol:p.protocol,id:p.id,name:pairName(p)+" · "+names[p.protocol]}]});
  };
  const toggle=()=>{
    if(!selection)return;
    wallet.change(!monitor,monitor);
    if(monitor)privateJournal.change([],true);
  };
  const mark=(id:string)=>{
    for(const journal of [main?publicJournal:null,monitor?privateJournal:null,manager?marginJournal:null,lendingActive?lendingJournal:null])
      if(journal&&journal.value.length)journal.change(review(journal.value,id,Date.now()));
  };
  const forget=()=>{
    if(main){settings.change(empty,true);publicJournal.change([],true);lendingJournal.change([],true);}
    if(selection){wallet.change(false,true);privateJournal.change([],true);}
    if(marginScope)marginWatch.stop();
    setNotes({selection,data:[]});
  };
  const alerts=[...main?publicJournal.value.filter(r=>targets.some(t=>r.subject.endsWith(t.id))):[],...monitor?privateJournal.value:[],
    ...lendingJournal.value.filter(r=>lendingFindings.some(f=>f.subject===r.subject&&f.target===r.target)),
    ...manager?marginJournal.value.filter(r=>r.subject===finding?.subject):[]]
    .filter(r=>overrides[r.check.id]!=="off").sort((a,b)=>Number(!!a.ended)-Number(!!b.ended)||levels[b.check.severity]-levels[a.check.severity]||b.last-a.last);
  const last=Math.max(...watched.map(w=>w.at),...monitor?positions.reports.map(r=>r.dataUpdatedAt):[],0);
  return <GuardianContext.Provider value={{prefs,setPrefs,monitor,toggle,watch,removePool,watched,alerts,mark,forget,last,portfolio:positions,walletFindings,notices,submit,marginWatch,lendingWatch,
      errors:[settings.error,wallet.error,history.issue??"",publicJournal.error,privateJournal.error,savedManager.error,marginJournal.error,main?lendingJournal.error:""].filter(Boolean)}}>
    {children}
  </GuardianContext.Provider>;
}
