import { useId, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { saleUnits, type SaleAllocation, type SaleAnalysis } from "../../../../packages/policy/src/executionCapacity.ts";
import { cash, quoteRequirement, ranges, signedCash, sizeLabel } from "./case";
import { curve, keyboardAllocation, marginTick, pointerAllocation } from "./curve";

type Props = { a: SaleAnalysis; route?: SaleAllocation; choose: (n:bigint)=>void };
const W=600, H=158;
function Graph({a,route,choose}:Props) {
  const id = useId();
  const [preview,setPreview] = useState<bigint>();
  const {paths,x,y,gaps,high,low} = useMemo(()=>curve(a,route),[a,route]);
  const floor = y(0n)*H;
  const line = (points:{x:number;y:number}[]) => points.map((p,i)=>
    (i?"L":"M")+ (p.x*W).toFixed(3)+" "+(p.y*H).toFixed(3)
  ).join(" ");
  const mark = route ? x(route.outside)*W : null;
  const best = a.best;
  const marginText = !route?"Check allocation":route.margin===null?sizeLabel(route.unfilled)+" SUI unfilled":
    signedCash(route.margin)+" USDC";
  const spoken = !route ? "Check the selected allocation" : sizeLabel(route.outside)+" SUI outside, "+(
    route.margin === null ? marginText+(route.reason==="minimum"?", below the 1 SUI book minimum":", insufficient bids") :
    route.margin === 0n ? "exactly at the floor" :
    route.margin > 0n ? cash(route.margin)+" USDC above the floor" : cash(-route.margin)+" USDC below the floor"
  );
  const pos = (e:React.PointerEvent<SVGSVGElement>)=>{
    const box=e.currentTarget.getBoundingClientRect();
    return pointerAllocation(a,(e.clientX-box.left)/box.width);
  };
  // Let a vertical touch scroll cancel without silently editing the ticket.
  const point = (e:React.PointerEvent<SVGSVGElement>)=>{
    if (e.pointerType==="touch") setPreview(pos(e));
    else choose(pos(e));
  };
  if (!a.maxOutside) return <div className="curve-unavailable">
    <strong>Book only</strong>
    <p>Set an outside size limit of at least {sizeLabel(a.increment)} SUI to model a second source.</p>
  </div>;
  if (!best) return <div className="curve-unavailable">
    <strong>No complete split</strong>
    <p>Even the largest permitted allocation cannot complete this ticket with the displayed bids and venue minimum.</p>
  </div>;
  return <figure className="route-curve">
    <figcaption><span>Margin vs floor · USDC</span>
      <strong data-result={route?.complete ? route.passes?"good":"bad":undefined}>Selected · {marginText}</strong>
    </figcaption>
    <div className="curve-plot">
    <div className="curve-y" aria-hidden="true">
      {[high,0n,low].map((v,i)=>i!==1 && Math.abs(y(v)-y(0n))<.19 ? null:
        <span key={i} style={{top:y(v)*100+"%"}} title={signedCash(v)+" USDC"}>{marginTick(v)}</span>)}
    </div>
    <div className="curve-grid">
    <svg viewBox={"0 0 "+W+" "+H} preserveAspectRatio="none" role="slider" tabIndex={0}
      aria-label="Outside allocation in steps"
      aria-valuemin={0} aria-valuemax={Number(a.maxOutside/a.increment)}
      aria-valuenow={Number((route?.outside??0n)/a.increment)}
      aria-valuetext={spoken} aria-invalid={!route||undefined}
      aria-describedby={id+"help"}
      onKeyDown={e=>{
        if(e.altKey || e.metaKey || e.ctrlKey) return;
        const value=keyboardAllocation(a,route?.outside??0n,e.key);
        if(value!==null){e.preventDefault();choose(value);}
      }}
      onPointerDown={e=>{if(e.isPrimary && e.button===0){e.currentTarget.setPointerCapture(e.pointerId);point(e);}}}
      onPointerMove={e=>{if(e.isPrimary && e.currentTarget.hasPointerCapture(e.pointerId))point(e);}}
      onPointerUp={e=>{
        if(e.isPrimary && e.pointerType==="touch" && e.currentTarget.hasPointerCapture(e.pointerId)) choose(pos(e));
        setPreview(undefined);
      }}
      onPointerCancel={()=>setPreview(undefined)}
      onLostPointerCapture={()=>setPreview(undefined)}>
      <defs>
        <pattern id={id+"gap"} width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M-1 1L1 -1 M0 8L8 0 M7 9L9 7" stroke="#718796" strokeWidth="1"/>
        </pattern>
        <clipPath id={id+"pos"}><rect width={W} height={floor}/></clipPath>
      </defs>
      <rect width={W} height={H} fill="#f4f7f8"/>
      {gaps.map(gap=>{
        // Hatching follows the same nearest-step boundaries as the pointer.
        const from=Math.max(0,x(gap.from)-x(a.increment)/2);
        const to=Math.min(1,x(gap.to)+x(a.increment)/2);
        return <rect key={String(gap.from)} x={W*from} width={W*(to-from)} height={H} fill={"url(#"+id+"gap)"}/>;
      })}
      {a.bands.map(b=><rect key={String(b.from)} x={Math.min(W-2,x(b.from)*W)} width={Math.max(2,(x(b.to)-x(b.from))*W)} height={H} fill="#bcebdc" opacity=".7"/>)}
      {[1,2,3,4].map(i=><line key={i} x1={i*W/5} x2={i*W/5} y2={H} stroke="#142943" strokeOpacity=".09"/>)}
      <path d={"M0 "+floor+"H"+W} stroke="#567080" strokeDasharray="5 5" strokeWidth="1.3"/>
      {paths.map((p,i)=><g key={i}>
        {p.length===1?<circle cx={p[0]!.x*W} cy={p[0]!.y*H} r={4} fill="#1a425a"/>:<>
          <path d={line(p)} stroke="#b64426" strokeWidth="2.5" strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke"/>
          <path d={line(p)} stroke="#00705f" strokeWidth="2.6" strokeLinejoin="round" fill="none" clipPath={"url(#"+id+"pos)"} vectorEffect="non-scaling-stroke"/>
        </>}
      </g>)}
      {route && mark!==null && <>
        <line x1={mark} x2={mark} y2={H} stroke="#0a2239" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>
      </>}
    </svg>
    <i className="curve-best" style={{left:x(best.outside)*100+"%",top:y(best.margin!)*100+"%"}}/>
    {route?.margin!=null && <i className="curve-mark" style={{left:x(route.outside)*100+"%",top:y(route.margin)*100+"%"}}/>}
    {preview!==undefined && <div className="curve-preview" aria-hidden="true">
      <i style={{left:x(preview)*100+"%"}}/><span>{sizeLabel(preview)} SUI</span>
    </div>}
    </div></div>
    <div className="curve-axis"><span>0</span><span>Outside · SUI</span><span>{sizeLabel(a.maxOutside)}</span></div>
    <div className="curve-key"><span><i/>Meets floor</span><span><i/>Below floor</span><span><i/>Selected</span>
      <span><i/>Best split</span>
      {gaps.length>0&&<span className="key-gap"><i/>Cannot fill</span>}
    </div>
    <small id={id+"help"}>Tap, drag or use the arrow keys to test a split. Each step is {sizeLabel(a.increment)} SUI. The dashed line is the minimum.
      <span className="sr-only"> Page Up and Page Down move ten steps. Home and End go to the limits.</span>
    </small>
  </figure>;
}

export function AllocationCurve({a,route,choose,tryQuote}:Props & {tryQuote:(price:bigint,outside:bigint)=>void}) {
  const best = a.best;
  const min = a.minimumPassingAllocation;
  const before = min && min.outside>0n ? a.allocation(min.outside-a.increment) : null;
  const last=a.bands.at(-1);
  const after=last && last.to<a.maxOutside ? a.allocation(last.to+a.increment) : null;
  return <section className="desk-subpanel">
    <div className="desk-section-title"><h2>Allocation test</h2><small>Net outside quote · {saleUnits(a.quote,12)}</small></div>
    <p>{a.levels.length ? "Move SUI from displayed bids to an assumed private buyer. A larger allocation can displace better bids." :
      "With no bids, a separate buyer must take the whole ticket. This calculation excludes the pool."}</p>
    <Graph a={a} route={route} choose={choose}/>
    <div className="route-stepper">
      <button type="button" aria-label="One step less outside" disabled={!route||route.outside===0n} onClick={()=>route && choose(route.outside-a.increment)}><Minus size={17}/></button>
      <div><small>Outside size</small><strong>{route ? sizeLabel(route.outside)+" SUI":"Check size"}</strong></div>
      <button type="button" aria-label="One step more outside" disabled={!route||route.outside>=a.maxOutside} onClick={()=>route && choose(route.outside+a.increment)}><Plus size={17}/></button>
      <div><small>On book</small><strong>{route ? sizeLabel(route.exchange)+" SUI":"—"}</strong></div>
    </div>
    <div className="allocation-facts">
      <div><small>Passing outside sizes</small><strong>{a.bands.length?ranges(a)+" SUI":"None"}</strong><small>In {sizeLabel(a.increment)} SUI steps</small></div>
      <div><small>Best net proceeds</small><strong>{best ? cash(best.net!)+" USDC":"Incomplete"}</strong>
        {best&&<button className="desk-link" onClick={()=>choose(best.outside)}>Use {sizeLabel(best.outside)} SUI outside</button>}
      </div>
    </div>
    {before&&<p className="boundary-proof">One step lower at {sizeLabel(before.outside)} SUI
      {before.margin!==null?" misses the floor by "+cash(-before.margin)+" USDC.":" cannot fill the ticket."}
      {" "}<button className="desk-link" onClick={()=>choose(before.outside)}>Test that split</button>
    </p>}
    {after&&<p className="boundary-proof">One step above the last passing size at {sizeLabel(after.outside)} SUI
      {after.margin!==null?" misses the floor by "+cash(-after.margin)+" USDC.":" cannot fill the ticket."}
      {" "}<button className="desk-link" onClick={()=>choose(after.outside)}>Test upper boundary</button>
    </p>}
    {a.minimumPrice && <p className="boundary-proof">Lowest required net quote across all eligible splits ·
      <strong> {quoteRequirement(a.minimumPrice.price)}</strong> at {sizeLabel(a.minimumPrice.outside)} SUI outside.
      {a.minimumPrice.price===0n?" Book proceeds alone cover the target at this size.":" This assumes a buyer is available."}
      {a.minimumPrice.price>0n && a.minimumPrice.price<=10n**24n && <button className="desk-link"
        disabled={a.quote===a.minimumPrice.price && route?.outside===a.minimumPrice.outside}
        onClick={()=>tryQuote(a.minimumPrice!.price,a.minimumPrice!.outside)}>Test this quote and size</button>}
    </p>}
  </section>;
}
