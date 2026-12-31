import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { DAY, type ProjectionFrame } from "../../../../packages/policy/src/index.ts";
import { usePlan } from "../lib/rehearsal";
import { containsTime, type TimingAnalysis, type TimingInterval } from "../lib/timing";
import { localTime, sui, timeLabel } from "../WindowChart";

const percent = (offset: number) => offset / DAY * 100 + "%";

function Track({ intervals, now, offset }: { intervals: TimingInterval[]; now: number; offset: number }) {
  return <span className="timing-track" aria-hidden="true">
    {intervals.map((w,i) => <i key={i} data-approval={w.requiresApproval}
      style={{ left: percent(w.start-now), width: percent(w.end-w.start) }}/>)}
    <b style={{ left: percent(offset) }}/>
  </span>;
}

/** The entire timeline is derived from the policy rows. Separated openings
 * matter when an earlier request starts fitting and takes capacity back. */
export function TimingBands({ timing, frame, offset }: { timing: TimingAnalysis; frame: ProjectionFrame; offset: number }) {
  const { selected, select, jumpTo, sample } = usePlan();
  const [open, setOpen] = useState<number | null>(null);
  const { now } = timing;
  const label = (t:number) => t === now ? "Now" : sample ? timeLabel(t-now) : localTime(t,true);
  const rows = [...timing.requests, timing.plan];
  const combined = rows.length-1;
  const expanded = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open !== null) expanded.current?.scrollIntoView({ block:"nearest" });
  }, [open]);
  if (combined === 1 && rows[0]!.length <= 1 && (!rows[0]![0] || rows[0]![0].endInclusive)) return null;

  return <section className="timing-bands" aria-label="Transfer openings">
    <div className="split-title">
      <h4>When each request fits</h4>
      <span className="micro">Next 24h</span>
    </div>
    <p>Each row assumes the requests above it go first. Pick a row to inspect its times.</p>
    {rows.map((intervals,i) => {
      const isPlan = i === combined;
      if (isPlan && combined === 1) return null;
      const title = isPlan ? "All together" : "#" + (i+1) + " · " + sui(frame.rows[i]!.amount) + " SUI";
      const fit = intervals.find(w => containsTime(w,now+offset));
      const status = fit ? fit.requiresApproval ? "Approval" : "Fits" : "Blocked";
      return <div className="timing-lane" key={i} data-current={!isPlan && i === selected} ref={open === i ? expanded : null}>
        <button type="button" aria-expanded={open===i} onClick={() => {
          if (!isPlan) select(i);
          setOpen(open===i ? null : i);
        }}>
          <strong>{title}</strong>
          <Track intervals={intervals} now={now} offset={offset}/>
          <span>{status}</span><ChevronDown size={15}/>
        </button>
        {open === i && <div className="timing-range">
          {intervals.length === 0 ? <small>No opening in the next 24 hours under these rules.</small> :
            intervals.map((interval,j) => <div key={j}>
              <button className="text-action" onClick={() => {
                if (!isPlan) select(i);
                jumpTo(interval.start,now);
              }}>
                {interval.start === interval.end ? "At " : "From "}{label(interval.start)} <ArrowRight size={13}/>
              </button>
              {interval.start !== interval.end && (interval.endInclusive ? <span>through {label(interval.end)}</span> :
                <button className="text-action" onClick={() => {
                  if (!isPlan) select(i);
                  jumpTo(interval.end,now);
                }}>until {label(interval.end)} <ArrowRight size={13}/></button>)}
              <small>{interval.requiresApproval ? "Extra approval required" : "Within local limits"}</small>
            </div>)}
        </div>}
      </div>;
    })}
    <div className="timing-key"><span>Fits</span><span>Approval needed</span><span>Blocked</span></div>
  </section>;
}
