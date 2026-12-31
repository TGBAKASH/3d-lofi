import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Check, TriangleAlert } from "lucide-react";
import type { SaleAllocation, SaleAnalysis } from "../../../../packages/policy/src/executionCapacity.ts";
import type { PoolSale } from "../../../../packages/policy/src/saleRisk.ts";
import { cash, cutLabel, px, quoteRequirement, signedCash, sizeLabel } from "./case";

const outcome = (r:SaleAllocation) => r.reason==="passes"?"Meets floor":r.reason==="minimum"?"Below minimum":
  r.reason==="depth"?"Cannot fill":"Below floor";
export function Decision({a,route,choose,issue,pool}:{
  a:SaleAnalysis;route?:SaleAllocation;choose:(n:bigint)=>void;issue?:string;pool?:PoolSale;
}) {
  const min = a.minimumPassingAllocation;
  const overflow = !route?.complete;
  const success = route?.passes;
  if (!a.levels.length && !a.maxOutside && route) {
    const net=pool?.net;
    return <div className="desk-decision" data-grade={!pool?"neutral":pool.passes?"pass":"fail"}>
      <div className="sale-outcome" role="status">
        <div><span>{!pool?"Reserves needed":pool.passes?"Meets floor":net===null?"Cannot fill":"Below floor"}</span>
          <small>Pool only</small></div>
        <strong>{net==null?"—":cash(net)} <small>{net==null?"": "USDC net"}</small></strong>
        <p>{pool?.margin!=null ? signedCash(pool.margin)+" USDC margin" : "No book or buyer capacity."}</p>
      </div>
      <div className="desk-threshold"><span>Minimum proceeds</span><strong>{cash(a.target)} <small>USDC</small></strong>
        <p>Entered reference · {px(a.reference)} USDC/SUI</p></div>
      <div className="desk-action"><span>Pool requirement</span><strong>{sizeLabel(a.quantity)} <small>SUI</small></strong>
        <p>Entire ticket through one manual pool, before any withdrawal.</p></div>
    </div>;
  }
  return <div className="desk-decision" data-grade={!route?"neutral":success?"pass":"fail"}>
    <div className="sale-outcome" role="status">
      <div><span>{route ? (success?<Check/>:<TriangleAlert/>) : null}{route?outcome(route):"Allocation needed"}</span>
        <small>{a.levels.length ? "Selected split" : "Book and buyer only"}</small>
      </div>
      <strong>{!route?"—":overflow?sizeLabel(route.unfilled):cash(route.net!)} <small>{!route?"":overflow?"SUI unfilled":"USDC net"}</small></strong>
      {route?.margin===0n?<p>Exactly at the minimum. No cushion.</p>:route?.margin!=null?<p>{cash(route.margin<0n?-route.margin:route.margin)} USDC {success?"above":"below"} the minimum</p>:
        <p>{issue ?? (route?.reason==="minimum"?"Exchange leg must be zero or at least 1 SUI.":"No proceeds estimate for partial fills.")}</p>}
    </div>
    <div className="desk-threshold">
      <span>Minimum proceeds</span><strong>{cash(a.target)} <small>USDC</small></strong>
      <p>{a.exchangeOnly.passes?"Current book alone passes.":a.exchangeOnly.complete?"Book shortfall · "+cash(-a.exchangeOnly.margin!)+" USDC":
        "Book unfilled · "+sizeLabel(a.exchangeOnly.unfilled)+" SUI"}</p>
    </div>
    <div className="desk-action">
      <span>Least outside size</span>
      <strong>{min?sizeLabel(min.outside):"No fit"} {min&&<small>SUI</small>}</strong>
      {min ? <button className="desk-link" disabled={route?.outside===min.outside} onClick={()=>choose(min.outside)}>
        {route?.outside===min.outside?"Minimum selected":<>Test minimum <ArrowRight size={15}/></>}
      </button> : <p>{a.best?"Quote or capacity falls short.":"Insufficient eligible size."}</p>}
    </div>
  </div>;
}

