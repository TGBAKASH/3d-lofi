import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { borrowerShock, borrowerValue, type BorrowerHealth, type MarginAccount } from "@citadel/liquidity/borrower";
import { stale, type Token } from "@citadel/liquidity/model";
import { D, short, uint, units } from "@citadel/liquidity/money";
import { marginOptions, path, useAccount } from "./api";
import { useGuardian } from "./monitor";
import { Explore, Facts, fmt, Load, Metric, Note, Panel, pct, SourceLine, useNow, Warnings, when } from "./ui";

const tokenAmount=(raw:string,t:Token)=>fmt(units(raw,t.decimals),t.decimals)+" "+t.symbol;
const ratio=(value:string)=>fmt(units(value,9),9)+"×";
const dollars=(value:string)=>"$"+fmt(value,6);
const title=(a:MarginAccount)=>a.assets.map(t=>t.symbol).join(" / ");

function Risk({account:a,health:h}:{account:MarginAccount;health:BorrowerHealth}) {
  const [shock,setShock]=useState(0);
  const evidence=h.valuation!;
  const v=borrowerValue(a,h,evidence.prices);
  const distance=new D(v.distance).div(1e9);
  const base=a.assets[0].symbol,quote=a.assets[1].symbol;
  let projected:ReturnType<typeof borrowerShock>|undefined;
  try { projected=borrowerShock(a,h,shock); } catch { /* Unrepresentable scenario. */ }
  return <>
    <Note tone={v.below||v.atLimit?"bad":"warn"}>Liquidation can be permissionless and can happen without a grace period.
      {v.below?" This ratio is below the liquidation threshold.":v.atLimit?" This ratio is exactly at the threshold. A small change could cross it.":" A higher ratio gives more room, but a price change or accrued debt can erase it."}</Note>
    <div className="gl-metrics gl-borrower-metrics">
      <Metric label="Collateral value" value={dollars(v.assetsUsd)} note="Free and locked assets"/>
      <Metric label="Debt value" value={dollars(v.debtUsd)} note="Includes accrued interest"/>
      <Metric label="Risk ratio" value={(v.capped?"≥ ":"")+ratio(v.ratio)} tone={v.below?"bad":undefined} note={"Liquidatable below "+ratio(h.threshold)}/>
      <Metric label="Distance to threshold" value={(v.capped?"≥ ":"")+(distance.gt(0)?"+":"")+fmt(distance,9)+"×"} note="Ratio minus threshold"/>
    </div>
    <div className="gl-credit-stress">
      <label className="gl-row" htmlFor="gl-credit-shock">{base} price change <b>{pct(shock,0)}</b></label>
      <input type="range" id="gl-credit-shock" value={shock} min={-90} max={100} step={1}
        aria-valuetext={pct(shock,0)} onChange={e=>setShock(e.target.valueAsNumber)}/>
      <div className="gl-row"><span>Scenario ratio <strong data-tone={projected?.below?"bad":"info"}>
        {projected?(projected.capped?"≥ ":"")+ratio(projected.ratio):"Unavailable"}</strong></span>
        <button className="gl-link" onClick={()=>setShock(0)}>Reset price</button></div>
      {projected?.below&&<strong data-tone="bad">Scenario below liquidation threshold</strong>}
      <small>Only the {base} price changes. The {quote} price, balances, debt and thresholds stay fixed. Open orders, interest after this read and liquidation trades can change the outcome.</small>
    </div>
    <small>Oracle values at the simulated chain time {when(h.source.observedAt,true)}.
      {" "}{a.assets.map((asset,i)=>asset.symbol+" "+dollars(units(evidence.prices[i]!.raw,evidence.prices[i]!.decimals))).join(" · ")}.
      {" "}The protocol evaluates the ratio in the debt asset after conversion and rounding.</small>
  </>;
}
function AccountDetails({account:a,health:h}:{account:MarginAccount;health:BorrowerHealth}) {
  const {marginWatch,prefs}=useGuardian();
  const [expired,setExpired]=useState(false);
  const now=useNow();
  useEffect(()=>{
    const timer=setTimeout(()=>setExpired(true),Math.max(0,h.source.expiresAt-Date.now()));
    return ()=>clearTimeout(timer);
  },[h]);
  if(expired||stale(h.source,now))return <Note tone="warn">The margin check expired. Refresh to see current balances and risk.</Note>;
  const [base,quote]=a.assets;
  const i=a.debtSide;
  return <>
    <div className="gl-row"><h3>{title(a)}</h3><Explore id={a.id} network="mainnet">Manager {short(a.id)}</Explore></div>
    <Facts items={[
      ["Base assets",tokenAmount(h.balances[0],base)],["Quote assets",tokenAmount(h.balances[1],quote)],
      ["Debt incl. interest",i===null?"No outstanding debt":tokenAmount(h.debts[i],a.assets[i])],
      ["Borrow shares",i===null?"0":fmt(a.shares[i],0)],
      ["Liquidation threshold",ratio(h.threshold)],["Order book",<Explore network="mainnet" id={a.pool}/>],
    ]}/>
    {i!==null&&(h.valuation?<Risk account={a} health={h}/>:<Note tone="warn">The price check was unavailable. Liquidation risk is unknown. Balances and debt alone cannot establish a risk ratio. Liquidation may happen without notice.</Note>)}
    <SourceLine source={h.source}/>
    {!marginWatch.manager&&<>
      <p>Save this address, manager ID and alerts on this device. Guardian checks one manager every 20 seconds while Glacier is visible. The warning buffer is {prefs.rules.liquidationBuffer}% above the liquidation threshold. Checks can miss rapid changes.</p>
      <button className="gl-button" onClick={()=>marginWatch.start(a.id)}>Monitor margin account</button>
    </>}
  </>;
}

