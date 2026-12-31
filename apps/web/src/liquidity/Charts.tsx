import { useId, useState } from "react";
import { D, percent, type Numeric } from "@citadel/liquidity/money";
import type { Pool, Range } from "@citadel/liquidity/model";
import type { Slice } from "@citadel/liquidity/portfolio";
import { compact, fmt, pct, usd } from "./ui";

export const paints=["#70c5ff","#5ddbc2","#b2a0ff","#f6c172","#fc8e9e","#83a1c9"];
// Decimal values become plot coordinates only after scaling to the viewport.
export function portion(part:Numeric,whole:Numeric) {
  return D.max(0,D.min(100,percent(part,whole)??0)).toNumber();
}
export type Series = {label:string;values:(string|undefined)[];color?:string};
type ChartOptions={
  label:string; labels:string[]; series:Series[]; bars?:boolean;
  format?:(value?:string)=>string; focus?:number; guide?:number;
  steps?:number[]; onSelect?:(index:number)=>void; height?:number;
};
export function Plot({label,labels,series,bars,format=compact,focus,guide,steps,onSelect,height=180}:ChartOptions) {
  const unique=useId();
  const [hover,set]=useState<number>();
  const nums=series.flatMap(s=>s.values).filter(n=>n!==undefined).map(n=>new D(n));
  if(!nums.length||!labels.length)return <div className="gl-blank">No measured values for {label.toLowerCase()}.</div>;
  const low=bars?D.min(0,...nums):D.min(...nums),high=bars?D.max(0,...nums):D.max(...nums);
  const width=800,n=labels.length;
  const bw=width/n;
  const x=(i:number)=>bars?(i+.5)*bw:steps&&steps.length===n&&steps[n-1]!>steps[0]!?
    (steps[i]!-steps[0]!)*width/(steps[n-1]!-steps[0]!):n===1?width/2:i*width/(n-1);
  const y=(v:Numeric)=>high.eq(low)?(bars?height:height/2):height-5-portion(new D(v).sub(low),high.sub(low))*(height-10)/100;
  const at=Math.min(n-1,Math.max(0,hover??focus??n-1));
  const select=(i:number)=>{set(i);onSelect?.(i);};
  const summary=series.map(s=>s.label+" "+format(s.values[at])).join(" · ");
  const pointer=(e:React.PointerEvent<SVGSVGElement>|React.MouseEvent<SVGSVGElement>)=>{
    const box=e.currentTarget.getBoundingClientRect();
    const target=(e.clientX-box.left)/box.width*width;
    let best=0;
    for(let i=1;i<n;i++)if(Math.abs(x(i)-target)<Math.abs(x(best)-target))best=i;
    return best;
  };
  return <div className="gl-plot">
    <div className="gl-row gl-legend"><span>{labels[at]}</span>
      <div className="gl-flex">{series.map((s,i)=><div key={s.label}><i style={{background:s.color??paints[i]}}/>{s.label} <strong>{format(s.values[at])}</strong></div>)}</div></div>
    <div className="gl-plot-area">
      <svg viewBox={"0 0 "+width+" "+height} preserveAspectRatio="none" height={height} width="100%"
        tabIndex={0} role="slider" aria-label={label} aria-valuemin={1} aria-valuemax={n} aria-valuenow={at+1}
        aria-valuetext={labels[at]+" · "+summary}
        onPointerMove={e=>{if(e.pointerType!=="touch")set(pointer(e));}} onPointerLeave={()=>set(undefined)}
        onClick={e=>select(pointer(e))} onKeyDown={e=>{
          const index=e.key==="ArrowLeft"||e.key==="ArrowDown"?Math.max(0,at-1):e.key==="ArrowRight"||e.key==="ArrowUp"?Math.min(n-1,at+1):
            e.key==="Home"?0:e.key==="End"?n-1:-1;
          if(index>=0){e.preventDefault();select(index);}
        }}>
        <defs><linearGradient id={unique} x1="0" x2="0" y1="0" y2="1"><stop stopColor={series[0]?.color??paints[0]} stopOpacity=".28"/><stop offset="100%" stopColor={series[0]?.color??paints[0]} stopOpacity=".005"/></linearGradient></defs>
        {[5,height/3,height*2/3,height-5].map((r,i)=><path key={i} d={"M0 "+r+"H800"} stroke="var(--line)" strokeDasharray="4 5"/>)}
        {series.map((s,j)=>{
          const color=s.color??paints[j]??paints[0];
          const data=s.values;
          if(bars)return <g key={j}>{data.map((v,i)=>v===undefined?null:<rect key={i}
            x={i*bw+Math.min(1,bw/8)} y={Math.min(y(v),y(0))} width={bw-Math.min(2,bw/4)}
            height={Math.abs(y(v)-y(0))} rx={1}
            fill={i===guide?"#effaff":i===at?"#baf6ff":color} opacity={i===at||i===guide?1:.74}/>)}</g>;
          const parts:string[]=[];
          let first=0,last=0;
          data.forEach((v,i)=>{
            if(v===undefined)return;
            if(!i||data[i-1]===undefined)parts.push("M"+x(i)+" "+y(v));
            else parts[parts.length-1]+="L"+x(i)+" "+y(v);
            if(parts.length===1&&parts[0]!.indexOf("L")<0)first=i;
            last=i;
          });
          return <g key={j}>
            {parts.length===1&&j===0&&<path d={parts[0]+"L"+x(last)+" "+height+"H"+x(first)+"Z"} fill={"url(#"+unique+")"}/>}
            <path d={parts.join(" ")} stroke={color} strokeWidth={2.3} vectorEffect="non-scaling-stroke" strokeLinejoin="round" fill="none"/>
            {data.map((v,i)=>v!==undefined&&(i===at||i===n-1||data[i+1]===undefined&&data[i-1]===undefined)?
              <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={color} stroke="var(--panel)" strokeWidth={2}/>:null)}
          </g>;
        })}
        {guide!==undefined&&guide>=0&&guide<n&&<path d={"M"+x(guide)+" 0V"+height} stroke="#d1ebff" opacity=".8" strokeDasharray="4 5"/>}
        <path d={"M"+x(at)+" 0V"+height} stroke="#ecf8ff" opacity=".53"/>
      </svg>
      <div><span>{format(high.toFixed())}</span><span>{format(low.toFixed())}</span></div>
    </div>
    <div className="gl-row gl-axis"><span>{labels[0]}</span><span>{labels[n-1]}</span></div>
  </div>;
}
export function RangeGauge({p,range:r}:{p:Pool;range:Range}) {
  const active=r.active&&!p.paused;
  const state=p.paused?"Pool paused":r.liquidity==="0"?"No liquidity":active?"In range":p.tick<r.lower?"Below range":"Above range";
  const where=portion(new D(p.price).minus(r.min),new D(r.max).minus(r.min));
  return <div className="gl-gauge">
    <div className="gl-row"><strong>{fmt(p.price,7)} {p.b.symbol} / {p.a.symbol}</strong><span className="gl-tag" data-tone={active?"good":"warn"}>{state}</span></div>
    <div className="gl-track" role="img" aria-label={state+" from "+r.min+" to "+r.max+", current "+p.price}>
      <div><i style={{left:where+"%"}} data-tone={active?"good":"warn"}/></div>
    </div>
    <div className="gl-row"><div>{fmt(r.min,7)}<small>Tick {r.lower}</small></div><div>{fmt(r.max,7)}<small>Tick {r.upper}</small></div></div>
    <small>Current tick {p.tick} · Upper bound excluded. Markers outside the range stay at the nearest edge.</small>
  </div>;
}
export function Allocation({items}:{items:Slice[]}) {
  if(!items.length||!items.some(i=>new D(i.pct).gt(0)))return <small>No priced exposure to allocate yet.</small>;
  return <div className="gl-alloc"><div className="gl-stack-bar">{items.map((s,i)=><i key={s.id} title={s.label+" "+pct(s.pct)}
    style={{width:portion(s.pct,100)+"%",background:paints[i%paints.length]}}/>)}</div>
    {items.map((s,i)=><div className="gl-row" key={s.id}><span title={s.id}><i style={{background:paints[i%paints.length]}}/>{s.label}</span><span>{usd(s.usd)} · {pct(s.pct,1)}</span></div>)}
  </div>;
}
