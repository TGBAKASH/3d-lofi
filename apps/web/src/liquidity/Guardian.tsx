import { useState } from "react";
import { ArrowRight, Bell, BellOff, Check as CheckIcon, Download, ShieldCheck } from "lucide-react";
import type { Details, Pool, Position } from "@citadel/liquidity/model";
import { D, short } from "@citadel/liquidity/money";
import { eventKey, type Incident, type Overrides } from "@citadel/liquidity/alerts";
import { defaults, dimensions, limits, poolRisk, positionChecks, readRules, type Assessment, type Check, type Rules } from "@citadel/liquidity/risk";
import { field } from "@citadel/liquidity/yield";
import { path, poolPath, sampleAt, useAccount, useHistory } from "./api";
import { Plot } from "./Charts";
import { download } from "./download";
import { useGuardian } from "./monitor";
import { marketRefresh } from "./lendingMonitoring";
import { PortfolioSummary, WalletAllocation, WalletStatus } from "./Portfolio";
import { Explore, External, Facts, fmt, Heading, Load, Metric, Note, Panel, pct, SourceLine, Switch, tLabel, usd, useNow, Warnings, when } from "./ui";
import "./guardian.css";

const tone=(c:Check)=>c.state==="triggered"?c.severity==="critical"?"bad":c.severity==="warning"?"warn":"info":"";
export function WatchButton({p}:{p:Pool}) {
  const {watched,watch}=useGuardian();
  const on=watched.some(w=>w.subject.id===p.id);
  return <div><button className="gl-button" aria-pressed={on} disabled={!on&&watched.length>=5} onClick={()=>watch(p)}>
    {on?<BellOff size={15}/>:<Bell size={15}/>}{on?"Stop monitoring":"Monitor pool"}</button>
    {!on&&watched.length>=5&&<small>Five pools selected. Remove one in Guardian.</small>}</div>;
}
export function Score({report:r}:{report:Assessment}) {
  return <div className="gl-risk">
    <div className="gl-row">
      <div><strong className="gl-number">{r.score??"—"}</strong> / 100 <span data-tone={r.status==="Critical"?"bad":r.status==="Lower signal"?"info":"warn"}>{r.status}</span></div>
      <div><strong>{pct(r.coverage,1)}</strong><small>Rule coverage</small></div>
    </div>
    {r.scores.map(s=><div key={s.id} className="gl-dimension">
      <span>{dimensions[s.id]}</span><span><i style={{width:(s.points??0)+"%",background:s.points===undefined?"transparent":s.points>=90?"var(--red)":s.points>=50?"var(--amber)":"var(--ice)"}}/></span>
      <b>{s.points??"—"}</b><small>{s.weight}% wt.</small>
    </div>)}
    <small>Higher values indicate more warning signals. A critical finding overrides the classification. No score is a safety guarantee.</small>
  </div>;
}
export function RuleList({checks,expanded=false}:{checks:Check[];expanded?:boolean}) {
  const issues=checks.filter(c=>c.state==="triggered");
  const render=(c:Check)=><div className="gl-rule" key={c.id}>
    <div className="gl-row"><strong>{c.title}</strong><span className="gl-tag" data-tone={tone(c)}>{c.state==="triggered"?c.severity:c.state}</span></div>
    <p>{c.detail}</p>
    <small>{c.basis}{c.points!==undefined?" · "+c.points+" points":""}{c.source?" · "+c.source.label+" · "+when(c.source.observedAt??c.source.fetchedAt,true):""}</small>
  </div>;
  return <div className="gl-rules">
    {issues.map(render)}
    {issues.length===0&&<small>No triggered rules among the available observations. Check missing coverage below.</small>}
    <details open={expanded||undefined}><summary>All other checks · {checks.length-issues.length} ({checks.filter(c=>c.state==="unknown").length} unknown)</summary>
      {checks.filter(c=>c.state==="unknown").map(render)}{checks.filter(c=>c.state==="clear").map(render)}</details>
  </div>;
}
export function PositionRisk({position,share}:{position:Position;share?:string}) {
  const {prefs,monitor}=useGuardian();
  const checks=positionChecks(position,share,useNow(),prefs.rules);
  return <Panel title="Position risk" action={<a className="gl-link" href={path("guardian")}>{monitor?"Review alerts":"Set up monitoring"} <ArrowRight size={14}/></a>}>
    <RuleList checks={checks}/>
  </Panel>;
}
export function RiskHistory({pool:p}:{pool:Pool}) {
  const query=useHistory(p,"risk");
  const rows=query.data?.samples??[];
  const [metric,set]=useState<"score"|"volatility"|"central"|"liquidityChange">("score");
  return <Panel title="Risk history" action={<Switch label="Risk observations" value={metric} onChange={set}
    items={[["score","Signal"],["volatility","Volatility"],["central","Concentration"],["liquidityChange","Liquidity Δ"]] as const}/>}>
    <Load query={query} name="risk observations"/>
    {rows.length>1?<Plot label="Risk observations" steps={rows.map(sampleAt)} labels={rows.map(s=>when(sampleAt(s)))}
      series={[{label:metric,values:rows.map(s=>field(s,metric))}]} format={v=>metric==="score"?fmt(v,1):pct(v)}/>:<small>
        {rows.length?"First assessment saved "+when(sampleAt(rows[0]!))+". ":""}A trend needs at least two observations from different five-minute intervals.</small>}
    <small>History uses default thresholds and hourly candle coverage. Personal settings change current signals only. Observations begin when this service sees the pool.</small>
    {rows.length>0&&<details><summary>Recent evidence</summary>
      {rows.slice(-12).reverse().map(row=><div className="gl-rule" key={sampleAt(row)}>
        <strong>{when(sampleAt(row))} · {row.values.status}</strong>
        <small>Flags · {field(row,"triggered")||"None"} · Price {fmt(field(row,"price"),7)} · Active L {field(row,"liquidity")}</small>
        {field(row,"tx")&&<Explore network={p.network} kind="tx" id={field(row,"tx")!}>Latest pool transaction at observation</Explore>}
      </div>)}
    </details>}
  </Panel>;
}
export function PoolGuardian({d}:{d:Details}) {
  const {prefs,watched}=useGuardian();
  const history=useHistory(d.pool);
  const now=useNow(),p=d.pool;
  const assessment=poolRisk(d,history.data?.samples??[],now,prefs.rules);
  const {metrics:m}=assessment;
  return <>
    <div className="gl-grid gl-top">
      <div className="gl-stack">
        <Panel title="Liquidity Guardian">
          <Score report={assessment}/>
          <small>{watched.some(w=>w.subject.id===p.id)?"Monitoring while Glacier is open. Stop monitoring removes this pool’s local alerts.":"Monitoring stores a public pool ID and alerts on this device."}</small>
          <a href={path("guardian")} className="gl-link">Guardian dashboard <ArrowRight size={14}/></a>
          <details><summary>Method and coverage</summary>
            <p>Each dimension takes its highest triggered point value. The total adds each value multiplied by its displayed weight. A stale pool, missing deployment, unknown dimension or coverage below 65% suppresses the total. Watch starts at 25 and Elevated at 55. Critical alerts take precedence. Unknown checks contribute no evidence.</p>
            <p>Protocol controls, dependencies and operational changes can lead to losses outside these checks.</p>
            <button className="gl-link" onClick={()=>download("glacier-risk-"+p.id.slice(2,10),{assessment,input:d,history:history.data?.samples??[],evaluatedAt:now})}><Download size={15}/>Export risk evidence</button>
          </details>
        </Panel>
        <Panel title="Exit depth">
          {m?<><Facts items={[["Spot band concentration",pct(m.central)],
            ...[m.down,m.up].map((side):[string,string]=>[side.token+" in · "+side.bands+" bands",fmt(side.input,6)+" · "+usd(side.usd,true)]),
            ["A → B price impact",pct(m.down.slip)],["B → A price impact",pct(m.up.slip)]]}/>
            <small>Independent walks to the edge of sampled liquidity in each direction. Impact compares average execution with spot and excludes fees. A real route can differ.</small>
          </>:<small>Depth could not be measured from this interval window.</small>}
        </Panel>
      </div>
      <Panel title="Rule evidence" action={<span className="gl-tag">{assessment.checks.filter(c=>c.state==="triggered").length} triggered</span>}>
        <Load query={history} name="risk baseline"/>
        <RuleList checks={assessment.checks}/>
        <details><summary>Contract and incident context</summary>
          {p.deployment&&<Facts items={[["Type origin",<Explore network={p.network} id={p.deployment.origin}/>],
            ["Pinned release",<Explore network={p.network} id={p.deployment.expected}/>],
            ["Latest release",<Explore network={p.network} id={p.deployment.published}/>],["Published",when(p.deployment.at,true)]]}/>}
          <p>Deployment identity is observed on Sui. Upgrade authority, admin powers and current audit coverage remain unverified. Pricing depends on external marks and indexers.</p>
          {p.protocol==="cetus"&&<External href="https://blog.sui.io/cetus-hack-community-vote/">Sui’s historical Cetus incident report</External>}
        </details>
        <SourceLine source={p.source}/>
      </Panel>
    </div>
    <RiskHistory pool={p}/>
  </>;
}

