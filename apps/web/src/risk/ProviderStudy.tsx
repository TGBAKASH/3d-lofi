import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";
import { calculateCase, px, sizeLabel, type DeskCase } from "./case";
import { emptyProviders, MAX_PROVIDER_TEXT, type ProviderDraft, type StudyDraft } from "./study";
import { percent, shortResult } from "./studyText";
import { StudyField } from "./StudyUI";

function AvailablePrices({data}:{data:DeskCase}) {
  const rows=calculateCase(data).levels.filter(level=>level.size);
  return <div className="provider-price-list">
    <table aria-label="Prices remaining after stress">
      <thead><tr><th>Price · USDC/SUI</th><th>Available · SUI</th></tr></thead>
      <tbody>{rows.map(level=><tr key={String(level.price)}>
        <th scope="row">{px(level.price)}</th><td>{sizeLabel(level.size)}</td>
      </tr>)}</tbody>
    </table>
    {!rows.length&&<p>No bids remain after the selected shocks.</p>}
  </div>;
}

export function ProviderStudy({data,draft,study,update}:{
  data:DeskCase; draft:StudyDraft; study?:SaleRisk; update:(patch:Partial<StudyDraft>)=>void;
}) {
  const [prices,setPrices]=useState(false);
  const {providers}=draft;
  const report=study?.book.attribution;
  const change=(key:keyof ProviderDraft)=>(value:string)=>{
    if(providers) update({providers:{...providers,[key]:value}});
  };
  if(!providers)return <div className="provider-start">
    <div><h3>Provider breakdown</h3>
      <p>Optional. Supply an independent breakdown of the surviving bids to model specific provider groups leaving.
        Without it the exit test only bounds a hypothetical withdrawal.</p></div>
    <button className="btn btn-sm" onClick={()=>update({providers:emptyProviders()})}><Plus size={15}/>Add provider sizes</button>
  </div>;
  return <div className="provider-inputs">
    <div className="desk-section-title">
      <h3>Provider sizes by price</h3>
      <button type="button" className="desk-link" onClick={()=>update({providers:undefined})}>
        <Trash2 size={15}/>Remove provider sizes
      </button>
    </div>
    <p>Assign the orders that remain after your shocks. Use anonymous group numbers 1–999, with one row per group and price.
      Enter up to 200 lines, separated by commas or tabs. Avoid names and addresses. This data is included in the case export.</p>
    <div className="provider-editor">
      <label>
        <span>Group, price, SUI size</span>
        <textarea aria-label="Provider sizes" spellCheck={false} rows={5} value={providers.orders}
          aria-invalid={providers.orders.length>MAX_PROVIDER_TEXT} onChange={e=>change("orders")(e.target.value)}/>
        <small>{providers.orders.length>MAX_PROVIDER_TEXT ? "Use at most 16,000 characters." :
          "Use decimal points and no thousands separators. Check quantities after any change to the liquidity shock."}</small>
      </label>
      <div>
        <StudyField label="Groups to withdraw" value={providers.exitCount} change={change("exitCount")}
          hint="1 to 10, ranked by total SUI. Ties use the lower group number."/>
        <StudyField label="Provider data time in UTC" value={providers.observedUTC} change={change("observedUTC")}
          mode="text" placeholder="YYYY-MM-DD HH:mm:ss" hint="Optional. Enter the observation time only if known."/>
      </div>
    </div>
    <button type="button" className="desk-link" aria-expanded={prices} onClick={()=>setPrices(!prices)}>
      {prices ? "Hide remaining prices" : "Check remaining prices"}
    </button>
    {prices && <AvailablePrices data={data}/>}
    {report && study && <>
      <p><strong>{percent(report.coveragePpm)} of surviving SUI assigned.</strong>{" "}
        The selected groups account for {sizeLabel(report.withdrawn)} SUI. Their exit leaves{" "}
        {shortResult(study.book.scenarios.find(s=>s.id==="attributed")!)}.
        {report.unknown>0n && <> Unassigned bids total {sizeLabel(report.unknown)} SUI. The ranking covers entered groups only.</>}
      </p>
      <div className="provider-price-list" tabIndex={0} role="region" aria-label="Entered providers">
        <table aria-label="Provider distribution">
          <thead><tr><th scope="col">Group</th><th scope="col">SUI size</th><th scope="col">Share of book</th><th scope="col">Test</th></tr></thead>
          <tbody>{report.entries.map(item=><tr key={item.group}>
            <th scope="row">#{item.group}</th><td>{sizeLabel(item.size)}</td>
            <td>{percent(item.sharePpm)}</td><td>{item.withdrawn?"Exit":"Keep"}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </div>;
}