export function Scenarios({a,route,choose}: {a:SaleAnalysis;route?:SaleAllocation;choose:(n:bigint)=>void}) {
  const table = useRef<HTMLTableElement>(null);
  const [stacked,setStacked] = useState(false);
  useLayoutEffect(()=>{
    const el=table.current!;
    const values=Array.from(el.querySelectorAll<HTMLElement>(".scenario-value"));
    // Measure the actual formatted values. This card is narrower on a
    // two-column desktop than on a tablet, and the font can vary by device.
    const fit=()=>{
      const column=el.clientWidth*.31-4; // 38% for the row heading, 2px padding at each edge
      setStacked(values.some(value=>value.offsetWidth>column || value.offsetHeight>parseFloat(getComputedStyle(value).lineHeight)+1));
    };
    const observer=new ResizeObserver(fit);
    observer.observe(el);
    values.forEach(value=>observer.observe(value));
    fit();
    return ()=>observer.disconnect();
  },[]);
  return <section className="desk-subpanel desk-cases">
    <h2>What changed?</h2>
    <table ref={table} role="table" aria-label="Sale scenarios" data-stacked={stacked}>
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Scenario</th>
        <th scope="col" role="columnheader">Net · USDC</th><th scope="col" role="columnheader">Margin</th></tr></thead>
      <tbody role="rowgroup">{([["Original book",a.base],["Stressed book",a.exchangeOnly],["Selected split",route],
        ["Least outside",a.minimumPassingAllocation],["Best proceeds",a.best]] as const).map(([name,row])=>
        <tr role="row" key={name} data-selected={name==="Selected split"}>
          <th role="rowheader" scope="row">{name}{row&&<small>{row.outside>0n?sizeLabel(row.outside)+" SUI outside":"Book only"}</small>}</th>
          <td role="cell">
            <small aria-hidden="true">Net · USDC</small>
            <span className="scenario-value">{!row ? name==="Selected split"?"Check split":"No fit" : row.net===null?outcome(row):cash(row.net)}</span>
          </td>
          <td role="cell" data-result={!row||row.margin===null?undefined:row.passes?"good":"bad"}>
            <small aria-hidden="true">{row?.margin===null?"Unfilled":"Margin"}</small>
            <span className="scenario-value">{!row?"—":row.margin===null?sizeLabel(row.unfilled)+" SUI left":signedCash(row.margin)}</span>
          </td>
        </tr>
      )}</tbody>
    </table>
    <div className="actions">
      <button className="desk-link" onClick={()=>choose(0n)}>Use book only</button>
      {a.bands.length>0&&<button className="desk-link" onClick={()=>choose(a.bands.at(-1)!.to)}>Test largest passing size</button>}
    </div>
    <div className="capacity-block">
      <span>Largest passing book sale</span><strong>{sizeLabel(a.capacity)} SUI</strong>
      <small>Visible bids only, in {sizeLabel(a.increment)} SUI steps, with the same fee, reserve and tolerance. Smaller orders may still miss the floor.</small>
    </div>
  </section>;
}