export function AlertList({rows,limit}:{rows:Incident[];limit?:number}) {
  const {mark}=useGuardian();
  return <div className="gl-rules">
    {rows.slice(0,limit).map(r=><div className="gl-rule" key={eventKey(r)}>
      <div className="gl-row"><span className="gl-flex"><span className="gl-tag" data-tone={r.ended?"":tone(r.check)}>{r.ended?"Resolved":r.check.severity}</span><strong>{r.check.title}</strong></span>
        {!r.ended&&(r.reviewed?<small>Reviewed</small>:<button className="gl-link" onClick={()=>mark(eventKey(r))}><CheckIcon size={14}/>Mark reviewed</button>)}</div>
      <a href={r.target}>{r.label} →</a>
      <p>{r.check.detail}</p>
      <small>Opened {when(r.started,true)} · {r.ended?"Cleared "+when(r.ended,true):"Last confirmed "+when(r.last,true)}
        {r.unconfirmed&&!r.ended&&" · Awaiting fresh evidence"}</small>
    </div>)}
    {!rows.length&&<small>No matching alerts in the selected history.</small>}
  </div>;
}
const labels:Record<string,string>={edge:"Range edge",outside:"Out of range",allocation:"Concentration",withdrawal:"Active liquidity decline",
  tvl:"Value decline",volume:"Trading anomaly",emission:"Reward changes",expiry:"Incentive expiry","reward-ended":"Incentive ended","peg-0":"A peg","peg-1":"B peg",
  package:"Package upgrade",marks:"Missing price",stale:"Expired data",availability:"Provider loss",subsidy:"Subsidy share",
  utilization:"High utilization",liquidation:"Liquidation risk",oracle:"Oracle freshness"};
