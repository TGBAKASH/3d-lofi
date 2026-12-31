import { useId, useState } from "react";
import { ArrowRight, Clock3 } from "lucide-react";
import {
  DAY, formatAmount, type DecisionKind, type ProjectionFrame,
} from "../../../packages/policy/src/index.ts";
import { usePlan } from "./lib/rehearsal";

const MINUTE = 60_000;
const W = 520;
export const sui = (n: bigint | string) => formatAmount(String(n), "SUI");

export function verdict(d: DecisionKind) {
  if (d === "ALLOWED") return "Within limits";
  if (d === "NEEDS_HUMAN_APPROVAL") return "Approval threshold reached";
  if (d === "INSUFFICIENT_INFORMATION") return "Needs details";
  return "Blocked";
}

export function timeLabel(ms: number) {
  if (ms <= 0) return "Now";
  if (ms < 1000) return "+" + ms + "ms";
  const seconds = Math.ceil(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  return "+" + [h && h + "h", m && m + "m", s && s + "s"].filter(Boolean).join(" ");
}

export function localTime(at: number, precise = false) {
  return new Date(at).toLocaleString(undefined, {
    weekday: "short", hour: "numeric", minute: "2-digit", second: "2-digit",
    ...(precise && at % 1000 !== 0 ? { fractionalSecondDigits: 3 } : {}),
  });
}

interface ChartProps {
  frames: ProjectionFrame[];
  frame: ProjectionFrame;
  ceiling: bigint;
  offset: number;
  pinned: boolean;
}

/** Scale the step line against the allowance before the selected request,
 * including higher priority drafts. All decisions use exact integer MIST. */
export function WindowChart({ frames, frame, ceiling, offset, pinned }: ChartProps) {
  const { selected, setOffset, sample, jumpTo } = usePlan();
  const row = frame.rows[selected]!;
  const now = frames[0]!.at;
  const target = now + offset;
  const peak = Number(row.amount > ceiling ? row.amount : ceiling) || 1;
  const x = (at: number) => W * (at - now) / DAY;
  const y = (n: bigint) => 111 - Number(n) / peak * 99;
  const marker = x(target);
  const readout = useId();
  const gradient = useId();
  const [showChanges, setShowChanges] = useState(false);
  const [limit, setLimit] = useState(20);
  const time = pinned ? localTime(target,true) : timeLabel(offset);
  const label = `${time} · ${sui(row.before)} SUI left`;
  const line = frames.map((point, i) => {
    const level = y(point.rows[selected]!.before);
    const end = frames[i + 1]?.at ?? now + DAY;
    return (i === 0 ? "M0 " : "V") + level + "H" + x(end);
  }).join("");
  return <section className="window-chart" aria-label="Allowance across 24 hours">
    <div className="chart-key"><span>Available before #{selected + 1}</span><span>Request · {sui(row.amount)} SUI</span></div>
    <div className="scrubber">
      <svg viewBox="0 0 520 120" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#71bbec" stopOpacity=".54"/><stop offset="1" stopColor="#dceef9" stopOpacity=".28"/>
          </linearGradient>
        </defs>
        {[12, 45, 78, 111].map(v => <path key={v} d={`M0 ${v}h520`} stroke="#d8e6ee"/>)}
        {[0, 6, 12, 18, 24].map(h => <path key={h} d={`M${W*h/24} 0v111`} stroke="#d4e3ed" strokeDasharray="3 4"/>)}
        <path d={line + "V111H0Z"} fill={`url(#${gradient})`}/>
        <path d={line} fill="none" stroke="#1671ad" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
        <path d={`M0 ${y(row.amount)}h${W}`} stroke="#cc4717" strokeWidth="2" strokeDasharray="6 4"/>
        {frames.length <= 32 && frames.slice(1).map(f => <circle key={f.at} cx={x(f.at)} cy={y(f.rows[selected]!.before)} r="4" fill="#1671ad" stroke="#fff" strokeWidth="2"/>)}
        <path d={`M${marker} 0v112`} stroke="#0a213a" strokeWidth="2"/>
        <circle cx={marker} cy={y(row.before)} r="6" fill="#0a213a" stroke="#fff" strokeWidth="2"/>
      </svg>
      <input type="range" min="0" max="1440" step="1" value={Math.round(offset / MINUTE)}
        aria-label="Preview time" aria-valuetext={label} aria-describedby={readout}
        onChange={event => setOffset(event.currentTarget.valueAsNumber * MINUTE)}/>
    </div>
    <div className="ticks">{[0, 6, 12, 18, 24].map(h =>
      <button key={h} onClick={() => setOffset(h * 60 * MINUTE)}>{h ? h + "h" : "Now"}</button>)}</div>
    <output id={readout} data-status={row.decision.decision}>
      <span><Clock3 size={15}/>{label}</span>
      <strong>{verdict(row.decision.decision)}</strong>
    </output>
    {pinned ? <small className="muted">Fixed local time · {timeLabel(offset)} from now. Move the slider to follow the clock.</small> :
      !sample && <small className="muted">Local time · {localTime(target)}</small>}
    <details className="windows" onToggle={e => setShowChanges(e.currentTarget.open)}>
      <summary>All changes over 24 hours</summary>
      {showChanges && <>
      <table className="table"><thead><tr><th>Jump to</th><th>Freed</th><th>Before #{selected + 1}</th><th>After plan</th></tr></thead>
        <tbody>{frames.slice(0,limit).map(f =>
          <tr key={f.at === now ? "start" : f.at}>
            <td><button className="text-action" onClick={() => jumpTo(f.at, now)}>
              {sample ? timeLabel(f.at - now) : f.at === now ? "Now" : localTime(f.at,true)} <ArrowRight size={13}/>
            </button></td>
            <td>{f.released ? "+" + sui(f.released) : "—"}</td>
            <td>{sui(f.rows[selected]!.before)}</td><td>{sui(f.remaining)}</td>
          </tr>)}</tbody>
      </table>
      {frames.length>limit && <button className="btn btn-sm" onClick={() => setLimit(n => n+20)}>
        Show more changes ({frames.length-limit} remaining)
      </button>}
      <small>All amounts in SUI. “Freed” is earlier spend leaving the 24-hour window. A grant or duplicate check can also change with time.</small>
      </>}
    </details>
  </section>;
}
