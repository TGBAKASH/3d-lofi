import { useMemo, useState } from "react";
import { ArrowRight, Download } from "lucide-react";
import { stale, type Details, type Pool, type Position } from "@citadel/liquidity/model";
import { D } from "@citadel/liquidity/money";
import { breakdown, costLabels, feeWindow, field, netProjection, positionRates, sustainability,
  type AnnualCosts, type Breakdown, type Period, type PublicSample } from "@citadel/liquidity/yield";
import { path, poolPath, sampleAt, useDetails, useHistory, usePools } from "./api";
import { CatalogStatus, PoolPicker } from "./Pools";
import { Plot, portion } from "./Charts";
import { download } from "./download";
import { CopyId, Facts, fee, fmt, Heading, Load, Metric, Note, Pair, Panel, pct, SourceLine, Switch, usd, useNow, Warnings, when } from "./ui";

export function YieldBar({feeApr,incentiveApr,total}:{feeApr?:string;incentiveApr?:string;total?:string}) {
  return <div className="gl-alloc">
    <div className="gl-row">
      <span><i style={{background:"var(--ice)"}}/>Trading fees</span>
      <span>{pct(feeApr,3)}</span>
    </div>
    <div className="gl-row">
      <span><i style={{background:"var(--teal)"}}/>Token incentives</span>
      <span>{pct(incentiveApr,3)}</span>
    </div>
    {total&&new D(total).gt(0)&&<div className="gl-stack-bar" role="img" aria-label={"Fees "+pct(feeApr)+" and incentives "+pct(incentiveApr)}>
      <i style={{width:portion(feeApr!,total)+"%",background:"var(--ice)"}}/>
      <i style={{width:portion(incentiveApr!,total)+"%",background:"var(--teal)"}}/>
    </div>}
  </div>;
}
export function YieldSummary({p}:{p:Pool}) {
  const y=breakdown(p);
  const now=useNow();
  return <Panel title="Estimated pool APR" action={<a className="gl-link" href={poolPath(p,"yield")}>Inspect calculation <ArrowRight size={15}/></a>}>
    <div className="gl-row"><strong className="gl-number">{pct(y.total)}</strong><span className="gl-tag">{y.driver}</span></div>
    <YieldBar {...y}/>
    <small>24h activity after the protocol cut, plus configured emissions at current marks, divided by current TVL. Excludes individual costs.</small>
    <Warnings items={[y.sources.some(s=>stale(s,now))&&"Stale rate inputs.",...y.warnings]}/>
    <SourceLine source={p.market}/>
  </Panel>;
}
export function PositionYield({position:p}:{position:Position}) {
  const pool=p.pool;
  const detail=useDetails(p.protocol,pool.id,"hour",p.network==="mainnet");
  const priced=detail.data?.pool;
  const r=positionRates(p,priced);
  if(p.network==="testnet")return <Note>Testnet has no verified USD yield. Review token amounts in Accrued balances.</Note>;
  return <Panel title={p.kind==="vault"?"Underlying strategy yield":"Position yield"} action={<a className="gl-link" href={poolPath(pool,"yield")}>Pool methodology <ArrowRight size={15}/></a>}>
    <Load query={detail} name="market inputs"/>
    <div className="gl-grid">
      <div className="gl-stack">
        <div className="gl-row"><span>Estimated APR at current range</span><b className="gl-number">{pct(r.total)}</b></div>
        <YieldBar {...r}/>
      </div>
      <Facts items={[["Share of active liquidity",pct(r.sharePct,6)],["Modeled fees per day",usd(r.lp24)],
        ["Modeled annual incentives",usd(r.incentiveAnnual)],["Estimated unpaid fees",usd(r.unpaidFees)],["Estimated unpaid incentives",usd(r.unpaidIncentives)]]}/>
    </div>
    <p>{r.active?"This scenario holds the current active share fixed for all trading. It cannot establish past time in range.":"No new trading fees or incentives are modeled outside an active range."}
      {" "}The denominator is current deployed principal. {p.kind==="vault"?"Manager fees, rebalancing and compounding are excluded. Shareholders cannot claim these amounts directly.":"Unpaid balances already accrued are shown separately."}</p>
    <Warnings items={[...r.base.warnings.filter(w=>!w.includes("TVL")),!r.sharePct&&"Position and active liquidity could not be reconciled."]}/>
    <SourceLine source={priced?.market??pool.market}/>
  </Panel>;
}
export function CostForm({apr,onSave}:{apr?:string;onSave?:(value:unknown)=>void}) {
  const [capital,change]=useState("1000");
  const [costs,set]=useState<AnnualCosts>({gas:"",rebalance:"",compound:"",swaps:"",other:""});
  const [frequency,compound]=useState("12");
  let result:ReturnType<typeof netProjection>|undefined;
  try{result=netProjection(capital,apr,costs,Number(frequency));}catch{ /* incomplete numeric input */ }
  return <Panel title="Net projection" action={<span className="gl-tag">Hypothetical · 1 year</span>}>
    <p>Enter a capital amount and total annual costs in USD. Use zero only where a cost does not apply. This illustration holds APR and asset prices constant.</p>
    <div className="gl-fields">
      <label className="gl-field"><span>Starting capital</span><input inputMode="decimal" maxLength={28} value={capital} onChange={e=>change(e.target.value)}/></label>
      {(Object.keys(costLabels) as (keyof AnnualCosts)[]).map(k=><label className="gl-field" key={k}>
        <span>{costLabels[k]}</span><input aria-label={costLabels[k]+" per year"} inputMode="decimal" maxLength={28} value={costs[k]} placeholder="Unknown"
          onChange={e=>set({...costs,[k]:e.target.value})}/></label>)}
      <label className="gl-field"><span>APY compounding</span>
        <select value={frequency} onChange={e=>compound(e.target.value)}><option value="1">Annual</option><option value="12">Monthly</option><option value="52">Weekly</option><option value="365">Daily</option></select>
      </label>
    </div>
    {result?<><div className="gl-metrics">
      <Metric label="Simple gross income" value={usd(result.gross)}/><Metric label="Annual cost entries" value={usd(result.costs)} note={result.absent.length?"Partial":"User assumptions"}/>
      <Metric label="Net income" value={usd(result.net)}/><Metric label="Net APR" value={pct(result.netApr)}/>
      <Metric label="Gross APY" value={pct(result.grossApy)}/>
    </div>
    <small>{result.absent.length?"Missing "+result.absent.map(k=>costLabels[k].toLowerCase()).join(", ")+". ":""}Gross APY assumes full reinvestment {frequency} times a year at a fixed rate with no costs. Net APR is simple income less all entered annual costs. Neither includes market losses.</small>
    {onSave&&<button className="gl-link" onClick={()=>onSave({capital,costs,frequency,result})}><Download size={14}/>Export inputs and results</button>}</>:
    <Note tone="warn">Use positive capital and nonnegative decimal costs.</Note>}
  </Panel>;
}
function FeeHistory({d,samples}:{d:Details;samples:PublicSample[]}) {
  const [period,set]=useState<"1"|"7"|"30"|"90">("7");
  const periodDays=Number(period) as Period;
  const daily=useDetails(d.pool.protocol,d.pool.id,"day",periodDays>7);
  const data=periodDays>7?daily.data:d;
  const p=d.pool;
  const window=data&&feeWindow(p,data.candles,data.interval,periodDays,data.candleSource?.fetchedAt??data.source.fetchedAt,samples);
  const records=window&&data?data.candles.filter(c=>c.at>=window.start&&c.at<window.end):[];
  return <Panel title="Historical fee estimate" action={<Switch label="Fee observation period" items={[["1","24h"],["7","7D"],["30","30D"],["90","90D"]] as const} value={period} onChange={set}/>}>
    {periodDays>7&&<Load query={daily} name="completed days"/>}
    {data&&window&&<>
      <div className="gl-metrics"><Metric label="Trading volume" value={usd(window.volume,true)} note={window.coverage+" of "+window.required+" intervals"}/>
        <Metric label="Gross fees" value={usd(window.gross,true)} note={"At "+fee(p)+" today"}/>
        <Metric label="LP fees" value={usd(window.lp,true)} note="After protocol share"/>
        <Metric label="Annualized rate" value={pct(window.annualPct)} note={window.average?"Time-weighted TVL":"Current TVL proxy"}/>
      </div>
      <Plot label="Fees by interval" labels={records.map(c=>when(c.at).slice(5,16))} steps={records.map(c=>c.at)} bars
        format={v=>usd(v,true)} series={[{label:"Estimated LP fees",values:records.map(c=>c.volumeUsd===undefined||p.protocolSharePpm===undefined?undefined:
          new D(c.volumeUsd).mul(p.feePpm).mul(1000000-p.protocolSharePpm).div("1000000000000").toFixed())}]}/>
      <p>{when(window.start)} to {when(window.end)}. Uses today’s fee tier and protocol cut on completed {data.interval==="hour"?"hourly":"daily"} turnover.
        {" "}{window.average?"The calculation uses a time-weighted average capital base.":"Historical capital coverage is insufficient. The rate uses current TVL and can be distorted by recent changes."}</p>
      <Warnings items={[window.coverage<window.required&&"Incomplete USD turnover. Period totals and annualization are unavailable.",
        window.scheduleChanged&&"The fee schedule changed in this window. Rates are withheld and the fee bars illustrate today’s terms."]}/>
      <div className="gl-row">
        <SourceLine source={data.candleSource}/>
        <button className="gl-link" onClick={()=>download("glacier-fees-"+period+"d",{
          version:"glacier.fees.1",input:p,candles:data.candles,source:data.candleSource,history:samples,
          interval:data.interval,asOf:data.candleSource?.fetchedAt??data.source.fetchedAt,days:periodDays,output:window
        })}><Download size={14}/>Export period</button>
      </div>
    </>}
  </Panel>;
}
function RewardDetail({y}:{y:Breakdown}) {
  return <Panel title="Token incentives" action={<span className="gl-tag">Configured rates</span>}>
    {!y.programs.length&&<small>No reward slots decoded at this checkpoint.</small>}
    {y.programs.map(r=><div key={r.slot} className="gl-stack">
      <div className="gl-row"><strong>{r.reward.token.symbol} · slot {r.slot+1}</strong>
        <span className="gl-tag">{r.active?"Configured":"Inactive"}</span></div>
      <Facts items={[["Configured per second",fmt(r.reward.unitsPerSecond,10)],["Value per day",usd(r.dailyUsd)],
        ["Pool APR",pct(r.apr,4)],["Start / end",(r.reward.start?when(r.reward.start):"Unknown")+" / "+(r.reward.end?when(r.reward.end):"Unknown")]]}/>
      <details><summary>Emission data and mark</summary>
        <Facts items={[["Modeled units per day",fmt(r.perDay,8)],["USD mark",r.reward.token.usd?"$"+fmt(r.reward.token.usd,7):undefined],["Annual income",usd(r.annualUsd)]]}/>
        <SourceLine source={r.reward.token.mark}/><CopyId text={r.reward.token.type}/>
        <small>{r.reward.rawPerSecondX64} in Q64.64 · {r.reward.token.decimals} decimals</small></details>
    </div>)}
    <small>Only active, funded liquidity can earn. Each position’s unpaid balance appears separately in Portfolio. Future funding is unverified.</small>
  </Panel>;
}
export function YieldReport({data:d}:{data:Details}) {
  const p=d.pool,history=useHistory(p);
  const samples=history.data?.samples??[];
  const now=useNow();
  const y=useMemo(()=>breakdown(p),[p]);
  const signals=sustainability(p,y,samples,now,d.volume7d);
  return <>
    <Warnings items={[...p.warnings,...d.warnings,...y.warnings]}/>
    <div className="gl-grid">
      <Panel title="Projected pool APR" action={<span className="gl-tag">{y.driver}</span>}>
        <div className="gl-row"><strong className="gl-number">{pct(y.total)}</strong><small>{pct(y.dependency)} from incentives</small></div>
        <YieldBar {...y}/>
        <p>Trading fees reflect the last 24 hours. Subsidies use current emissions, capped at known expiry. Annualizing either assumes unchanged conditions.</p>
        <SourceLine source={p.market}/><SourceLine source={p.source}/>
      </Panel>
      <Panel title="Trading fees" action={<span className="gl-tag">{y.feeMethod}</span>}>
        <Facts items={[["24h volume",usd(p.volume24)],["Fee tier",fee(p)],["Gross fees",usd(y.gross)],
          ["Protocol cut",p.protocolSharePpm===undefined?undefined:pct(new D(p.protocolSharePpm).div(10_000))],["LP share · 24h",usd(y.lp24)],
          ["Current TVL",usd(p.tvl)],["Annualized LP rate",pct(y.feeApr,4)]]}/>
        <small>Pool-level proxy after the protocol cut, before individual expenses. Liquidity that stayed out of range earned no new swap fees.</small>
      </Panel>
    </div>
    <div className="gl-grid">
      <Panel title="Sustainability">
        {signals.map(s=><div key={s.id}><h3 data-tone={s.level==="watch"?"warn":s.level==="unknown"?"":"info"}>{s.label}</h3><p>{s.detail}</p></div>)}
        <details><summary>Assumptions and confidence</summary><p>Indexed turnover and marks are estimates. Smart contract parameters are chain observations. Incentive-led means at least half the modeled rate. Flags use a 15% TVL decline, a 30% activity decline, a 20% reward-price move or an expiry within seven days.</p></details>
      </Panel>
      <RewardDetail y={y}/>
    </div>
    <FeeHistory d={d} samples={samples}/>
    <Panel title="APR observations" action={<span className="gl-tag">Local history</span>}>
      <Load name="saved rates" query={history}/>
      {samples.filter(s=>field(s,"feeApr")||field(s,"incentiveApr")).length>=2?
        <Plot label="Projected APR history" labels={samples.map(s=>when(sampleAt(s)))} steps={samples.map(sampleAt)} format={v=>pct(v)}
          series={[{label:"Fees",values:samples.map(s=>field(s,"feeApr"))},{label:"Incentives",values:samples.map(s=>field(s,"incentiveApr"))}]}/>:
        <small>Two separate observations are needed. Historical fee proxies above use indexed turnover. This chart records rates only as the API observes them.</small>}
      {!!samples.length&&<SourceLine source={samples.at(-1)?.source}/>}
    </Panel>
    <CostForm apr={y.total} onSave={scenario=>download("glacier-yield-"+p.protocol+"-"+p.id.slice(2,10),{
      version:y.version,exportedAt:when(Date.now(),true),input:p,output:y,signals,history:samples,scenario,
      note:"Illustrative pool run rates. Assumes unchanged emissions and 24h fees. No wallet income or compounding guarantee."
    })}/>
  </>;
}
export function YieldPage({protocol,id}:{protocol?:"cetus"|"turbos";id?:string}) {
  const data=usePools();
  const target=id&&protocol?{id,protocol}:data.catalogs[0]?.pools[0]??data.pools[0];
  const query=useDetails(target?.protocol??"cetus",target?.id??"");
  const p=query.data?.pool;
  return <>
    <Heading title="Yield intelligence" description="Trace the return to its sources. Separate observed fees from configured incentives.">
      {p&&<a className="gl-button" href={poolPath(p)}>Inspect pool <ArrowRight size={15}/></a>}
      {p&&<a className="gl-button gl-primary" href={poolPath(p,"simulator")}>Simulate position</a>}
    </Heading>
    <Panel>
      <div className="gl-row">{p&&<Pair p={p}/>}
        <PoolPicker pools={data.pools} value={p} onPick={pool=>{location.hash=poolPath(pool,"yield");}}/></div>
      <CatalogStatus data={data}/><Load query={query} name="yield inputs"/>
    </Panel>
    {query.data&&<YieldReport data={query.data} key={query.data.pool.id}/>}
  </>;
}
