import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowUpRight, Check, Copy, Info, RefreshCcw } from "lucide-react";
import { names, stale, type Activity, type Holding, type Network, type Pool, type Source, type Token } from "@citadel/liquidity/model";
import { D, pairName, short, SUI, USDC, units, type Numeric } from "@citadel/liquidity/money";
import { poolPath } from "./api";

export const Time = createContext(0);
export const useNow=()=>useContext(Time)||Date.now();
export const na="—";
export function fmt(x?:Numeric,digits=2,fixed=false) {
  if(x===undefined||x===null||x==="")return na;
  const d=new D(x);
  if(!d.isFinite())return na;
  if(!d.isZero()&&d.abs().lt(new D(10).pow(-digits)))return d.toSignificantDigits(4).toString();
  const [whole,fraction]=d.abs().toFixed(digits).split(".");
  const tail=fixed?fraction:fraction?.replace(/0+$/,"");
  return (d.lt(0)?"−":"")+whole!.replace(/\B(?=(\d{3})+(?!\d))/g,",")+(tail?"."+tail:"");
}
export function compact(x?:Numeric,digits=2) {
  if(x===undefined||x===null||x==="")return na;
  const n=new D(x);
  if(!n.isFinite())return na;
  const i=Math.max(0,Math.floor(n.e/3));
  if(i>4)return n.toExponential(digits);
  return fmt(n.div(new D(1000).pow(i)),digits)+["","K","M","B","T"][i];
}
export function usd(x?:Numeric,small=false) {
  if(x===undefined||x===null||x==="")return na;
  const n=new D(x);
  if(!n.isFinite())return na;
  return (n.lt(0)?"−$":"$")+(small?compact(n.abs()):fmt(n.abs(),2,true));
}
export function pct(n?:Numeric,dp=2) {
  const text=fmt(n,dp);
  return text===na?na:text+"%";
}
export const fee=(p:Pool)=>pct(new D(p.feePpm).div(10_000),4);
export const when=(at?:number,seconds=false)=>at?new Date(at).toISOString().slice(0,seconds?19:16).replace("T"," ")+" UTC":na;
export const tLabel=(n:Network)=>n==="mainnet"?"Mainnet":"Testnet";
export function ago(at:number,now:number) {
  const seconds=Math.max(0,Math.floor((now-at)/1000));
  return seconds<60?seconds+"s":seconds<3600?Math.floor(seconds/60)+"m":seconds<86400?Math.floor(seconds/3600)+"h":Math.floor(seconds/86400)+"d";
}
export function Heading({title,description,children,back}:{
  title:ReactNode;description?:ReactNode;children?:ReactNode;back?:ReactNode
}) {
  return <div className="gl-heading"><div>{back&&<div className="gl-back">{back}</div>}<h1>{title}</h1>
    {description&&<p>{description}</p>}</div>{children&&<div className="gl-flex">{children}</div>}</div>;
}
export function Panel({title,action,children,className=""}:{title?:ReactNode;action?:ReactNode;children:ReactNode;className?:string}) {
  return <section className={"gl-panel "+className}>{(title||action)&&<div className="gl-row gl-title"><h2>{title}</h2>{action}</div>}{children}</section>;
}
export function Metric({label,value,note,tone}:{label:ReactNode;value:ReactNode;note?:ReactNode;tone?:string}) {
  return <div className="gl-metric"><div>{label}</div><strong data-tone={tone}>{value}</strong>{note&&<small>{note}</small>}</div>;
}
export function Facts({items}:{items:[ReactNode,ReactNode][]}) {
  return <dl className="gl-facts">{items.map(([k,v],i)=><div key={i}><dt>{k}</dt><dd>{v??na}</dd></div>)}</dl>;
}
export function SourceLine({source,compact=false}:{source?:Source;compact?:boolean}) {
  const now=useNow();
  if(!source)return null;
  const at=source.observedAt??source.fetchedAt;
  const paused=stale(source,now);
  return <small className="gl-source" data-tone={paused?"warn":""} title={source.label+" · "+when(at,true)+(source.checkpoint?" · checkpoint "+source.checkpoint:"")}>
    <i/>{paused?"Stale · ":""}{compact?ago(at,now)+" ago":<>{source.label} · {source.quality} · {when(at,true)}{source.checkpoint?" · #"+source.checkpoint:""}</>}
  </small>;
}
export function Note({children,tone="info"}:{children:ReactNode;tone?:"warn"|"bad"|"good"|"info"}) {
  return <div className="gl-note" data-tone={tone} role={tone==="bad"?"alert":"status"}>
    {tone==="warn"||tone==="bad"?<AlertTriangle size={16}/>:tone==="good"?<Check size={16}/>:<Info size={16}/>}<div>{children}</div></div>;
}
export function Warnings({items}:{items:readonly (string|false|undefined)[]}) {
  const text=[...new Set(items.filter(Boolean))].join(" ");
  return text?<Note tone="warn">{text}</Note>:null;
}
export type ResultState={isFetching:boolean;isError:boolean;error:Error|null;refetch:()=>unknown;data?:unknown};
export function Load({query,name}:{query:ResultState;name:string}) {
  if(query.isFetching)return <div role="status" className="gl-loader"><span className="ring"/> {query.data?"Updating":"Loading"} {name}…</div>;
  return query.isError?<Note tone="bad">{name} · {query.error?.message||"Source unavailable."} {query.data?"Last successful read shown. ":""}
    <button className="gl-link" onClick={()=>void query.refetch()}><RefreshCcw size={13}/>Retry</button></Note>:null;
}
export function External({href,children,title}:{href:string;children:ReactNode;title?:string}) {
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" title={title}>{children} <ArrowUpRight size={13}/></a>;
}
export function Explore({id,network,kind="object",children}:{id:string;network:Network;kind?:"tx"|"object"|"account";children?:ReactNode}) {
  return <External href={"https://suiscan.xyz/"+network+"/"+kind+"/"+encodeURIComponent(id)} title={id}>{children??short(id)}</External>;
}
export function CopyId({text}:{text:string}) {
  const [msg,set]=useState("");
  return <span className="gl-copy"><code>{text}</code><button title="Copy identifier" aria-label="Copy identifier" onClick={async()=>{
    try{await navigator.clipboard.writeText(text);set("Copied");}catch{set("Select the text to copy");}
  }}><Copy size={13}/></button>{msg&&<small role="status">{msg}</small>}</span>;
}
export function TokenBadge({token}:{token:Token}) {
  const sui=token.type===SUI,usdc=token.type===USDC;
  const hue=token.type.split("").reduce((a,b)=>(a*31+b.charCodeAt(0))%360,0);
  return <span className="gl-coin" title={token.type} aria-hidden="true"
    style={{backgroundColor:sui?"#468bdf":usdc?"#206cbb":"hsl("+hue+" 37% 30%)"}}>
    {sui?<svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.8"><path d="M12 2C9 6 5 11 5 15a7 7 0 0 0 14 0c0-4-4-9-7-13Z"/><path d="M9 7c-1 7 9 6 8 13"/></svg>:
      usdc?<svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.6"><path d="M8 3a10 10 0 0 0 0 18m8 0a10 10 0 0 0 0-18m-1 6c-1-4-8-2-6 1 1 2 6 0 6 4 0 4-6 4-6 1m3-11v3m0 10v3"/></svg>:
        token.symbol.slice(0,2)}</span>;
}
export function Pair({p,sub,link=true}:{p:Pool;sub?:ReactNode;link?:boolean}) {
  return <div className="gl-pair"><span><TokenBadge token={p.a}/><TokenBadge token={p.b}/></span>
    <div>{link?<a title={p.id} href={poolPath(p)}>{pairName(p)}</a>:<strong>{pairName(p)}</strong>}
    <small>{sub??(names[p.protocol]+" · "+fee(p))}</small></div></div>;
}
export function Assets({items,empty="No verified amounts."}:{items?:Holding[];empty?:string}) {
  return items?.length?<div className="gl-assets">{items.map((h,i)=><div key={h.token.type+i}>
    <TokenBadge token={h.token}/><div><strong>{h.token.symbol}</strong><small title={h.token.type}>{short(h.token.type.split("::")[0]!)}</small></div>
    <div title={h.raw+" raw units · "+h.token.decimals+" decimals"}>{fmt(h.units,Math.min(h.token.decimals,8))}<small>{usd(h.usd)}</small></div>
  </div>)}</div>:<small>{empty}</small>;
}
export function ActivityList({items,pool}:{items:Activity[];pool:Pool}) {
  if(!items.length)return <small>No recent interactions were verified.</small>;
  return <div className="gl-log">{items.map((a,i)=>{
    const token=pool.rewards.find(r=>r.token.type===a.rewardType)?.token;
    return <div className="gl-row" key={a.digest+i}><div><strong>{a.event}</strong>
      <small>{when(a.at,true)}</small></div>
      <div>{a.a&&<span>{fmt(a.a,7)} {pool.a.symbol} </span>}{a.b&&<span>{fmt(a.b,7)} {pool.b.symbol}</span>}
      {a.rewardRaw&&<span>{token?fmt(units(a.rewardRaw,token.decimals),8)+" "+token.symbol:a.rewardRaw+" raw · "+short(a.rewardType??"")}</span>}
      {a.positionId&&<small>Position <Explore network={pool.network} id={a.positionId}/></small>}</div>
      <Explore kind="tx" network={pool.network} id={a.digest}/>
    </div>;
  })}<small>Up to 12 recent transactions and the first 10 events in each. Unclassified interactions link to the chain record.</small></div>;
}
export function Switch<T extends string>({label,items,value,onChange}:{label:string;items:readonly (readonly [T,string])[];value:T;onChange:(value:T)=>void}) {
  return <div className="gl-switch" role="group" aria-label={label}>{items.map(([key,text])=>
    <button key={key} aria-pressed={value===key} onClick={()=>onChange(key)}>{text}</button>)}</div>;
}
export function Hint({text}:{text:string}) {
  const id=useId();
  return <span className="gl-hint"><button type="button" aria-label="About this metric" aria-describedby={id}><Info size={13}/></button><span role="tooltip" id={id}>{text}</span></span>;
}