export function MarginAccounts() {
  const {owner}=useAccount();
  const {marginWatch}=useGuardian();
  const [open,setOpen]=useState(!!marginWatch.manager);
  const [manager,choose]=useState<string|undefined>(marginWatch.manager||undefined);
  const q=useQuery({...marginOptions(owner,manager),enabled:!!owner&&open,
    refetchOnMount:manager!==marginWatch.manager,refetchOnWindowFocus:false,refetchOnReconnect:false});
  if(!owner)return null;
  const data=q.data,selected=data?.accounts.find(a=>a.id===manager);
  return <Panel title="Margin accounts" action={<button className="gl-button" disabled={q.isFetching}
    onClick={()=>open?void q.refetch():setOpen(true)}>{open?"Refresh margin accounts":"Check margin accounts"}</button>}>
    {!open&&<p>Check the DeepBook registry for {short(owner)}. Select a manager to read collateral, debt and its liquidation threshold. No wallet approval is needed.</p>}
    {marginWatch.manager&&<div className="gl-row">
      <a className="gl-link" href={path("guardian")}>Guardian · monitoring {short(marginWatch.manager)} every 20s</a>
      <button className="gl-link" onClick={marginWatch.stop}>Stop margin monitoring and clear alerts</button>
    </div>}
    <Load name="margin accounts" query={q.isError?{...q,data:undefined}:q}/>
    {open&&data&&!q.isError&&<>
      <Warnings items={data.warnings}/>
      {!data.accounts.length&&!data.warnings.length&&<p>No DeepBook margin managers registered for this address.</p>}
      {data.accounts.length>0&&<label className="gl-field">Margin manager
        <select value={manager??""} onChange={e=>choose(e.target.value||undefined)}>
          <option value="">Select an account</option>
          {data.accounts.map(a=><option value={a.id} key={a.id}>{title(a)} · {short(a.id)} · {a.debtSide===null?"No debt":"Debt recorded"}</option>)}
        </select></label>}
      {selected&&data.health?<AccountDetails key={data.health.source.fetchedAt} account={selected} health={data.health}/>:<SourceLine source={data.source}/>}
    </>}
    {manager&&<button className="gl-link" onClick={()=>choose(undefined)}>Back to margin account list</button>}
  </Panel>;
}
