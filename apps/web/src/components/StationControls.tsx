import { ArrowRight, BookOpen, ChevronLeft, ChevronRight, ExternalLink, Landmark, Layers, ScanLine } from "lucide-react";
import { useCitadel, type District } from "../lib/store";
import { useBook, turnPage, showVaultSection, useStation, vaultSections, showExample, focusSection, useTransferStage } from "../lib/station";
import { useLocalWindow } from "../lib/rehearsal";
import { singleSuiTransfer } from "../lib/review";
import { policyExamples, summarizeExamples } from "../lib/examples";
import { recordKind } from "../lib/archiveView";
import { sui } from "../WindowChart";
import { DECISION_LABEL } from "./ui";

function ArchivePreview() {
  const position = useBook();
  const { count, index, record, events, missing, filtered } = position;
  const { selectEvidence, storageError, worldReview } = useCitadel();
  if(worldReview?.source==="local")return <section className="map-readout station-preview" aria-label="Verified archive">
    <div className="clock-subject">
      <span className="micro"><BookOpen size={14}/>Transfer journal</span>
      <span>{worldReview.timeline?.length} events · v{worldReview.policyVersion}</span>
    </div>
    <div className="station-actions">
      <button onClick={()=>focusSection("execution-status")}>Timeline</button>
      <button onClick={()=>{window.location.hash="verify";}}>Evidence <ArrowRight/></button>
    </div>
  </section>;
  const secondary = events ? "Package events" : missing ? "Record unavailable" :
    filtered && !record ? "No matches" : record ? recordKind[record.kind] : storageError ? "Saved history unavailable" : "No records yet";
  const action = record ? "Open record" : events || missing ? "Browser records" :
    filtered ? "Clear filters" : storageError ? "Find recovery options" : "Start a review";
  return <section className="map-readout station-preview" aria-label="Archive ledger">
    <div className="clock-subject">
      <span className="micro"><BookOpen size={14}/>{events ? "Sui Testnet" : storageError ? "This tab" : filtered ? "Filtered ledger" : "Browser ledger"}</span>
      <span>{secondary}</span>
    </div>
    <div className="station-actions">
      {record && <>
        <button aria-label="Newer record" disabled={!position.newer} onClick={() => turnPage("newer")}><ChevronLeft/></button>
        <strong>{index+1} / {count}</strong>
        <button aria-label="Older record" disabled={!position.older} onClick={() => turnPage("older")}><ChevronRight/></button>
        <span className="clock-state" data-state={record.decision.decision}>{DECISION_LABEL[record.decision.decision]}</span>
      </>}
      {position.open ? <button onClick={() => { selectEvidence(null); focusSection("archive-heading"); }}>Show list <ArrowRight/></button> :
        <button onClick={() => turnPage("open")}>
          {action} <ArrowRight/>
        </button>}
    </div>
  </section>;
}

function TreasuryPreview() {
  const { paused, left, unavailable } = useLocalWindow();
  const section = useStation(s=>s.vaultSection);
  const selected=useCitadel(s=>s.worldReview?.source==="local"?s.worldReview:undefined);
  return <section className="map-readout station-preview" aria-label="Treasury controls">
    <div className="clock-subject">
      <span className="micro"><Landmark size={14}/> {selected?"Verified journal":"Browser · 24h"}</span>
      <strong>{selected?(selected.stale?"Refresh needed":selected.pause?"Service paused":selected.available+" left"):
        unavailable ? "Unavailable" : paused ? "Local transfers paused" : sui(left)+" SUI left"}</strong>
    </div>
    <div className="station-actions station-tabs">
      {vaultSections.map((s,index) => <button key={s.id} onClick={() => showVaultSection(index)}
        aria-label={"Show "+s.label} aria-pressed={section===index}>{s.short}</button>)}
    </div>
  </section>;
}

function ExamplesPreview() {
  const { selectedExample, attackResults } = useCitadel();
  const index = policyExamples.findIndex(ex=>ex.scenario.id===selectedExample);
  const summary = summarizeExamples(attackResults);
  const next = (index + 1) % summary.total;
  return <section className="map-readout station-preview" aria-label="Policy example selector">
    <div className="clock-subject">
      <span className="micro"><Layers size={14}/> Local examples</span>
      <small>{summary.count} / {summary.total} checked</small>
    </div>
    <div className="station-actions">
      <button aria-label="Previous policy example" onClick={() => showExample(index<=0 ? summary.total-1 : index-1)}><ChevronLeft/></button>
      <button onClick={() => showExample(index < 0 ? 0 : index)}>{index < 0 ? "Choose an example" : "#"+(index+1)+" · "+policyExamples[index]!.title}</button>
      <button aria-label="Next policy example" onClick={() => showExample(next)}><ChevronRight/></button>
      {index >= 0 && <button onClick={() => showExample(-1)}>List</button>}
    </div>
  </section>;
}

function ExecutionPreview() {
  const review = useCitadel(s => s.review);
  const setDistrict = useCitadel(s => s.setDistrict);
  const stage = useTransferStage();
  const selected=useCitadel(s=>s.worldReview);
  const leg = review && singleSuiTransfer(review.proposal);
  if (!stage) return null;
  const { summary, destination } = stage.reading;
  return <section className="map-readout station-preview" aria-label="Transfer stage">
    <div className="clock-subject">
      <span className="micro"><ScanLine size={14}/> Sui Testnet
        {stage.seconds !== undefined && <span aria-hidden="true">· {stage.seconds}s left</span>}
      </span>
      <strong>{selected?.amount??(leg ? sui(leg.amount)+" SUI" : "Direct transfer")}</strong>
    </div>
    <div className="station-actions">
      <strong>{summary}</strong>
      {destination === "gate" || destination === "tribunal" ?
        <button onClick={() => setDistrict(destination)}>{destination === "tribunal" ? "Tribunal" : "Transfer lab"} <ArrowRight/></button> :
        <button onClick={() => focusSection(destination)}>Show details <ExternalLink/></button>}
    </div>
  </section>;
}

export function StationControls({district}:{district:District}) {
  if (district === "treasury") return <TreasuryPreview/>;
  if (district === "archive") return <ArchivePreview/>;
  if (district === "redteam") return <ExamplesPreview/>;
  if (district === "execution") return <ExecutionPreview/>;
  return null;
}
