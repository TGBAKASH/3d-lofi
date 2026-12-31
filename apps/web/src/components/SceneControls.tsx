import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Clock3, Crosshair, Map, Pause, Play } from "lucide-react";
import { DAY, type AgentId } from "../../../../packages/policy/src/index.ts";
import { currentDistrict, navigation } from "../lib/districts";
import { useCitadel, type District } from "../lib/store";
import { adjacentRequest, usePlan, useProjection, useStages } from "../lib/rehearsal";
import { rowLabel } from "../lib/order";
import { analyzeTiming } from "../lib/timing";
import { findingLabel, phaseLabel, reviewSignals } from "../world/reviewSignals";
import { CouncilControls } from "./CouncilControls";
import { timeLabel, sui, verdict } from "../WindowChart";
import { StationControls } from "./StationControls";

function compareOnGate(staged: boolean) {
  usePlan.getState().setStaged(staged);
  requestAnimationFrame(() => {
    document.querySelector(".district-panel .forecast-view")?.scrollIntoView({block:"start"});
  });
}

function GateComparison() {
  const { comparison, error } = useStages();
  const { sample, requests, selected } = usePlan();
  if (!comparison) return <div className="map-readout">{error}</div>;
  const format = (at:number) => timeLabel(at-comparison.now);
  const strict = comparison.strict.rows[selected]!;
  const flexible = comparison.flexible.rows[selected]!;
  return <section className="map-readout gate-comparison" aria-label="Gate order comparison">
    <div className="clock-subject">
      <span className="micro">{sample ? "Sample" : "Browser"} · In stages</span>
      <button onClick={() => compareOnGate(false)}><Clock3/> Time slider</button>
    </div>
    <div className="compare-step">
      <button aria-label="Previous request" onClick={() => adjacentRequest(-1)}><ChevronLeft/></button>
      <div aria-live="polite">
        <strong>#{selected+1} of {requests.length} · {sui(strict.amount)} SUI</strong>
        <div><span>Strict · {rowLabel(strict,format)}</span><span>Flexible · {rowLabel(flexible,format)}</span></div>
      </div>
      <button aria-label="Next request" onClick={() => adjacentRequest(1)}><ChevronRight/></button>
    </div>
  </section>;
}

function GatePreview() {
  const { row, plan, now, index, offset } = useProjection();
  const { setOffset, jumpTo, sample, selected, staged } = usePlan();
  const end = plan && analyzeTiming(plan.frames, selected, now+offset).next;
  const first = plan?.frames.find(f => f.rows[selected]?.counted);
  if (!row || !plan) return <div className="map-readout">
    <strong>{index === undefined ? "Check your history" : "Check request "+(index+1)}</strong>
    <small>Complete the details in Transfer lab to see the dial.</small>
  </div>;
  if (staged) return <GateComparison/>;
  const label = timeLabel(offset)+" · "+sui(row.before)+" SUI left";
  const result = verdict(row.decision.decision);
  const jump = first && first.at > now+offset ? first : end;
  return <section className="map-readout gate-preview" aria-label="Gate clock" data-fit={row.counted}>
    <div className="clock-subject"><span className="micro"><Clock3 size={14}/> {sample ? "Sample" : "Browser"} · #{selected+1}</span>
      <span className="clock-state" data-state={row.decision.decision}>{result}</span>
    </div>
    <div className="clock-time">
      <button className="clock-now" onClick={() => setOffset(0)} aria-label="Return clock to now">Now</button>
      <input type="range" value={Math.round(offset/60000)} min={0} max={DAY/60000}
        aria-label="Gate preview time" aria-valuetext={label + " · " + result}
        onChange={e => setOffset(e.currentTarget.valueAsNumber * 60000)}/>
      <button onClick={() => setOffset(DAY)} aria-label="Preview 24 hours">24h</button>
    </div>
    <div className="clock-subject">
      <strong>{label}</strong>
      {plan.current.rows.length > 1 && <button className="clock-compare" onClick={() => compareOnGate(true)}>Compare</button>}
      {jump ? <button onClick={() => jumpTo(jump.at,now)} aria-label={"Preview change "+timeLabel(jump.at-now)}>
        {jump === first ? "First fit" : "Next"} {timeLabel(jump.at-now)} <ArrowRight/>
      </button> : offset > 0 ? <button onClick={() => setOffset(0)}><ArrowLeft/> Reset time</button> : null}
    </div>
    {plan.current.rows.length === 1 && <small className="clock-hint">Tap the rim to set a time. Tap the centre for the first fit or to return to now.</small>}
  </section>;
}

interface Props {
  overview: boolean;
  toggleOverview: () => void;
  reset: () => void;
  select: (id: District) => void;
  selectGuardian: (id: AgentId | null) => void;
}

/** Return to the selected evidence. Selection alone cannot grant approval. */
function TransferLink({ overview }: { overview:boolean }) {
  const { worldReview, guardian, district, policy } = useCitadel();
  if (!worldReview) return null;
  const {findings,shield}=reviewSignals(worldReview,undefined,policy.paused);
  const focused=guardian && !overview && district==="tribunal" ? guardian : null;
  const state=worldReview.stale?"Refresh needed":worldReview.declined?"Declined":phaseLabel[worldReview.phase];
  const status=worldReview.pause?"Rulebook paused":policy.paused ? "Local policy paused" : focused ? focused+" · "+findingLabel[findings[focused]] : "";
  const detail=[worldReview.label,state,status].filter(Boolean).join(" · ");
  return <a href="#verify" className="scene-transfer" data-shield={shield} title={detail}
    aria-label={"Inspect selected transfer · "+detail}>
    <span><i aria-hidden="true"/>Transfer · {state} <ArrowRight size={14} aria-hidden="true"/></span>
    {status && <small>{status}</small>}
  </a>;
}

export function SceneControls({ overview, toggleOverview, reset, select, selectGuardian }: Props) {
  const { district, motion, setMotion, worldReview } = useCitadel();
  const item = currentDistrict(district);
  const mapLabel = overview ? "Return to district" : "Show all districts";
  const motionLabel = motion ? "Pause motion" : "Resume motion";
  return <>
    <div className="scene-info">
      <span className="micro"><i className="stripes"/> {overview ? "All six districts" :
        "District "+String(navigation.indexOf(item)+1).padStart(2,"0")+" / 06"}</span>
      <h1>{overview ? "Citadel map" : item.map}</h1>
      <TransferLink overview={overview}/>
    </div>
    <div className="world-tools">
      <button className="icon-button" aria-pressed={overview} aria-label={mapLabel} title={mapLabel} onClick={toggleOverview}><Map/></button>
      <button className="icon-button" aria-label="Reset camera" title="Reset camera" onClick={reset}><Crosshair/></button>
      <button className="icon-button" aria-label={motionLabel} title={motionLabel}
        onClick={() => setMotion(!motion)}>{motion ? <Pause/> : <Play/>}</button>
    </div>
    {overview ? <div className="map-beacons" role="group" aria-label="District locations">
      {navigation.map(({id,map,icon: Icon}) =>
        <button key={id} data-beacon={id} aria-pressed={id===district} onClick={() => select(id)}>
          <Icon size={15}/>{map}
        </button>)}
    </div> : <div className="map-tools">
      {district === "gate" && <GatePreview/>}
      {district === "tribunal" && worldReview && <span className="scene-local">Seals · {worldReview.stale?"Refresh needed":"Selected transfer"}</span>}
      {district === "tribunal" && <CouncilControls select={selectGuardian}/>}
      <StationControls district={district}/>
    </div>}
  </>;
}
