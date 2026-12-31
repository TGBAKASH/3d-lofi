import { useLayoutEffect, useMemo, type KeyboardEvent } from "react";
import { ArrowRight, CheckCircle2, CircleAlert, CircleMinus, Clock3, XCircle } from "lucide-react";
import { focusSection, showTransferStep, useStation } from "../lib/station";
import { useCitadel } from "../lib/store";
import { stepIndices, stepNames, transferReading, type StepIndex, type TransferReading } from "./transferPath";
import "./transfer-steps.css";

const icons = { passed:CheckCircle2, notice:CircleAlert, failed:XCircle, pending:Clock3, idle:CircleMinus };

/** Rendered inside the existing Execution panel in either workspace. Publish
 * only this display snapshot for the map. A new stage or review automatically
 * selects its relevant explanation, including expiry while the user reads it. */
export function TransferSteps({ id, stage, sample, approval, blockedBy, seconds, selectedReading }:
  Parameters<typeof transferReading>[0] & {id: string | null; seconds?:number; selectedReading?:TransferReading}) {
  const reading = useMemo(() => selectedReading??transferReading({stage, sample, approval, blockedBy}),
    [stage, sample, approval, blockedBy, selectedReading]);
  const selected = useStation(s => s.stage?.reading === reading ? s.stage.selected : reading.initial);
  useLayoutEffect(() => {
    const prior = useStation.getState().stage;
    const choice = prior?.reading === reading && prior.id === id ? prior.selected : reading.initial;
    useStation.setState({stage:{id, reading, selected:choice, seconds}});
  }, [id, reading, seconds]);
  useLayoutEffect(() => () => {
    if (useStation.getState().stage?.reading === reading) useStation.setState({stage:undefined});
  }, [reading]);

  function move(e: KeyboardEvent<HTMLButtonElement>, i: StepIndex) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const next = e.key === "Home" ? 0 : e.key === "End" ? 2 :
      e.key === "ArrowRight" ? stepIndices[(i+1)%3] : e.key === "ArrowLeft" ? stepIndices[(i+2)%3] : undefined;
    if (next === undefined) return;
    e.preventDefault();
    showTransferStep(next, true);
  }

  return <div className="transfer-steps">
    <div role="group" aria-label="Inspect transfer steps" aria-description="Choose a step to read its status. Arrow keys move between steps.">
      {stepIndices.map(i => {
        const step = reading.steps[i];
        const Icon = icons[step.tone];
        return <button key={i} type="button" id={"transfer-step-"+i} data-tone={step.tone}
          aria-current={i === reading.initial ? "step" : undefined} aria-pressed={i === selected}
          aria-controls="transfer-step-note" onClick={() => showTransferStep(i)} onKeyDown={e => move(e,i)}>
          {stepNames[i]}<span><Icon size={14} aria-hidden="true"/>{step.label}</span>
        </button>;
      })}
    </div>
    <p id="transfer-step-note" role="status" aria-atomic="true">
      <span className="sr-only">{reading.summary}. {stepNames[selected]}. </span>{reading.steps[selected].detail}
    </p>
    {selected === 0 && blockedBy && <button type="button" className="text-action" onClick={() => {
      const state = useCitadel.getState();
      state.setGuardian(blockedBy);
      state.setDistrict("tribunal");
      requestAnimationFrame(()=>focusSection("council-"+blockedBy));
    }}>Inspect {blockedBy} checks <ArrowRight size={14}/></button>}
  </div>;
}