export function DepthAudit({a,route}: {a:SaleAnalysis;route?:SaleAllocation}) {
  const [expanded,setExpanded]=useState(false);
  const rows = a.levels;
  const used = new Map(route?.fills.map(row=>[row.index,row.size]));
  return <section className="depth-audit desk-subpanel">
    <div className="desk-section-title"><h2>Fill ledger</h2><small>{sizeLabel(a.visible)} SUI survives</small></div>
    {route&&<div className="sale-bridge">
      <div><span>Book gross</span><strong>{cash(route.grossExchange)}</strong></div>
      <div><span>Variable fee</span><strong>−{cash(route.exchangeFee)}</strong></div>
      <div><span>Outside net</span><strong>+{cash(route.outsideValue)}</strong></div>
      <div><span>Cost reserve</span><strong>−{cash(a.fixed)}</strong></div>
      {!!route.rounding&&<div><span>Rounding</span><strong>{signedCash(route.rounding)}</strong></div>}
      <div><span>Net · USDC</span><strong>{route.net!==null?cash(route.net):"Incomplete"}</strong></div>
    </div>}
    {route?.requiredQuote!==undefined && route?.requiredQuote!==null &&
      <p>Minimum net quote at {sizeLabel(route.outside)} SUI outside · <strong>{quoteRequirement(route.requiredQuote)}</strong>
        {route.requiredQuote===0n&&". The book portion alone covers the proceeds target."}</p>}
    <div className="depth-table" tabIndex={0} role="region" aria-label="Bid levels and estimated fills">
      <table><thead><tr><th scope="col">Bid · USDC</th><th scope="col">Original · SUI</th><th scope="col">Removed</th>
        <th scope="col">Available</th><th scope="col">Book fill</th><th scope="col">Unused</th></tr></thead>
        <tbody>{(expanded?rows:rows.slice(0,8)).map((row,i)=>
          <tr key={String(row.price)} data-withdrawn={!row.size}>
            <th scope="row">{px(row.price)}</th><td>{sizeLabel(row.original)}</td>
            <td>{row.original!==row.size?sizeLabel(row.original-row.size):"—"}</td>
            <td>{sizeLabel(row.size)}</td><td>{route?sizeLabel(used.get(i)??0n):"—"}</td>
            <td>{route?sizeLabel(row.size-(used.get(i)??0n)):"—"}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {rows.length>8&&<button className="desk-link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded?"Show first 8":"Show all "+rows.length+" prices"} <ChevronDown size={15}/></button>}
    <details className="desk-method"><summary>How to read this rehearsal</summary>
      <ol>
        <li>Use the pre-shock reference to set a proceeds floor for the whole sale. A basis point is 0.01%. The floor rounds up to one millionth of a USDC.</li>
        <li>Group identical bids, remove the highest price if selected, withdraw from the front, then cut each remaining level by the chosen percentage. Round quantities down to 0.1 SUI.</li>
        <li>Fill the exchange portion at the best remaining prices. A nonzero book order must be at least 1 SUI. A negotiated portion uses the assumed net price and is limited to the specified size. Both legs use whole allocation steps.</li>
        <li>Apply the modeled variable fee to book proceeds only. Add the outside proceeds, round down once to a millionth of a USDC, then subtract the reserve. Component rounding can differ by up to two millionths. Fees and reserve are your assumptions.</li>
        <li>Passing splits must fill the entire ticket. The outside price, capacity, available bids and future fills are uncertain. The model cannot see hidden orders, queue changes, gas or actual tier discounts. It submits nothing.</li>
        <li>Best proceeds uses the highest amount before rounding. Equal amounts favor the smaller outside quantity. The minimum quote rounds up to a trillionth of a USDC per SUI, then uses the smallest size that achieves it.</li>
      </ol>
    </details>
  </section>;
}

export function CutLimit({a,setCut}: {a:SaleAnalysis;setCut:(n:number)=>void}) {
  const n=a.lastCombinedCut;
  return <div className="cut-proof">
    <span>Largest uniform cut that still works</span>
    <strong>{n===null?"No passing split":cutLabel(n)}</strong>
    <small>Best permitted split · {a.lastExchangeCut===null?"Book alone fails even at 0%":"Book alone up to "+cutLabel(a.lastExchangeCut)}. Other shocks stay fixed.</small>
    {n!==null&&<div className="actions">
      <button className="desk-link" onClick={()=>setCut(n)}>Test limit</button>
      {n<10000&&<button className="desk-link" onClick={()=>setCut(n+1)}>Exceed by 1 bp</button>}
    </div>}
  </div>;
}
