import { useState } from 'react';
import type { forecast } from '../../../packages/policy/src/forecast.ts';
import { formatAmount } from '../../../packages/policy/src/amounts.ts';

const minute = 60000;
const day = 1440;
const width = 460;
const colors = {
  BLOCKED: '#dd4616',
  NEEDS_HUMAN_APPROVAL: '#936010',
  ALLOWED: '#007761',
  SIMULATION_FAILED: '#dd4616',
  INSUFFICIENT_INFORMATION: '#dd4616',
};

export function verdict(d: string) {
  if (d === 'ALLOWED') return 'Within limits';
  if (d === 'NEEDS_HUMAN_APPROVAL') return 'Approval threshold reached';
  return 'Blocked';
}

/** A step function over time. Keep the SVG and accessible output on the same clock. */
export function WindowChart({ data }: { data: ReturnType<typeof forecast> }) {
  const [offset, setOffset] = useState(0);
  const { changes, amount, current } = data;
  const target = current.at + offset * minute;
  const selected = changes.reduce((prev, point) => point.at <= target ? point : prev, current);
  const peak = Math.max(Number(amount), ...changes.map(c => Number(c.left)));
  const x = (time: number) => width * (time - current.at) / (day * minute);
  const y = (value: string | bigint) => 84 - Number(value) / peak * 74;
  const marker = x(target);
  const time = offset ? '+' + Math.floor(offset / 60) + 'h ' + String(offset % 60).padStart(2, '0') + 'm' : 'Now';
  return <section className="window-chart">
    <div className="legend"><span>Daily capacity left</span><span>Draft amount</span></div>
    <div className="scrubber">
      <svg viewBox="0 0 460 96" preserveAspectRatio="none" aria-hidden="true">
        {[0, 6, 12, 18, 24].map(h => <path key={h} d={'M'+width*h/24+' 0v96'} stroke="#cadeec"/>)}
        {changes.map((point,i) => {
          const start=x(point.at);
          const end=changes[i+1] ? x(changes[i+1]!.at) : width;
          const top=y(point.left);
          const before=y(changes[i-1]?.left ?? point.left);
          return <g key={i}>
            <rect x={start} y={top} width={end-start} height={90-top} fill="#b3dffc"/>
            <path d={'M'+start+' '+before+'V'+top+'H'+end} fill="none" stroke="#136898" strokeWidth={2}/>
          </g>;
        })}
        <path d={'M0 '+y(amount)+'h460'} stroke="#eb4812" strokeWidth={2} strokeDasharray="6 4"/>
        <path d={'M'+marker+' 0v96'} stroke="#0a213a" strokeWidth={2}/>
        <circle cx={marker} cy={y(selected.left)} r={5} fill="#0a213a"/>
      </svg>
      <input type="range" min={0} max={day} value={offset} aria-label="Preview time" aria-valuetext={time}
        onChange={e => setOffset(e.currentTarget.valueAsNumber)}/>
    </div>
    <div className="ticks"><span>Now</span><span>6h</span><span>12h</span><span>18h</span><span>24h</span></div>
    <output>{time} · {formatAmount(String(selected.left),'SUI')} SUI left
      <b style={{color:colors[selected.decision]}}>{verdict(selected.decision)}</b>
    </output>
  </section>;
}
