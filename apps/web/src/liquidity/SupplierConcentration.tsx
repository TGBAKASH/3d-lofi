import { useEffect, useRef, useState } from "react";
import { scanBatch, scanLimit, verifiedConcentration, type SupplierSnapshot } from "@citadel/liquidity/concentration";
import type { MarginPool } from "@citadel/liquidity/margin";
import { stale } from "@citadel/liquidity/model";
import { D } from "@citadel/liquidity/money";
import { request } from "./api";
import { Facts, fmt, Note, Panel, pct, SourceLine, useNow } from "./ui";

type Reading={snapshot:SupplierSnapshot;metrics:ReturnType<typeof verifiedConcentration>};
function shares(b:Reading["metrics"]["largest"]) {
  if(!b.minPct || !b.maxPct)return "—";
  if(b.min===b.max)return pct(b.minPct,2);
  // Round outwards so displayed endpoints still enclose the true value.
  return pct(new D(b.minPct).toDecimalPlaces(2,D.ROUND_FLOOR))+" – "+
    pct(new D(b.maxPct).toDecimalPlaces(2,D.ROUND_CEIL));
}

function Evidence({reading:{snapshot:s,metrics:m}}:{reading:Reading}) {
  const expired=stale(s.source,useNow());
  return <>
    <div className="gl-row"><strong>{m.complete?"Complete scan":"Partial scan"}</strong>
      <small>{fmt(s.scanned,0)} of {fmt(s.entries,0)} records</small></div>
    {s.entries>0&&<progress aria-label="Supplier records checked" max={s.entries} value={s.scanned}/>}
    {expired?<Note tone="warn">This supplier snapshot expired. Scan again for current concentration.</Note>:
      s.total==="0"?<small>This pool has no outstanding supplier shares.</small>:<>
        <Facts items={[
          [m.complete?"Largest capability":"Largest capability range",shares(m.largest)],
          [m.complete?"Top five combined":"Top five range",shares(m.topFive)],
          ["Share coverage",!m.complete&&s.observed!==s.total&&new D(m.coverage!).toDecimalPlaces(2).eq(100)?"<100%":pct(m.coverage)],
          [m.complete?"Nonempty records":"Nonempty so far",fmt(s.active,0)]
        ]}/>
        {m.complete?<p>A large redemption can draw down shared cash and leave other suppliers waiting for repayments.</p>:
          <small>Bounds include unread shares. The low end spreads them as evenly as possible. The high end assigns them all to one remaining record.</small>}
        {!m.more&&!m.complete&&<Note tone="warn">Scan limit reached at {fmt(scanLimit,0)} records. The exact distribution is unknown.</Note>}
      </>}
    <SourceLine source={s.source}/>
  </>;
}

export function SupplierConcentration({pool}:{pool:MarginPool}) {
  const [reading,show]=useState<Reading>();
  const [busy,setBusy]=useState(false);
  const [error,warn]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function scan() {
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    const {signal}=controller;
    setBusy(true);warn("");show(undefined);
    let prior:SupplierSnapshot|undefined;
    try{
      for(let step=0;step<Math.ceil(scanLimit/scanBatch);step++) {
        const params=new URLSearchParams({id:pool.id});
        if(prior)params.set("checkpoint",String(prior.source.checkpoint));
        const s=await request<SupplierSnapshot>("margin-concentration?"+params,signal);
        if(signal.aborted)return;
        const metrics=verifiedConcentration(s,pool.id,Date.now(),prior);
        if(pool.source.checkpoint===s.source.checkpoint&&(pool.supplyShares!==s.total || pool.entries!==String(s.entries)))
          throw Error("Supplier totals differ from the pool at the same checkpoint.");
        show({snapshot:s,metrics});
        if(!metrics.more)return;
        prior=s;
      }
      throw Error("Scan paused at the request limit.");
    } catch(e) {
      if(!signal.aborted)warn(e instanceof Error?e.message:"Supplier data unavailable.");
    } finally {
      if(!signal.aborted)setBusy(false);
      if(active.current===controller)active.current=null;
    }
  }
  function stop(){
    active.current?.abort();active.current=null;
    setBusy(false);warn("Scan stopped. Any partial results are bounds.");
  }
  return <Panel title="Supplier concentration" action={busy?
    <button className="gl-link" onClick={stop}>Stop scan</button>:
    <button className="gl-button" onClick={()=>void scan()}>{reading||error?"Scan again":"Scan supplier shares"}</button>}>
    <div className="gl-supplier-scan">
      {busy&&<small role="status">Checking supplier records at one checkpoint…</small>}
      {error&&<Note tone="warn">{error}</Note>}
      {reading?<Evidence reading={reading}/>:!busy&&<p>Check how much of this pool’s supply sits in its largest supplier capabilities. This public scan may take a minute for large pools.</p>}
      <small>Each capability can hold shares. One owner may control several capabilities. Empty records count toward coverage only. No wallet connection is needed.</small>
    </div>
  </Panel>;
}
