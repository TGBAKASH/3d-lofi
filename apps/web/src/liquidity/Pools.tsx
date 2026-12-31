import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowRight, Search, SlidersHorizontal } from "lucide-react";
import { names, stale, type Pool, type Venue } from "@citadel/liquidity/model";
import { D, pairName, short, sum } from "@citadel/liquidity/money";
import { path, poolPath, usePools, validId } from "./api";
import { compact, fee, fmt, Heading, Load, Metric, na, Pair, Panel, SourceLine, Switch, usd, useNow, Warnings } from "./ui";

type Catalog=ReturnType<typeof usePools>;
type Sort="tvl"|"volume24"|"feePpm"|"price"|"tick"|"liquidity";
type Filters={search:string;protocol:"all"|Venue;tvl:string;volume:string;tier:string;sort:Sort;desc:boolean;active:boolean};
const initial:Filters={search:"",protocol:"all",tvl:"",volume:"",tier:"",sort:"tvl",desc:true,active:false};
let last=initial;
export function matchPool(p:Pool,query:string) {
  const parts=query.trim().toLowerCase().split(/[\s/,]+/).filter(Boolean);
  const words=[p.id,p.a.symbol,p.b.symbol,p.a.type,p.b.type,p.protocol].map(v=>v.toLowerCase());
  return parts.every(s=>words.some(w=>w.includes(s)));
}
export function CatalogStatus({data,venue}:{data:Catalog;venue?:string}) {
  return <>{data.catalogs.filter(c=>!venue||venue==="all"||c.protocol===venue).map(c=><div key={c.protocol} className="gl-load">
    <Load query={c} name={names[c.protocol]+" pools"}/>
    <Warnings items={c.warnings}/>
  </div>)}</>;
}
export function TopPools({data,limit=5}:{data:Catalog;limit?:number}) {
  const top=data.pools.filter(p=>p.volume24!==undefined).sort((a,b)=>new D(b.volume24!).cmp(a.volume24!)).slice(0,limit);
  return <Panel title="Trading activity" action={<a className="gl-link" href={path("pools")}>Explore pools <ArrowRight size={15}/></a>}>
    <CatalogStatus data={data}/>
    {top.length>0&&<><div className="gl-scroll"><table className="gl-table"><thead><tr><th>Pool</th><th>TVL</th><th>24h volume</th><th>Updated</th></tr></thead>
      <tbody>{top.map(p=><tr key={p.id}><td><Pair p={p}/></td><td>{usd(p.tvl,true)}</td><td>{usd(p.volume24,true)}</td><td><SourceLine source={p.market} compact/></td></tr>)}</tbody>
    </table></div><small>Highest 24h volume in the {data.pools.length} loaded pools. Values come from Cetus and GeckoTerminal.</small></>}
  </Panel>;
}
export function PoolPicker({pools,value,onPick,label="Pool"}:{pools:Pool[];value?:Pool;onPick:(pool:Pool)=>void;label?:string}) {
  const choices=value&&!pools.some(p=>p.id===value.id)?[value,...pools]:pools;
  return <label className="gl-field"><span>{label}</span>
    <select value={value?.id??""} onChange={e=>{const next=choices.find(p=>p.id===e.target.value);if(next)onPick(next);}}>
      <option value="" disabled>Select pool</option>
      {choices.map(p=><option value={p.id} key={p.id}>{pairName(p)} · {names[p.protocol]} · {fee(p)} · {short(p.id)}</option>)}
    </select></label>;
}
export function Pools() {
  const data=usePools();
  const now=useNow();
  const [f,set]=useState(last);
  const update=(patch:Partial<Filters>)=>{last={...f,...patch};set(last);};
  const [more,expand]=useState(!!(f.tvl||f.volume||f.tier||f.active));
  const filters=data.pools.filter(p=>(f.protocol==="all"||p.protocol===f.protocol)&&matchPool(p,f.search)
    &&(!f.tvl||p.tvl!==undefined&&new D(p.tvl).gte(f.tvl))&&(!f.volume||p.volume24!==undefined&&new D(p.volume24).gte(f.volume))
    &&(!f.tier||String(p.feePpm)===f.tier)&&(!f.active||!p.paused&&p.liquidity!=="0"));
  const rows=filters.sort((a,b)=>{
    const x=a[f.sort],y=b[f.sort];
    if(x===undefined||y===undefined)return Number(x===undefined)-Number(y===undefined);
    return new D(x).cmp(y)*(f.desc?-1:1);
  });
  const sumFor=(k:"tvl"|"volume24")=>{
    const values=rows.map(p=>p[k]).filter(v=>v!==undefined);
    return {total:values.length?usd(sum(values),true):na,count:values.length};
  };
  const tvl=sumFor("tvl"),volume=sumFor("volume24");
  const id=validId(f.search.trim());
  const sortHead=(key:Sort,label:string)=><th aria-sort={f.sort===key?f.desc?"descending":"ascending":"none"}>
    <button onClick={()=>update({sort:key,desc:f.sort===key?!f.desc:true})}>{label}
      {key===f.sort&&(f.desc?<ArrowDown size={12}/>:<ArrowUp size={12}/>)}</button></th>;
  return <>
    <Heading title="Explore pools" description="Inspect market activity, trading costs and active liquidity across Sui Mainnet."/>
    <div className="gl-metrics">
      <Metric label="Matching pools" value={rows.length} note={data.pools.length+" loaded · Mainnet"}/>
      <Metric label="Total value locked" value={tvl.total} note={tvl.count+" priced pools"}/>
      <Metric label="24h volume" value={volume.total} note={volume.count+" reporting pools"}/>
      <Metric label="Active liquidity" value={rows.filter(p=>!p.paused&&p.liquidity!=="0").length} note="Unpaused with liquidity at spot"/>
    </div>
    <Panel>
      <div className="gl-row">
        <label className="gl-search"><Search size={16}/><input type="search" aria-label="Search pools" placeholder="Pair, coin type or pool ID" value={f.search} maxLength={320} onChange={e=>update({search:e.target.value})}/></label>
        <Switch label="Protocol" value={f.protocol} onChange={protocol=>update({protocol})} items={[["all","All"],["cetus","Cetus"],["turbos","Turbos"]] as const}/>
        <button className="gl-button" aria-expanded={more} onClick={()=>expand(!more)}><SlidersHorizontal size={15}/>Filters {Object.values([f.tvl,f.volume,f.tier,f.active]).filter(Boolean).length||""}</button>
        <button className="gl-link" onClick={()=>update(initial)}>Reset</button>
      </div>
      {more&&<div className="gl-fields">
        {(["tvl","volume"] as const).map(k=><label className="gl-field" key={k}><span>Minimum {k==="tvl"?"TVL":"24h volume"}</span>
          <select value={f[k]} onChange={e=>update({[k]:e.target.value})}><option value="">Any</option>{[1000,10000,100000,500000,1000000,5000000].map(x=><option key={x} value={x}>{usd(x,true)}</option>)}</select></label>)}
        <label className="gl-field"><span>Fee tier</span><select value={f.tier} onChange={e=>update({tier:e.target.value})}><option value="">All fees</option>
          {[...new Set([...data.pools.map(p=>p.feePpm),...(f.tier?[Number(f.tier)]:[])])].sort((a,b)=>a-b).map(x=><option key={x} value={x}>{new D(x).div(10000).toFixed()}%</option>)}</select></label>
        <label className="gl-check"><input type="checkbox" checked={f.active} onChange={e=>update({active:e.target.checked})}/>Active liquidity only</label>
      </div>}
      <CatalogStatus data={data} venue={f.protocol}/>
      {id&&<div className="gl-flex">Look up {short(id)} on {data.catalogs.map(c=><a className="gl-link" key={c.protocol} href={path("pool/"+c.protocol+"/"+id)}>{names[c.protocol]} <ArrowRight size={14}/></a>)}</div>}
      {!!rows.length?<div className="gl-scroll" tabIndex={0} role="region" aria-label="Pools and metrics">
        <table className="gl-table gl-pools"><thead><tr><th>Pair / protocol</th>{sortHead("tvl","TVL")}{sortHead("volume24","24h volume")}{sortHead("feePpm","Fee")}
          {sortHead("price","Spot B / A")}{sortHead("liquidity","Active L")}<th>Emissions</th><th>Observed</th></tr></thead>
          <tbody>{rows.map(p=><tr key={p.id}>
            <td><Pair p={p} sub={names[p.protocol]+" · "+short(p.id)}/></td>
            <td title={usd(p.tvl)}>{usd(p.tvl,true)}</td><td title={usd(p.volume24)}>{usd(p.volume24,true)}</td><td>{fee(p)}</td>
            <td title={p.price}>{fmt(p.price,6)}<small>Tick {p.tick}</small></td>
            <td title={p.liquidity}>{p.paused?<span data-tone="warn">Paused</span>:compact(p.liquidity,1)}</td>
            <td>{p.rewards.filter(r=>r.rawPerSecondX64!=="0").map(r=>r.token.symbol).join(", ")||na}</td>
            <td><SourceLine source={p.source} compact/>{p.market&&stale(p.market,now)&&<small data-tone="warn">Stale market</small>}</td>
          </tr>)}</tbody></table></div>:
          data.catalogs.some(c=>c.isFetching)?null:<div className="gl-blank">No matching pools on these pages. Adjust filters or load another page.</div>}
      <div className="gl-row"><small>Filters apply to loaded pages. Active L uses pair-specific liquidity units. Compare it within the same pair and decimals.</small>
        <div className="gl-flex">{data.catalogs.filter(c=>c.hasNextPage&&(f.protocol==="all"||f.protocol===c.protocol)).map(c=>
          <button className="gl-button" key={c.protocol} disabled={c.isFetching} onClick={()=>void c.fetchNextPage()}>More {names[c.protocol]}</button>)}</div></div>
      <div className="gl-flex">{data.catalogs.map(c=><SourceLine key={c.protocol} source={c.pools[0]?.market}/>)}</div>
    </Panel>
  </>;
}
export function Similar({pool}:{pool:Pool}) {
  const data=usePools();
  const related=data.pools.filter(p=>p.id!==pool.id&&[p.a.type,p.b.type].every(type=>type===pool.a.type||type===pool.b.type));
  return <Panel title="Same assets" action={<a href={path("pools")}>All pools →</a>}>
    <CatalogStatus data={data}/>
    {related.length?related.map(p=><div key={p.id} className="gl-row"><Pair p={p}/><span>{usd(p.tvl,true)} TVL</span><a href={poolPath(p)}>Inspect →</a></div>):
      <small>No other matching pool on the loaded pages.</small>}
  </Panel>;
}