export function Preferences() {
  const {prefs,setPrefs,forget}=useGuardian();
  const {network}=useAccount();
  const [values,set]=useState<Record<string,string>>(Object.fromEntries(Object.entries(prefs.rules).map(([k,v])=>[k,String(v)])));
  const [interval,change]=useState(prefs.interval);
  const [overrides,edit]=useState<Overrides>(prefs.overrides);
  const [feedback,show]=useState("");
  const [confirm,ask]=useState(false);
  return <Panel title="Monitoring settings" action={<span className="gl-tag">Pools and LPs · {prefs.interval}s refresh</span>}>
    <form className="gl-stack" onSubmit={e=>{
      e.preventDefault();
      const rules=readRules(values);
      if(Object.entries(values).some(([k,v])=>String(rules[k as keyof Rules])!==v)){show("Enter whole numbers within the displayed limits.");return;}
      setPrefs({...prefs,rules,overrides,interval});show("Settings saved on this device.");
    }}>
      <div className="gl-fields"><label className="gl-field"><span>Refresh frequency</span>
        <select aria-label="Refresh frequency" value={interval} onChange={e=>{change(Number(e.target.value));show("");}}>
          <option value="60">Every minute</option><option value="120">Every 2 minutes</option><option value="300">Every 5 minutes</option>
        </select></label>
        {(Object.keys(limits) as (keyof Rules)[]).map(k=>{
          const [label,min,max]=limits[k];
          return <label className="gl-field" key={k}><span>{label} ({min}–{max})</span>
            <input aria-label={label} type="number" step="1" min={min} max={max} value={values[k]} required onChange={e=>{set({...values,[k]:e.target.value});show("");}}/></label>;
        })}
      </div>
      <details><summary>Alert severity and muting</summary>
        <p>These choices affect the local alert list. Evidence and transaction checks always use their original severity.</p>
        <div className="gl-fields">{Object.entries(labels).map(([k,name])=><label key={k} className="gl-field"><span>{name}</span>
          <select value={overrides[k]??""} onChange={e=>{edit({...overrides,[k]:e.target.value as Overrides[string]});show("");}}>
            <option value="">Default</option><option value="notice">Notice</option><option value="warning">Warning</option>
            <option value="critical">Critical</option><option value="off">Mute</option>
          </select>
        </label>)}</div>
      </details>
      <div className="gl-flex">
        <button type="submit" className="gl-button gl-primary">Save monitoring settings</button>
        <button className="gl-link" type="button" onClick={()=>{
          set(Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,String(v)])));change(120);edit({});show("Defaults loaded. Save to apply.");
        }}>Load defaults</button>
        {feedback&&<small role="status">{feedback}</small>}
      </div>
    </form>
    <details><summary>Storage and removal</summary>
      <p>Pool and lending monitoring save public market IDs and incident history on this browser. Wallet monitoring saves the address, position IDs and related alerts. Margin monitoring is a separate opt-in for one manager per Mainnet address. It saves the manager ID and alert evidence. Closed incidents are retained up to 120 days, with a 350-entry limit per list. Stopping each monitor deletes its alert history. Valuation history is a separate opt-in in Portfolio.</p>
      {confirm?<div className="gl-flex"><button className="gl-button" onClick={()=>{forget();ask(false);show("Monitoring data cleared.");}}>Confirm clear</button>
        <button className="gl-link" onClick={()=>ask(false)}>Cancel</button></div>:
        <button className="gl-link" onClick={()=>ask(true)}>Clear {network==="mainnet"?"market settings and ":""}selected wallet alerts</button>}
    </details>
  </Panel>;
}
export function LendingStatus({compact=false}:{compact?:boolean}) {
  const {lendingWatch:w,prefs}=useGuardian();
  const {network}=useAccount();
  if(network!=="mainnet"||compact&&!w.items.length)return null;
  return <Panel title="Lending utilization" action={<a className="gl-link" href={path("lending")}>Compare markets →</a>}>
    {w.items.length?<><small>{w.updating?"Checking…":"Checks every "+marketRefresh/1000+" seconds while visible."}
      {" "}{prefs.overrides.utilization==="off"?"Alerts muted.":"Alert at "+prefs.rules.utilization+"% or above."}</small>
      <Warnings items={w.errors}/>
      {w.items.map(p=><div key={p.id} className="gl-rule">
        <div className="gl-row"><a href={p.target}>{p.symbol} lending pool →</a>
          {!compact&&<button className="gl-link" onClick={()=>w.toggle(p.id)}>Stop monitoring {p.symbol}</button>}</div>
        {p.markets.map(m=><div className="gl-row" key={m.name}>
          <span>{m.name} <strong data-tone={tone(m.check)}>{m.percent===undefined?"Unknown":
            m.check.state==="clear"&&new D(m.percent).toDecimalPlaces(3).eq(prefs.rules.utilization)?
              "<"+prefs.rules.utilization+"%":pct(m.percent,3)}</strong></span>
          {!compact&&<small>{m.check.source?when(m.check.source.observedAt,true):m.check.detail}</small>}
        </div>)}
      </div>)}
      {!compact&&<small>Stopping an asset clears its alerts from both markets. Missing readings leave open alerts unconfirmed.</small>}
    </>:<p>Choose an asset in Lending to monitor utilization separately on DeepBook and Suilend. No wallet is required.</p>}
  </Panel>;
}
export function MarginStatus({compact=false}:{compact?:boolean}) {
  const {marginWatch:m,prefs}=useGuardian();
  const {network}=useAccount();
  if(network!=="mainnet")return null;
  const risk=m.finding?.checks.find(c=>c.id==="liquidation");
  if(!m.manager&&compact)return null;
  return <Panel title="Margin monitoring" action={<a className="gl-link" href={path("lending")}>{m.manager?"Inspect account":"Choose a manager"} →</a>}>
    {m.manager?<><div className="gl-row"><strong>{m.finding?.label}</strong>
      <small>{m.updating?"Checking…":risk?.source?"Checked "+when(risk.source.observedAt,true):"Awaiting fresh evidence"}</small></div>
      <Warnings items={[m.error]}/>
      {risk?.state==="triggered"?<Note tone={risk.severity==="critical"?"bad":"warn"}>{risk.detail} Liquidation may occur without notice.</Note>:
        <p>{risk?.detail??"Current liquidation risk is unknown."}</p>}
      {!compact&&<>
        <small>Checks run every 20 seconds for the active address while Glacier is visible. Stopping clears this manager’s alerts. The margin check is independent of LP monitoring.</small>
        <button className="gl-button" onClick={m.stop}>Stop margin monitoring and clear alerts</button>
      </>}</>:
      <p>In Lending, select a DeepBook manager and turn on monitoring. The current warning buffer is {prefs.rules.liquidationBuffer}% above the liquidation threshold.</p>}
  </Panel>;
}
export function Guardian() {
  const {prefs,monitor,toggle,watched,alerts,removePool,portfolio:data,walletFindings,errors,last}=useGuardian();
  const {owner,network,watching}=useAccount();
  const [view,change]=useState<"active"|"closed"|"review">("active");
  const active=alerts.filter(a=>!a.ended);
  const rows=view==="active"?active:view==="closed"?alerts.filter(a=>a.ended):active.filter(a=>!a.reviewed);
  const elevated=watched.filter(w=>w.report&&["Critical","Elevated"].includes(w.report.status)).length;
  const findings=walletFindings.filter(f=>f.checks.some(c=>c.state==="triggered"));
  return <>
    <Heading title="Liquidity Guardian" description="Review changes in positions, markets and the sources behind each alert.">
      {network==="mainnet"&&<a className="gl-button gl-primary" href={path("pools")}>Explore pools <ArrowRight size={14}/></a>}
    </Heading>
    <Warnings items={errors}/>
    <div className="gl-metrics">
      <Metric label="Open alerts" value={active.length} note={active.filter(r=>!r.reviewed).length+" awaiting review"} tone={active.length?"warn":""}/>
      <Metric label="Monitored pools" value={watched.length} note={elevated+" elevated or critical"}/>
      <Metric label="Wallet checks" value={monitor?data.positions.length:"Off"} note={monitor?findings.length+" subjects flagged":tLabel(network)}/>
      <Metric label="Pool and LP refresh" value={prefs.interval+"s"} note={last?"Last read "+when(last,true):"No observations yet"}/>
    </div>
    <Note>Monitoring runs in this browser while Glacier is open and visible. Checks resume on focus. Browser suspension, data gaps and rate limits can delay alerts. No push delivery or automatic trading.</Note>
    <div className="gl-grid gl-top">
      <Panel title="Monitored pools" action={<span className="gl-tag">{watched.length} / 5</span>}>
        {!watched.length&&<><p>{network==="mainnet"?"Choose Monitor pool from a pool page to follow liquidity, price, yield and release changes.":"Switch to Mainnet to monitor public pools."}</p>
          {network==="mainnet"&&<a className="gl-link" href={path("pools")}>Choose a pool <ArrowRight size={14}/></a>}</>}
        {watched.map(w=><div key={w.subject.id} className="gl-rule">
          <div className="gl-row"><a href={path("pool/"+w.subject.protocol+"/"+w.subject.id)}>{w.subject.name} →</a>
            <button className="gl-link" onClick={()=>removePool(w.subject.id)}>Stop monitoring</button></div>
          <small>{short(w.subject.id)} · {w.fetching?"Updating…":when(w.at,true)}</small>
          <Warnings items={[w.error]}/>
          {w.report&&<><Score report={w.report}/>
            <Facts items={[["Active liquidity change",pct(w.report.change)],["TVL change",pct(w.report.tvlChange)],["Volume change",pct(w.report.delta)]]}/>
            <details><summary>Risk findings</summary><RuleList checks={w.report.checks}/></details></>}
        </div>)}
      </Panel>
      <Panel title="Wallet monitoring" action={<ShieldCheck size={20} color="var(--ice)"/>}>
        {owner?<><strong>{watching?"Watch only":"Connected"} · {short(owner)} · {tLabel(network)}</strong>
          <p>{monitor?"Stopping clears this address’s LP alerts.":"Save the selected address, position IDs and related alerts on this device. Only the active address is monitored."}</p>
          <button className="gl-button" onClick={toggle}>{monitor?"Stop wallet monitoring":"Monitor wallet"}</button></>:
          <><p>Connect a wallet or view a public address to monitor range changes and concentrated exposure.</p>
            <a href={path("portfolio")} className="gl-link">Select an address <ArrowRight size={14}/></a></>}
        {monitor&&<><WalletStatus data={data}/><PortfolioSummary data={data}/>
          {findings.map(f=><details key={f.subject}><summary>{f.label}</summary>
            <a href={f.target}>Review exposure →</a><RuleList checks={f.checks}/></details>)}
          {!!data.positions.length&&<WalletAllocation data={data}/>}</>}
      </Panel>
    </div>
    <div className="gl-grid gl-top"><LendingStatus/><MarginStatus/></div>
    <Panel title="Incident history" action={<Switch label="Incident status" value={view} onChange={change} items={[["active","Open"],["review","Unreviewed"],["closed","Resolved"]] as const}/>}>
      <AlertList rows={rows}/>
      <small>Reviewing an alert does not clear it. Missing observations leave the last finding unconfirmed.</small>
    </Panel>
    <Preferences/>
  </>;
}
