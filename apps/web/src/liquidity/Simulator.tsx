import { useMemo, useState } from "react";
import { ArrowRight, Download, RotateCcw } from "lucide-react";
import type { Pool, Position } from "@citadel/liquidity/model";
import { D, holding, pairName, SUI } from "@citadel/liquidity/money";
import { assumptions, marketFor, simulateSafely, simulationVersion, strategies, strategiesFor,
  type Assumptions, type Market, type Outcome, type Scenario, type Strategy } from "@citadel/liquidity/simulation";
import { breakdown } from "@citadel/liquidity/yield";
import { path, poolPath, useAccount, useDetails, usePools, usePositions, validId } from "./api";
import { Plot } from "./Charts";
import { download } from "./download";
import { BookExit } from "./Exit";
import { CatalogStatus, PoolPicker } from "./Pools";
import { WalletStatus } from "./Portfolio";
import { Facts, fmt, Heading, Load, Metric, Note, Panel, pct, SourceLine, usd, Warnings, when } from "./ui";
import "./simulator.css";

const moves=[-50,-30,-20,-10,0,10,20,30,50];
const shocks:[string,Partial<Assumptions>][]=[
  ["Divergence",{moveA:"-25",moveB:"15"}],["B depeg",{moveA:"0",moveB:"-10"}],
  ["Half volume",{volumeChange:"-50"}],["Price swing",{excursion:"40"}],
  ["Fee cut",{feeChange:"-50"}],["Incentives end",{rewardChange:"-100"}],
  ["Higher gas",{gas:"20"}],["Liquidity drain",{removed:"60",slippageBps:"50"}]
];
const curveMoves=Array.from({length:41},(_,i)=>-80+i*5);
function Input({label,value,set,locked=false,mode="decimal",max=38}:{label:string;value:string;set:(s:string)=>void;locked?:boolean;mode?:"decimal"|"text"|"numeric";max?:number}){
  return <label className="gl-field"><span>{label}</span>
    <input aria-label={label} inputMode={mode} autoComplete="off" value={value} readOnly={locked} maxLength={max} onChange={e=>set(e.target.value)}/>
  </label>;
}
function ScenarioCurve({scenario,move}:{scenario:Scenario;move:(value:string)=>void}) {
  const {inputs:i,market:m,strategy}=scenario;
  const {moveA,...base}=i;
  const config=JSON.stringify([m,base,strategy]);
  const results=useMemo(()=>curveMoves.map(change=>simulateSafely({...scenario,inputs:{...i,moveA:String(change)}}).result),[config]);
  const active=curveMoves.findIndex(n=>new D(moveA).eq(n));
  const selected=active<0?simulateSafely(scenario).result:undefined;
  const series=curveMoves.map((change,j)=>({change:String(change),r:results[j]}));
  if(selected&&new D(moveA).gte(-80)&&new D(moveA).lte(120)){
    series.push({change:moveA,r:selected});
    series.sort((x,y)=>new D(x.change).cmp(y.change));
  }
  const focus=series.findIndex(t=>new D(t.change).eq(moveA));
  return <div className="gl-stack">
    <Plot label="Projected price scenarios" height={235}
      focus={focus<0?undefined:focus} guide={series.findIndex(t=>t.change==="0")} labels={series.map(t=>pct(t.change)+" · "+m.a)}
      steps={series.map(t=>Number(t.change))} format={v=>usd(v,true)}
      series={[{label:"Hold",values:series.map(t=>t.r?.hold),color:"#a8a1f7"},
        {label:"LP",values:series.map(t=>t.r?.lp),color:"#6dbdff"},
        {label:"Net exit",values:series.map(t=>t.r?.net),color:"#6cdfbd"}]}
      onSelect={index=>move(series[index]!.change)}/>
    <small>Move the marker with arrow keys or select a point. The dashed line is a flat {m.a} price. {focus<0?"The entered move is outside this chart. ":""}Each point uses the same {m.b} change, fees, costs and price path assumptions.</small>
  </div>;
}
function Outcomes({result:r,market:m}:{result:Outcome;market:Market}) {
  const summary=r.state==="in"?"In range":r.state==="unbounded"?"Unbounded":r.state==="below"?"Below range":"Above range";
  return <>
    <div className="gl-metrics">
      <Metric label="Hold" value={usd(r.hold)} note="Original token amounts"/>
      <Metric label="LP principal" value={usd(r.lp)} note="Before earnings"/>
      <Metric label="Impermanent loss" value={pct(r.ilPct,3)} note={usd(r.il)+" vs hold"} tone={new D(r.il).lt(0)?"warn":"good"}/>
      <Metric label="Net exit" value={usd(r.net)} note={pct(r.returnPct)+" total return"}/>
    </div>
    <div className="gl-grid">
      <Panel title="Final composition" action={<span className="gl-tag" data-tone={r.state==="above"||r.state==="below"?"warn":"good"}>{summary}</span>}>
        <div className="gl-scroll"><table className="gl-table"><thead><tr><th>Asset</th><th>At entry</th><th>At exit</th><th>Final mark</th></tr></thead>
          <tbody>{(["a","b"] as const).map(k=><tr key={k}><td>{m[k]}</td><td>{fmt(r.opening[k],8)}</td><td>{fmt(r.closing[k],8)}</td>
            <td>{"$"+fmt(k==="a"?r.usdA:r.usdB,7)}</td></tr>)}</tbody></table></div>
        <Facts items={[
          ["Starting price",fmt(r.price,7)],["Midpoint",fmt(r.mid,7)],["Final "+m.b+" per "+m.a,fmt(r.end,7)],
          ["Modeled earning time",pct(r.activePct)],["Boundary crossings",r.crossings],["Active share when eligible",pct(r.activeSharePct,5)],
          ["Unallocated rounding balance",usd(r.idle)]
        ]}/>
        {r.range&&<small>Ticks {r.range.lower} to {r.range.upper} · Upper excluded · {r.range.liquidity} units of liquidity.</small>}
        {(r.state==="above"||r.state==="below")&&<Note tone="warn">At exit the range holds {r.state==="above"?m.b:m.a} only. Fee and incentive estimates include the part of the path spent in range.</Note>}
      </Panel>
      <Panel title="Net proceeds" action={<span className="gl-tag">{r.days} days</span>}>
        <Facts items={[
          ["Initial principal",usd(r.capital)],["LP principal at exit",usd(r.lp)],["New trading fees",usd(r.fees)],
          ["LP with trading fees",usd(r.withFees)],["New incentives",usd(r.rewards)],["LP with fees and incentives",usd(r.withRewards)],
          ["Gas / rebalance",usd(r.gas)+" / "+usd(r.rebalance)],["Exit swap / impact",usd(r.swap)+" / "+usd(r.impact)],
          ["Net exit",usd(r.net)],["Net difference vs hold",<span data-tone={new D(r.difference).lt(0)?"warn":"good"}>{usd(r.difference)}</span>],
          ["Prior balances",usd(r.carry)],["Cash including prior balances",usd(r.totalCash)]
        ]}/>
        <small>Prior fees and rewards are carried at a fixed entered value. They do not increase projected return. USD marks use pool price × {m.b} mark.</small>
      </Panel>
    </div>
  </>;
}
function Comparison({scenario,select}:{scenario:Scenario;select:(strategy:Strategy)=>void}) {
  const rows=strategiesFor(scenario);
  return <Panel title="Compare ranges" action={<span className="gl-tag">Same price path</span>}>
    <div className="gl-scroll" tabIndex={0} role="region" aria-label="Range comparison"><table className="gl-table">
      <thead><tr><th>Strategy</th><th>Efficiency</th><th>Active</th><th>Crossings</th><th>IL</th><th>Fees</th><th>Net vs hold</th></tr></thead>
      <tbody>{rows.map(({strategy,error,result:r})=><tr key={strategy}>
        <td><button className="gl-link" aria-pressed={strategy===scenario.strategy} onClick={()=>select(strategy)}>{strategies[strategy]}</button>
          {r?.range&&<small>{fmt(r.range.min,6)} – {fmt(r.range.max,6)}</small>}</td>
        {!r?<td colSpan={6}>{error}</td>:<>
          <td>{fmt(r.efficiency)}×</td><td>{pct(r.activePct,1)}</td><td>{r.crossings}</td><td>{pct(r.ilPct)}</td><td>{usd(r.fees)}</td><td>{usd(r.difference)}</td>
        </>}
      </tr>)}</tbody>
    </table></div>
    <p>Efficiency compares virtual liquidity at entry with full-range liquidity for the same capital. Narrow ranges can leave the market sooner. Each boundary crossing is a possible review point. The cost budget uses the entered count and keeps each range fixed.</p>
    <small>Every strategy uses its own starting composition for the hold benchmark. {scenario.market.current?"The current position keeps its actual size. Alternatives use the entered budget unless Current position is selected.":""}</small>
  </Panel>;
}
function Workbench({p,position,market}:{p?:Pool;position?:Position;market:Market}) {
  const [strategy,choose]=useState<Strategy>(position?"current":"medium");
  const [m,setMarket]=useState(market);
  const [i,set]=useState(()=>assumptions(market,p,position));
  const [at,stamp]=useState(Date.now);
  const [advanced,open]=useState(false);
  const update=(patch:Partial<Assumptions>)=>{set({...i,...patch});stamp(Date.now());};
  const updateMarket=(patch:Partial<Market>)=>{setMarket({...m,...patch});stamp(Date.now());};
  const select=(s:Strategy)=>{choose(s);stamp(Date.now());};
  const scenario={strategy,market:m,inputs:i};
  const {result:r,error}=simulateSafely(scenario);
  const y=p&&breakdown(p);
  const input=(k:keyof Assumptions,label:string)=><Input key={k} label={label} value={i[k]} set={v=>update({[k]:v})}/>;
  const move=(moveA:string)=>update({moveA});
  const chosen=position&&strategy==="current";
  const reset=()=>{setMarket(market);set(assumptions(market,p,position));select(position?"current":"medium");};
  const range=r?.range;
  const sui=p?.a.type===SUI&&r?.closing.rawA?holding(p.a,r.closing.rawA):
    p?.b.type===SUI&&r?.closing.rawB?holding(p.b,r.closing.rawB):undefined;
  const labels=Object.keys(strategies) as Strategy[];
  return <>
    <div className="gl-row">
      <div className="gl-switch" role="group" aria-label="Liquidity strategy">
        {labels.filter(k=>k!=="current"||!!position).map(k=><button aria-pressed={strategy===k} key={k} onClick={()=>select(k)}>{strategies[k]}</button>)}
      </div>
      <button className="gl-link" onClick={reset}><RotateCcw size={14}/>Reset assumptions</button>
    </div>
    <Warnings items={[...(p?.warnings??[]),p&&(!y?.feeApr||!y.incentiveApr)&&"One or more pool rates are unavailable. Missing income assumptions start at zero and can be edited.",
      m.paused&&"Pool paused. New earnings are set to zero.",position?.kind==="vault"&&"This holds the current wrapped range fixed and excludes manager actions.",
      position&&!position.fees&&"Existing claims could not be fully verified. Review prior balances before including them.",
      p&&m.observedAt!==p.source.observedAt&&"New pool data is available. Reset assumptions to use it."]}/>
    <div className="gl-grid gl-sim-grid">
      <Panel title="Scenario inputs" action={<span className="gl-tag">{p?"Observed pair":"Hypothetical"}</span>}>
        {!p&&<div className="gl-fields">
          <Input label="Token A" mode="text" value={m.a} set={a=>updateMarket({a})} max={18}/>
          <Input label="Token B" mode="text" value={m.b} set={b=>updateMarket({b})} max={18}/>
          <Input label="Spot B per A" value={m.price} set={price=>updateMarket({price})}/>
          <Input label="Tick spacing" mode="numeric" value={String(m.spacing||"")} set={v=>updateMarket({spacing:/^\d{1,6}$/.test(v)?Number(v):0})}/>
        </div>}
        {p&&<div><strong>{pairName(p)} · {fmt(m.price,7)} {m.b} per {m.a}</strong><small>{when(m.observedAt,true)} · Sui #{m.checkpoint}</small></div>}
        <div className="gl-fields">
          <Input label={"USD per "+m.b} value={m.usdB} set={usdB=>updateMarket({usdB})}/>
          {chosen?<Input label="Position USD" value={r?.capital?fmt(r.capital,6):"—"} set={()=>{}} locked/>:input("capital","Capital · USD")}
          {input("days","Days")}
          {input("moveA",m.a+" change %")}
          {input("moveB",m.b+" change %")}
          {input("excursion","Midpoint shock %")}
          {strategy==="custom"&&<>{input("min","Lower price")}{input("max","Upper price")}</>}
        </div>
        {range&&<small>Effective range {fmt(range.min,7)} to {fmt(range.max,7)} · Spacing {m.spacing}</small>}
        <small>{p?"The B mark and pool rates are editable assumptions.":"Hypothetical amounts use 9 decimals for A and 6 for B."} The midpoint shock changes the path without changing the final price.</small>
      </Panel>
      <Panel title="Hold or provide liquidity" action={<span className="gl-tag">Scenario · USD</span>}>
        {r?<ScenarioCurve scenario={scenario} move={move}/>:<Note tone="warn">{error}</Note>}
        <label className="gl-field"><span>Projected {m.a} change · {r?pct(i.moveA):"—"}</span>
          <input type="range" min="-80" max="120" step="1" aria-label="Projected token A change" value={r?Math.max(-80,Math.min(120,Number(i.moveA))):0} onChange={e=>move(e.target.value)}/></label>
        <div className="gl-presets">{moves.map(n=><button key={n} aria-pressed={String(n)===i.moveA} onClick={()=>move(String(n))}>{n>0?"+":""}{n}%</button>)}</div>
      </Panel>
    </div>
    <Panel title="Earnings and stress tests" action={<button className="gl-link" aria-expanded={advanced} onClick={()=>open(!advanced)}>{advanced?"Hide costs and factors":"Edit costs and factors"}</button>}>
      <div className="gl-fields">
        {input("feeApr","Pool fee APR %")}{input("incentiveApr","Pool incentive APR %")}{input("gas","Gas · USD")}{input("exitFeeBps","Exit swap fee · bp")}{input("slippageBps","Exit impact · bp")}
      </div>
      <div className="gl-presets">{shocks.map(([name,patch])=><button key={name} onClick={()=>{open(true);update(patch);}}
        aria-pressed={Object.entries(patch).every(([k,v])=>i[k as keyof Assumptions]===v)}>{name}</button>)}</div>
      {advanced&&<>
        <div className="gl-fields">
          {input("volumeChange","Volume change %")}{input("feeChange","Trading fee change %")}{input("rewardChange","Incentive change %")}{input("removed","Other liquidity removed %")}
          {input("rebalanceCount","Rebalances")}{input("rebalanceCost","USD per rebalance")}
          {input("collected","Collected fees · USD")}{input("unpaid","Unpaid fees · USD")}{input("priorRewards","Prior rewards · USD")}
        </div>
        <small>Shocks combine until reset. A 60% withdrawal increases the impact assumption by 2.5× and can change your share of active liquidity. No exit route or rebalance is executed.</small>
      </>}
      <small>All amounts are illustrative. Costs start at zero and remain excluded unless entered. A swap converts the final {m.a} balance to {m.b}. Other balances are marked in USD. 100 bp equals 1%.</small>
      {p&&<SourceLine source={p.market}/>}
    </Panel>
    {r&&<>
      <Outcomes result={r} market={m}/>
      <Comparison scenario={scenario} select={select}/>
      {sui&&<Panel title="Compare with current bids"><p>The exit chart uses your impact assumption. The desk below tests the projected SUI amount against current bids, independent of the future price scenario.</p><BookExit amount={sui}/></Panel>}
      <Panel title="Method and assumptions" action={<button className="gl-button" onClick={()=>download("glacier-scenario-"+at,{
        version:simulationVersion,at,scenario,result:r,comparison:strategiesFor(scenario),assumptions:[
          "Two linear price segments, constant pool economics during time in range, USD token B mark, static ticks.",
          "Exit sells A for B. User-entered costs and shocks. No transaction, prediction or guarantee."
        ]
      })}><Download size={15}/>Export scenario</button>}>
        <small>{when(at,true)} · {simulationVersion} · Scenario only</small>
        <p>{strategy==="standard"?"Equal-value constant product. Holding keeps the opening tokens. LP value changes by the square root of the relative move, adjusted for the B price.":"Concentrated liquidity uses fixed Q64.64 boundaries and integer token amounts. Custom prices snap outward to spacing. The upper tick is excluded."} Impermanent loss compares principal with the same tokens held. Net proceeds include only new earnings and specified costs.</p>
        <p>{r.allocation==="share"?"Current pool APR × TVL gives a pool income budget. The model assigns the position’s hypothetical share of active liquidity and holds other liquidity constant after the withdrawal shock.":"An entered pool APR is used as a capital-based proxy. There is no verified active liquidity denominator for this model."} Earnings count only the time spent in range along two linear price segments. Exposure to volatility, changes in depth, changing rewards, harvests and compounding can produce different results.</p>
        <details><summary>Exact inputs and output</summary><pre>{JSON.stringify({scenario,result:r},null,2)}</pre></details>
      </Panel>
    </>}
  </>;
}
function PoolWorkbench({protocol,id,position}:{protocol:"cetus"|"turbos";id:string;position?:Position}) {
  const q=useDetails(protocol,id);
  const p=q.data?.pool;
  const model=position?{...position.pool,market:p?.market,volume24:p?.volume24,grossFees24:p?.grossFees24,tvl:p?.tvl}:p;
  return <><Load query={q} name="scenario market"/>
    {model&&(!position||!q.isPending)&&<Workbench key={model.id+":"+position?.id} p={model} market={marketFor(model,position)} position={position}/>}</>;
}
export default function Simulator({first,second}:{first?:string;second?:string}) {
  const {owner}=useAccount();
  const data=usePools(),id=validId(first),poolId=validId(second);
  const positions=usePositions(!!id,false,id);
  const position=positions.positions.find(p=>p.id===id);
  const defaultPool=data.pools[0];
  const protocol=first==="cetus"||first==="turbos"?first:position?.protocol??(!first?defaultPool?.protocol:undefined);
  const selectedId=poolId??position?.pool.id??(!first?defaultPool?.id:undefined);
  const selected=position?.pool??data.pools.find(p=>p.id===selectedId);
  return <>
    <Heading title="Liquidity simulator" description="Compare a deposit with holding the same tokens under a price change.">
      <a className="gl-button" href="#risk">Execution desk <ArrowRight size={14}/></a>
    </Heading>
    <div className="gl-row"><div className="gl-flex">
      <a className="gl-button" href={path("portfolio")}>From portfolio</a>
      {selected&&<a className="gl-link" href={poolPath(selected)}>Source pool <ArrowRight size={14}/></a>}
    </div>
      <PoolPicker pools={data.pools} label="Use an observed pool" value={selected} onPick={p=>{location.hash=poolPath(p,"simulator");}}/></div>
    <CatalogStatus data={data}/>
    {id&&<WalletStatus data={positions}/>}
    {id&&!owner&&<Note>Select the position’s address in Portfolio to open this simulation.</Note>}
    {selectedId&&protocol?<PoolWorkbench protocol={protocol} id={selectedId} position={position}/>:
      !first&&data.catalogs.some(c=>c.isPending)?<small>Loading live Mainnet pools…</small>:
      !positions.loading&&(!id||owner)&&<Note tone="warn">Choose a live observed pool above to run a liquidity simulation.</Note>}
  </>;
}
