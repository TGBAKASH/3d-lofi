import { useEffect, useState } from "react";
import type { MarginPortfolio } from "@citadel/liquidity/margin";
import { units } from "@citadel/liquidity/money";
import { Plot } from "./Charts";
import { fmt, Panel, Warnings, when } from "./ui";
import { appendSupply, readSupply, supplyKey, type SupplySample } from "./supplyHistory";

export function SupplyTimeline({owner,data}:{owner:string;data?:MarginPortfolio}) {
  const key=supplyKey(owner);
  const [rows,setRows]=useState<SupplySample[]|null>(null);
  const [error,report]=useState<string>();
  const [selected,select]=useState<string>();
  function update(action:"load"|"enable"|"clear") {
    try {
      if(action==="clear"){
        localStorage.removeItem(key);setRows(null);report(undefined);return;
      }
      const now=Date.now();
      const saved=localStorage.getItem(key);
      let items=readSupply(saved,now);
      if(action==="enable"&&!items)items=[];
      if(items&&data)items=appendSupply(items,data,owner,now);
      if(items&&saved!==JSON.stringify(items))localStorage.setItem(key,JSON.stringify(items));
      setRows(items);report(undefined);
    }catch{
      setRows(null);report("Supply history could not be read or saved. Clear the saved data or check device storage.");
    }
  }
  useEffect(()=>{
    update("load");
    const reload=(e:StorageEvent)=>{if(e.key===key||e.key===null)update("load");};
    window.addEventListener("storage",reload);
    return ()=>window.removeEventListener("storage",reload);
  },[key,data]);
  const assets=new Map((rows??[]).flatMap(r=>r.balances.map(b=>[b.pool,b] as const)));
  const asset=assets.get(selected??"")??[...assets.values()][0];
  const symbol=(type:string)=>type.split("::")[2];
  const values=asset?rows?.map(r=>{
    const b=r.balances.find(x=>x.pool===asset.pool);
    if(!b)return "0";
    return b.type===asset.type&&b.decimals===asset.decimals?units(b.raw,b.decimals):undefined;
  }):undefined;
  return <Panel title="Supply history" action={rows||error?
    <button className="gl-link" onClick={()=>update("clear")}>Clear supply history</button>:
    <button className="gl-button" onClick={()=>update("enable")}>Save supply history</button>}>
    <Warnings items={[error]}/>
    {rows&&asset&&values?<><div className="gl-row">
      <label className="gl-flex">Asset <select aria-label="Saved supply asset" value={asset.pool} onChange={e=>select(e.target.value)}>
        {[...assets.values()].map(item=><option key={item.pool} value={item.pool}>{symbol(item.type)}</option>)}
      </select></label><small>{rows.length} saved {rows.length===1?"observation":"observations"}</small>
    </div>
    <Plot label="Observed supply balance" labels={rows.map(r=>when(r.at))} steps={rows.map(r=>r.at)}
      series={[{label:symbol(asset.type)!,values}]} format={v=>fmt(v,asset.decimals)}/>
    <small>Balance changes include deposits, withdrawals and transfers of supplier capabilities. Changes alone cannot establish interest earned.</small></>:
      rows&&<small>No complete observation with an active supply balance has been saved yet.</small>}
    <small>Optional device storage keeps the address, pool identifiers, shares, balances and checkpoints for up to 384 observations over 120 days. Only complete reads while visiting Lending are saved, at most once per 15-minute interval.</small>
  </Panel>;
}
