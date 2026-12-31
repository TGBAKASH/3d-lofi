import { useState } from "react";
import { ArrowDown, ArrowUp, ChartNoAxesCombined, Gauge, Layers3, SlidersHorizontal, Waves } from "lucide-react";
import type { SaleScenario } from "../../../../packages/policy/src/saleRisk.ts";
import type { DeskCase } from "./case";
import { defaultStudy, type StudyDraft, type StudyReview } from "./study";
import { riskHeadline } from "./studyText";
import { Age, StudyField, StudyJump } from "./StudyUI";
import { ScenarioStudy } from "./ScenarioStudy";
import { PoolStudy, StageStudy } from "./SaleAlternatives";
import { ProviderStudy } from "./ProviderStudy";
import { PoolStressView } from "./PoolStressView";
import "./study.css";

const sections = [
  ["scenarios","Stress tests",ChartNoAxesCombined],
  ["staging","Staged sale",Layers3],
  ["pool","AMM pool",Waves],
  ["inputs","Assumptions",SlidersHorizontal],
] as const;
type Section = typeof sections[number][0];

const returnToPanel = () => {
  const panel = document.getElementById("sale-study");
  panel?.focus({preventScroll:true});
  panel?.scrollIntoView({block:"start"});
};

export function StudyLink({ review }: { review: StudyReview }) {
  const { result } = review;
  return <StudyJump id="sale-study" className="study-jump">
    <Gauge size={16}/>
    <span>{result ? riskHeadline(result) : "Review the risk inputs before printing, exporting or pinning this case."}</span>
    <strong>{result ? "Explore risks" : "Check inputs"}<ArrowDown size={14}/></strong>
  </StudyJump>;
}

function Assumptions({ draft, update, open, data, review }: {
  draft: StudyDraft; update: (patch: Partial<StudyDraft>)=>void; open: (section:Section)=>void; data:DeskCase; review:StudyReview;
}) {
  return <>
    <p>These sensitivities apply to the selected split after your liquidity shock. Enter whole basis points. 100 bp equals 1%.</p>
    <div className="study-fields">
      <StudyField label="Extra depth cut" unit="bp" value={draft.depthCutBps} change={depthCutBps=>update({depthCutBps})}
        hint="1 to 10,000 from every surviving price."/>
      <StudyField label="Provider exit" unit="bp" value={draft.providerExitBps} change={providerExitBps=>update({providerExitBps})}
        hint="1 to 10,000 of the surviving size. The book has no owner data."/>
      <StudyField label="Price drop" unit="bp" value={draft.moveBps} change={moveBps=>update({moveBps})}
        hint="1 to 9,999 from each surviving bid. Also applies to any unsold holding."/>
      <StudyField label="Fill cap" unit="bp" value={draft.partialFillBps} change={partialFillBps=>update({partialFillBps})}
        hint="1 to 9,999 of the requested book quantity."/>
      <StudyField label="Book slippage limit" unit="bp" value={draft.slippageBps} change={slippageBps=>update({slippageBps})}
        hint="0 to 9,999 off the reference before fees. Leave blank to use the loss tolerance." placeholder="Loss tolerance"/>
      <StudyField label="Total holding" unit="SUI" value={draft.inventorySUI} mode="decimal" change={inventorySUI=>update({inventorySUI})}
        hint="Optional. Include the sale size. Holdings appear in the printout and exported case." placeholder="Unknown"/>
    </div>
    {data.source.kind!=="empty" && <ProviderStudy data={data} draft={draft} study={review.result} update={update}/>}
    <div className="actions">
      <button type="button" className="btn btn-primary btn-sm" onClick={()=>open("scenarios")}>View stress tests</button>
      <button type="button" className="desk-link" onClick={()=>open("staging")}>Set replenishment</button>
      <button type="button" className="desk-link" onClick={()=>open("pool")}>Set pool assumptions</button>
    </div>
  </>;
}

export function SaleRiskStudy({ data, review, change, inspect, closePreview }: {
  data: DeskCase; review: StudyReview; change: (data: DeskCase)=>void; inspect:(row:SaleScenario)=>void;
  closePreview:()=>void;
}) {
  const [section, setSection] = useState<Section>(data.source.kind==="empty"?"pool":"scenarios");
  const draft: StudyDraft = data.study ?? defaultStudy();
  const {result, issue} = review;
  const update = (patch: Partial<StudyDraft>) => change({...data,study:{...draft,...patch}});
  return <section className="desk-subpanel sale-study" id="sale-study" tabIndex={-1} aria-label="Sale risk analysis">
    <div className="desk-section-title">
      <div><div className="micro"><i className="stripes"/> Sale desk</div><h2>Execution risk</h2></div>
      <StudyJump id="desk-start">Back to split <ArrowUp size={14}/></StudyJump>
    </div>
    <div className="study-sections" role="group" aria-label="Risk analysis view">
      {sections.map(([id,label,Icon])=><button key={id} type="button" aria-pressed={section===id}
        onClick={()=>{if(id!==section)closePreview();setSection(id);}}>
        <Icon size={16}/>{label}
      </button>)}
    </div>
    {issue && <div role="alert" className="study-warning">
      <strong>{issue}</strong>
      <p>Stress results are unavailable. The selected split above still uses your mandate and order book.</p>
    </div>}
    {result && (result.snapshot
      ? <Age data={data} study={result}/>
      : <p className="study-context">{data.imported ? "Unverified file" : data.source.kind==="example" ? "Illustrative prices" : "Entered prices"} · No market observation time. Estimates depend on the entered fees and available size.</p>)}
    {data.source.kind==="empty" && <p className="study-source">No bids supplied. An AMM pool must cover the full sale on its own here.
      {result?.exposureBasis==="split" && " Stress tests evaluate the separate buyer split."}</p>}
    {result?.book.attribution && <Age data={data} study={result} providers/>}
    {section === "scenarios" && (result ? result.exposureBasis==="pool" ?
      <>{result.pool && <Age data={data} study={result} pool/>}<PoolStressView study={result}/></> :
      <ScenarioStudy study={result} inspect={inspect} closePreview={closePreview}/> :
      <p>Correct the inputs in Assumptions, Staged sale or AMM pool, or reset the risk inputs below.</p>)}
    {section === "inputs" && <Assumptions draft={draft} update={update} data={data} review={review}
      open={next=>{setSection(next);returnToPanel();}}/>}
    {section === "staging" && (data.source.kind==="empty" ?
      <p>A staged book sale requires bids. Edit bids to add a book or use the AMM pool view.</p> :
      <StageStudy study={result} draft={draft} update={update}/>)}
    {section === "pool" && <PoolStudy study={result} draft={draft} update={update} data={data}/>}
    <div className="study-trust">
      <small>Read only · No liquidity reserved, no quote guaranteed. Settings apply to this case.</small>
      <div className="actions">
        <button type="button" className="desk-link" onClick={returnToPanel}>Risk views <ArrowUp size={14}/></button>
        {data.study && <button type="button" className="desk-link" onClick={()=>{change({...data,study:undefined});returnToPanel();}}>Reset risk inputs</button>}
      </div>
    </div>
  </section>;
}
