import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { names, type Details, type Pool, type Venue } from "@citadel/liquidity/model";
import { D, pairName, units } from "@citadel/liquidity/money";
import { path, poolPath, useDetails, useHistory } from "./api";
import { ActivityList, compact, CopyId, Explore, External, Facts, fee, fmt, Heading, Load, Metric, Note, Pair, Panel, pct, SourceLine, Switch, usd, Warnings, when } from "./ui";
import { Plot } from "./Charts";
import { Exit } from "./Exit";
import { Similar } from "./Pools";
import { YieldSummary } from "./Yield";
import { PoolGuardian, WatchButton } from "./Guardian";

export function Observations({pool:p}:{pool:Pool}) {
  const history=useHistory(p);
  const [metric,choose]=useState<"tvl"|"liquidity"|"volume"|"gross">("liquidity");
  const rows=history.data?.samples??[];
  const labels=rows.map(s=>when(s.source.observedAt??s.source.fetchedAt));
  return <Panel title="Saved observations" action={<Switch label="Saved pool metric" items={[["liquidity","Active L"],["tvl","TVL"],["volume","24h volume"],["gross","24h fees"]] as const}
    value={metric} onChange={choose}/>}>
    <Load query={history} name="pool history"/>
    {rows.length<2?<small>{rows.length?"First observation saved "+labels[0]+". ":""}The trend appears after two fresh observations in separate five-minute intervals.</small>:
      <Plot label="Observed pool history" labels={labels} series={[{label:metric==="liquidity"?"Active L":metric,values:rows.map(s=>s.values[metric]===undefined?undefined:String(s.values[metric]))}]}
        steps={rows.map(s=>s.source.observedAt??s.source.fetchedAt)} format={v=>metric==="liquidity"?compact(v):usd(v,true)}/>}
    <small>Samples collected by this API during reads. Missing intervals have no observations. Rolling 24h amounts overlap.</small>
  </Panel>;
}
export function Programs({p}:{p:Pool}) {
  return <Panel title="Reward programs">
    {p.rewards.length?p.rewards.map((r,i)=><div className="gl-row" key={r.token.type+i}>
      <div><strong>{r.token.symbol}</strong><small>{usd(r.token.usd)} mark</small></div>
      <div>{fmt(r.unitsPerSecond,9)} / s<small>{r.end?"Ends "+when(r.end):"End date unavailable"}</small></div>
      <details><summary>Coin</summary><CopyId text={r.token.type}/></details>
    </div>):<small>No reward entries in this pool snapshot.</small>}
    <small>Configured per-second emissions. Effective distribution depends on funding and eligible active liquidity.</small><SourceLine source={p.source}/>
  </Panel>;
}
export function Depth({data}:{data:Details}) {
  const {pool:p,depth}=data;
  const center=depth.findIndex(b=>p.tick>=b.tick&&p.tick<b.tick+p.spacing);
  return <Panel title="Liquidity depth" action={<span className="gl-tag">{depth.length} bands</span>}>
    {depth.length?<Plot label="Liquidity by tick" bars guide={center} focus={center} labels={depth.map(b=>"Tick "+b.tick+" · "+fmt(b.price,6))}
      series={[{label:"Active L",values:depth.map(b=>b.liquidity),color:"#5ec9bd"}]}/>:<small>Adjacent tick data unavailable.</small>}
    <small>White marks the active interval. Bars show liquidity units at each tick, reconstructed from net changes at one checkpoint. Executable amounts depend on direction, price and fees.</small>
    <SourceLine source={data.source}/>
  </Panel>;
}
export function PricePanel({data,interval,set}:{data:Details;interval:"hour"|"day";set:(v:"hour"|"day")=>void}) {
  const [metric,change]=useState<"price"|"volume">("price");
  const {pool:p,candles:c}=data;
  const price=metric==="price";
  return <Panel title={price?"Closing price":"Trading volume"} action={<Switch label="Time interval" value={interval} onChange={set}
    items={[["hour","7D · 1h"],["day","90D · 1d"]] as const}/>}>
    <Switch label="Market chart" value={metric} onChange={change} items={[["price","Price"],["volume","Volume"]] as const}/>
    <Plot label="Market history" labels={c.map(x=>when(x.at).slice(5,16))} steps={c.map(x=>x.at)} bars={!price}
      series={[{label:price?p.b.symbol+" per "+p.a.symbol:"USD",values:c.map(x=>price?x.price:x.volumeUsd)}]}
      format={n=>price?fmt(n,7):usd(n,true)}/>
    <small>Completed {interval==="hour"?"hourly":"daily"} intervals in UTC, labeled by start. {c.length} observations. Gaps can reflect missing trades.</small>
    <SourceLine source={data.candleSource}/>
  </Panel>;
}
export function Identity({pool:p}:{pool:Pool}) {
  return <Panel title="Pool identity" action={<External href={p.protocol==="cetus"?"https://cetus-1.gitbook.io/cetus-developer-docs/":"https://turbos.gitbook.io/turbos/"}>{names[p.protocol]} docs</External>}>
    <Pair p={p} link={false}/><CopyId text={p.id}/>
    <Facts items={[["Pool object",<Explore id={p.id} network={p.network}/>],["Created",when(p.createdAt)],
      ["Last mutation",p.lastTx?<Explore id={p.lastTx} network={p.network} kind="tx">{when(p.lastMutation,true)}</Explore>:undefined],
      ["Current tick / spacing",p.tick+" / "+p.spacing],["Active liquidity",p.liquidity],
      ["Protocol cut of fees",p.protocolSharePpm===undefined?undefined:pct(new D(p.protocolSharePpm).div(10000))],
      ["Current package",p.deployment?<Explore id={p.deployment.published} network={p.network}>Version {p.deployment.version}</Explore>:undefined]
    ]}/>
    {[p.a,p.b].map((token,i)=><details key={token.type}><summary>{token.symbol} · {usd(token.usd)} · {token.decimals} decimals</summary>
      <CopyId text={token.type}/><p>{units(i?p.reserveB:p.reserveA,token.decimals)} {token.symbol} in pool reserves.</p>
      <SourceLine source={token.mark}/></details>)}
    <SourceLine source={p.source}/><SourceLine source={p.market}/>
  </Panel>;
}
export function PoolDetail({protocol,id}:{protocol:Venue;id:string}) {
  const [interval,set]=useState<"hour"|"day">("hour");
  const query=useDetails(protocol,id,interval);
  const d=query.data,p=d?.pool;
  const back=<a href={path("pools")}><ArrowLeft size={14}/> Explore pools</a>;
  return <>
    <Heading title={p?pairName(p):"Pool details"} description={names[protocol]+" · Concentrated liquidity · Mainnet"} back={back}>
      {p&&<span data-tone={p.paused?"warn":"info"} className="gl-tag">{p.paused?"Paused":fee(p)+" fee"}</span>}
      {p&&<WatchButton p={p}/>}
      {p&&<a className="gl-button gl-primary" href={poolPath(p,"simulator")}>Simulate position</a>}
    </Heading>
    <Load query={query} name="pool and market history"/>
    {!d&&interval==="day"&&<button className="gl-link" onClick={()=>set("hour")}>Return to hourly data</button>}
    {d&&p&&<>
      <Warnings items={[...d.warnings,...p.warnings]}/>
      <div className="gl-metrics"><Metric label="Spot price" value={fmt(p.price,6)} note={p.b.symbol+" per "+p.a.symbol}/>
        <Metric label="Total value locked" value={usd(p.tvl,true)} note="Indexed estimate"/>
        <Metric label="24h volume" value={usd(p.volume24,true)} note="Rolling · USD"/>
        <Metric label="7d volume" value={usd(d.volume7d,true)} note="Complete intervals only"/></div>
      <div className="gl-grid"><PricePanel data={d} interval={interval} set={set}/><Depth data={d}/></div>
      <div className="gl-grid"><Identity pool={p}/><div className="gl-stack"><YieldSummary p={p}/><Programs p={p}/></div></div>
      <Similar pool={p}/>
      <Exit pool={p}/>
      <PoolGuardian d={d}/>
      <Observations pool={p}/>
      <Panel title="Recent activity"><ActivityList items={d.activity} pool={p}/></Panel>
    </>}
  </>;
}
