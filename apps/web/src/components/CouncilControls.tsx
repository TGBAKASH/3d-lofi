import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { runAdvisory, guardianRoles } from "../lib/agents";
import { focusSection, useCouncilReview } from "../lib/station";
import { useCitadel, type AgentId } from "../lib/store";
import { councilChecks, seats, statusName, stepSeat, topics } from "../world/council";
import { CheckMark } from "./CouncilChecks";
import { reviewSignals, findingLabel } from "../world/reviewSignals";

export function CouncilControls({select}: {select: (agent: AgentId | null) => void}) {
  const guardian = useCitadel(s=>s.guardian);
  const {review,stale,unavailable,paused} = useCouncilReview();
  const selected=useCitadel(s=>s.worldReview);
  const verified=selected?reviewSignals(selected,undefined,paused).findings:null;
  const row = useRef<HTMLElement>(null);
  const returnTo = useRef<AgentId | "close" | null>(null);
  const index = guardian ? seats.indexOf(guardian) : -1;
  const note = guardian && review
    ? runAdvisory(review.proposal,review.decision,review.evidenceId).find(n=>n.agentId===guardian)
    : null;

  // A mouse pick leaves panel focus alone. Keyboard users return to the
  // exact seal they left, even after cycling through several guardians.
  useLayoutEffect(()=>{
    if (!returnTo.current) return;
    row.current?.querySelector<HTMLButtonElement>('[data-seat="'+returnTo.current+'"]')?.focus({preventScroll:true});
    returnTo.current = null;
  }, [guardian]);

  function keyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && guardian) {
      e.preventDefault();
      returnTo.current=guardian;
      select(null);
      return;
    }
    const i = guardian ? index : seats.indexOf((e.target as HTMLElement).dataset.seat as AgentId);
    if (i < 0) return;
    const target = e.key === "ArrowRight" ? stepSeat(i,1) : e.key === "ArrowLeft" ? stepSeat(i,-1)
      : e.key === "Home" ? seats[0] : e.key === "End" ? seats.at(-1) : null;
    if (!target) return;
    e.preventDefault();
    if (guardian) select(target);
    else row.current?.querySelector<HTMLButtonElement>('[data-seat="'+target+'"]')?.focus({preventScroll:true});
  }

  if (guardian) return <section className="map-readout guardian-focus council-focus" aria-label="Focused guardian"
    ref={row} onKeyDown={keyDown}>
    <div className="clock-subject">
      <button aria-label="Previous guardian" onClick={()=>select(stepSeat(index,-1))}><ChevronLeft/></button>
      <strong>{guardian} <span>· {selected?.notes?.[guardian]?.title??guardianRoles[guardian]}</span></strong>
      <button aria-label="Next guardian" onClick={()=>select(stepSeat(index,1))}><ChevronRight/></button>
    </div>
    <p aria-live="polite">{selected ? (selected.stale?"Snapshot out of date. Refresh the verified transfer.":selected.notes?.[guardian]?.summary??"No finding recorded for this stage.") : unavailable ? "Saved activity is unavailable. Local checks are illustrative."
      : stale ? "Recheck the request in Tribunal to update these notes."
      : note?.summary ?? "Check an instruction to see this guardian’s local notes."}</p>
    <div className="council-actions">
      <button data-seat="close" onClick={e=>{
        if (!e.detail) returnTo.current=guardian;
        select(null);
      }}><ArrowLeft/> All guardians</button>
      {selected&&<button onClick={()=>focusSection("transfer-finding-"+guardian)}>View finding <ArrowRight/></button>}
      {review && !selected && <button onClick={()=>focusSection("council-"+guardian)}>See {topics[guardian].toLowerCase()} checks <ArrowRight/></button>}
    </div>
  </section>;

  return <section ref={row} className="map-readout council-strip" aria-label="Inspect a guardian"
    aria-description="Arrow keys move between guardians. Enter opens the selected finding. Escape returns here." onKeyDown={keyDown}>
    {seats.map(id=>{
      const checks = review && councilChecks(review.decision,id);
      const text = verified?findingLabel[verified[id]]:unavailable ? "Saved activity unavailable" : stale ? "Review out of date"
        : checks ? checks.map(rule=>rule.title+" · "+statusName[rule.status]).join(". ") : "No local review";
      return <button key={id} data-seat={id} aria-label={"Focus "+id} aria-description={topics[id]+". "+text}
        title={id+" · "+text} onClick={e=>{
          if (!e.detail) returnTo.current="close";
          select(id);
        }}>
        <span>{id.charAt(0)+id.slice(1).toLowerCase()}</span>
        {verified?<span className="council-topic">{findingLabel[verified[id]]}</span>:checks ? <span className="council-marks">{checks.map(check => <CheckMark key={check.id} rule={check}/>)}</span>
          : <span className="council-topic">{topics[id]}</span>}
      </button>;
    })}
    {!selected&&(unavailable||stale) && <small role="status">{unavailable ? "Saved activity unavailable" : "Review out of date"}</small>}
  </section>;
}
