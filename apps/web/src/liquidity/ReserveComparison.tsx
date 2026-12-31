import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { suilendReserves } from "@citadel/liquidity/lendingMarkets";
import type { MarginPool } from "@citadel/liquidity/margin";
import { stale } from "@citadel/liquidity/model";
import { D, units } from "@citadel/liquidity/money";
import type { SuilendReserve } from "@citadel/liquidity/suilend";
import { path, reserveOptions } from "./api";
import { useGuardian } from "./monitor";
import { compact, Explore, fmt, Load, Note, Panel, pct, SourceLine, useNow, Warnings, when } from "./ui";

function Rates({pool:p,reserve:r}:{pool:MarginPool;reserve:SuilendReserve}) {
  const now=useNow();
  if(stale(p.source,now)||stale(r.source,now)||Math.abs(p.clock-r.clock)>60_000)
    return <Note tone="warn">Refresh both markets to compare rates. The observations expired or are more than a minute apart.</Note>;
  const {symbol,decimals}=p.asset;
  const m=p.metrics,s=r.metrics;
  const deep=units(m.supplyApr,7),sui=units(s.supplyApr,16);
  const gap=new D(sui).minus(deep);
  const max=D.max(deep,sui);
  const supplyBar=(n:string)=><><strong>{pct(n,4)}</strong>
    <span className="gl-apr-track"><span style={{width:max.isZero()?"0%":new D(n).div(max).mul(100).toFixed(4)+"%"}}/></span></>;
  const balance=(raw:string,extra=0)=>{
    const value=units(raw,decimals+extra);
    return <span title={fmt(value,decimals)+" "+symbol}>{compact(value,3)}</span>;
  };
  return <>
    <table className="gl-reserve-rates">
      <caption>{symbol} · Variable rates and balances</caption>
      <thead><tr><th scope="col">Market</th><th scope="col">DeepBook</th><th scope="col">Suilend</th></tr></thead>
      <tbody>
        <tr><th scope="row">Supply APR</th><td>{supplyBar(deep)}</td><td>{supplyBar(sui)}</td></tr>
        <tr><th scope="row">Borrow APR</th><td>{pct(units(m.borrowApr,7),4)}</td><td>{pct(units(s.borrowApr,16),4)}</td></tr>
        <tr><th scope="row">Utilization</th><td>{pct(units(m.utilization,7))}</td><td>{pct(units(s.utilization,16))}</td></tr>
        <tr><th scope="row">Supplied</th><td>{balance(m.accruedSupply)}</td><td>{balance(s.accruedSupplyWad,18)}</td></tr>
        <tr><th scope="row">Borrowed</th><td>{balance(m.accruedBorrow)}</td><td>{balance(s.accruedDebtWad,18)}</td></tr>
        <tr><th scope="row">Reserve cash</th><td>{balance(p.cash)}</td><td>{balance(r.cash)}</td></tr>
        <tr><th scope="row">Protocol spread</th><td>{pct(units(p.curve.spread,7))}</td><td>{pct(units(r.curve.spreadBps,2))}</td></tr>
      </tbody>
    </table>
    <div className="gl-reserve-gap">
      <strong>{gap.isZero()?"Equal supply APR":(gap.isPositive()?"Suilend":"DeepBook")+" supply APR is higher by "+fmt(gap.abs(),4)+" percentage points"}</strong>
      <p>Rates exclude incentives and deduct the protocol spread from supplier interest. Balances include estimated accrual in {symbol}. Reserve cash is shared. Limits and account rules can reduce withdrawals.</p>
    </div>
    <details className="gl-reserve-source">
      <summary>Sources and accounting</summary>
      <SourceLine source={p.source}/><SourceLine source={r.source}/>
      <p>Suilend deducts unclaimed fees before calculating utilization. Interest compounds each second. One cToken represents about {fmt(units(s.shareRatio,18),9)} {symbol}. Last interest update {when(r.updatedSeconds*1000,true)}.</p>
      <p>DeepBook uses the ratio of stored debt to supply and accrues simple interest between pool updates. The two chain reads can be at different checkpoints.</p>
      <div className="gl-flex"><Explore network="mainnet" id={p.id}>DeepBook pool</Explore>
        <Explore network="mainnet" id={r.market}>Suilend market · reserve {r.index}</Explore></div>
      <code>{r.asset.type}</code>
    </details>
  </>;
}

export function ReserveComparison({pools}:{pools:MarginPool[]}) {
  const [choice,choose]=useState<string>();
  const pool=pools.find(p=>p.id===choice)??(choice?undefined:pools[0]);
  const {lendingWatch,prefs}=useGuardian();
  const query=useQuery({...reserveOptions,refetchInterval:lendingWatch.items.length?false:reserveOptions.refetchInterval});
  const pin=suilendReserves.find(r=>r.pool===pool?.id&&r.type===pool.asset.type&&r.decimals===pool.asset.decimals);
  const reserve=query.data?.items.find(r=>r.id===pin?.id);
  const monitored=lendingWatch.items.some(item=>item.id===pool?.id);
  return <Panel title="Compare lending markets" action={(pools.length>1||!pool)&&
    <select className="gl-reserve-asset" aria-label="Comparison asset" value={pool?.id??""} onChange={e=>choose(e.target.value)}>
      {!pool&&<option disabled value="">Select asset</option>}
      {pools.map(p=><option key={p.id} value={p.id}>{p.asset.symbol}</option>)}
    </select>}>
    <Load name="Suilend reserves" query={query.isError?{...query,data:undefined}:query}/>
    <Warnings items={query.data?.warnings??[]}/>
    {query.data&&!query.isError&&(pool&&reserve?<Rates pool={pool} reserve={reserve}/>:
      <Note tone="warn">No verified match for this asset. Refresh both markets to try again.</Note>)}
    {pin&&<>
      <div className="gl-row">
        <button className="gl-button" aria-pressed={monitored} onClick={()=>lendingWatch.toggle(pin.pool)}>
          {monitored?"Stop monitoring "+pin.symbol:"Monitor "+pin.symbol+" utilization"}</button>
        <a className="gl-link" href={path("guardian")}>Guardian settings →</a>
      </div>
      <small>{monitored?"Monitoring DeepBook and Suilend. Stopping clears this asset’s local alerts.":
        "Checks both markets while Glacier is visible. Saves public market IDs and alerts on this device."}
        {" "}{prefs.overrides.utilization==="off"?"Utilization alerts are muted.":"Alert at "+prefs.rules.utilization+"% or above."}</small>
    </>}
  </Panel>;
}
