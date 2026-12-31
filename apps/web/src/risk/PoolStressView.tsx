import { useState } from "react";
import { residualExposure, type PoolShift, type SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";
import { cash, cutLabel, px, signedCash, sizeLabel } from "./case";
import { Fact } from "./StudyUI";
import { percent, shortResult } from "./studyText";

const issue = {
  complete:"",
  depth:"There are too few surviving bids for the book portion.",
  capacity:"The pool’s SUI reserve plus the input would exceed one Move balance.",
  dust:"Pool output rounds below 0.000001 USDC.",
  withdrawn:"A reserve has fallen below one base unit.",
  minimum:"A nonzero book order must be at least 1 SUI.",
};

export function PoolStressView({study}:{study:SaleRisk}) {
  const [selected,setSelected]=useState("Price drop");
  const pool=study.pool;
  const shifts=pool?.shifts;
  if(!shifts || !pool)return <p>Add complete pool inputs and a positive allocation in AMM pool to test a price decline.</p>;
  const { initial, withdrawn }=shifts;
  const rows:[string,PoolShift][]=[
    ["Initial",initial.base],["Price drop",initial.moved],["Withdrawal",withdrawn.base],["Both",withdrawn.moved],
  ];
  for(const [prefix,path] of [["Initial",initial],["After exit",withdrawn]] as const) {
    if(path.firstFailure && path.previous) {
      rows.push([prefix+" · last pass",path.previous],[prefix+" · first failure",path.firstFailure]);
    }
  }
  const [label,active]=rows.find(([name])=>name===selected)??rows[1]!;
  const exposure=residualExposure(study,active.unfilled);
  return <div className="pool-pressure">
    <div>
      <h4>Pool price stress</h4>
      <p>Test the selected allocation against a {cutLabel(study.settings.moveBps)} decline in both pool spot and book bids.
        The exit removes {cutLabel(pool.exitBps)} of the reserves. The floor stays fixed.</p>
    </div>
    <div role="group" aria-label="Pool stress cases">
      {rows.map(([name,row])=><button type="button" key={name} aria-pressed={label===name} onClick={()=>setSelected(name)}>
        <strong>{name}</strong>
        <span>{row.dropBps} bp lower</span>
        <b data-result={row.passes?"good":"bad"}>{row.margin===null ? sizeLabel(row.unfilled)+" SUI left" :
          signedCash(row.margin)+" USDC"}</b>
      </button>)}
    </div>
    <div className="pressure-detail" aria-live="polite">
      <small>{label} · {cutLabel(active.exitBps)} withdrawn · {active.dropBps} bp lower</small>
      <h4>{shortResult(active)}</h4>
      {issue[active.reason] && <p>{issue[active.reason]}</p>}
      <dl className="stress-facts">
        <Fact label="Pool after fee">{active.poolOutput===null ? "—" : cash(active.poolOutput)+" USDC"}</Fact>
        <Fact label="Book after fee">{active.bookNet===null ? "—" : cash(active.bookNet)+" USDC"}</Fact>
        <Fact label="All-in · USDC/SUI">{active.effectivePrice===null ? "—" : px(active.effectivePrice)}</Fact>
        <Fact label="All-in loss">{percent(active.lossPpm)}</Fact>
      </dl>
      {exposure && <p>{sizeLabel(exposure.remaining)} SUI remains exposed. A {cutLabel(study.settings.moveBps)} decline
        from the reference reduces this holding by {cash(exposure.markLoss)} USDC in marked value.</p>}
    </div>
    <small>Rows show margin against the floor or unfilled SUI. Select a row to inspect.
      Lower the spot at constant reserve product, then scale both reserves for any exit.
      The model assumes no intervening fees. It predicts neither timing nor orders.</small>
    {!initial.firstFailure && <p>{initial.base.passes ? "The initial route stays above the floor through a 9,999 bp fall." :
      "The initial route already fails."}</p>}
    {!withdrawn.firstFailure && <p>{withdrawn.base.passes ? "After withdrawal, the route stays above the floor through a 9,999 bp fall." :
      "The withdrawal alone already breaks this route."}</p>}
  </div>;
}
