import { useRef, useState, type KeyboardEvent } from "react";
import type { PoolBand, SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";
import { cutLabel, signedCash } from "./case";
import { marginTick } from "./curve";

function span(band: PoolBand) {
  return "Above "+cutLabel(band.aboveBps)+" through "+cutLabel(band.toBps);
}
function detail(band: PoolBand) {
  if (!band.complete) return "No complete stepped allocation in this range.";
  const range = band.lowMargin === band.highMargin
    ? signedCash(band.highMargin!)
    : signedCash(band.lowMargin!)+" to "+signedCash(band.highMargin!);
  return range+" USDC margin. "+band.passing+" of "+band.complete+" complete sizes meet the floor.";
}

/** No interpolation across gaps. A mark spans the extreme exact margins
 * of distinct complete sizes in (lower, upper]. Empty bands remain hatched. */
export function PoolProfile({ result, choose }: {
  result: NonNullable<SaleRisk["pool"]>; choose: (bps:number)=>void;
}) {
  const [exit, setExit] = useState(false);
  const [preview, setPreview] = useState<number>();
  const chart = useRef<HTMLDivElement>(null);
  const {profile} = exit ? result.stressedSearch : result.normalSearch;
  const selected = result.selectedBand;
  const active = preview ?? selected ?? 0;
  const inspected = profile[active]!;
  const upper = profile.reduce((n,b) => b.highMargin !== null && b.highMargin > n ? b.highMargin : n,0n);
  const lower = profile.reduce((n,b) => b.lowMargin !== null && b.lowMargin < n ? b.lowMargin : n,0n);
  const y = (v: bigint) => upper === lower ? 50 : 5+90*Number(upper-v)/Number(upper-lower);
  const zero = y(0n);
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const next = event.key==="ArrowRight" ? Math.min(index+1,profile.length-1) :
      event.key==="ArrowLeft" ? Math.max(index-1,0) : event.key==="Home" ? 0 : event.key==="End" ? profile.length-1 : null;
    if (next !== null) {
      event.preventDefault();
      chart.current?.querySelectorAll("button")[next]?.focus();
    }
  }
  return <div className="pool-profile">
    <div className="desk-section-title">
      <h4>Pool size and margin</h4>
      <div className="study-presets" role="group" aria-label="Pool profile">
        <button type="button" aria-pressed={!exit} onClick={()=>setExit(false)}>Initial</button>
        <button type="button" aria-pressed={exit} onClick={()=>setExit(true)}>After exit</button>
      </div>
    </div>
    <div className="pool-caption">
      <span>Margin · USDC</span><span><i/> Range</span><span><i/> Best in band</span><span><i/> No fill</span>
    </div>
    <div className="pool-chart-main">
      <div className="curve-y" aria-hidden="true">
        {[upper,0n,lower].map((v,i)=>i!==1 && Math.abs(y(v)-zero)<18 ? null :
          <span key={i} style={{top:y(v)+"%"}} title={signedCash(v)+" USDC"}>{marginTick(v)}</span>)}
      </div>
      <div className="pool-chart" ref={chart} role="group" aria-label="Margins by actual pool share"
        onPointerLeave={()=>setPreview(undefined)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setPreview(undefined);}}>
        <i style={{top:zero+"%"}}/>
        {profile.map((band,index)=>{
          const high = band.highMargin===null ? null : y(band.highMargin);
          const low = band.lowMargin===null ? null : y(band.lowMargin);
          return <button type="button" key={index} aria-label={span(band)} aria-description={detail(band)}
            aria-disabled={!band.complete} data-active={index===active} data-selected={index===selected}
            tabIndex={active===index ? 0 : -1}
            onFocus={()=>setPreview(index)}
            onPointerEnter={e=>{if(e.pointerType!=="touch")setPreview(index);}}
            onKeyDown={e=>keyboard(e,index)}
            onClick={()=>{setPreview(index);if(band.bestBps!==null)choose(band.bestBps);}}>
            {high!==null && low!==null ? <>
              <i style={{top:high+"%",height:(low-high)+"%"}}/>
              <b style={{top:high+"%"}} data-pass={band.highMargin!>=0n}/>
            </> : <em/>}
          </button>;
        })}
      </div>
    </div>
    <div className="pool-axis"><span>0%</span><span>Ticket routed to pool</span><span>100%</span></div>
    <div className="pool-inspect" role="status">
      <strong>{span(inspected)}</strong><p>{detail(inspected)}</p>
    </div>
    <small>Select a band to test its highest net, or use ← and → to inspect and Enter to select. Each band spans five percentage points of the actual stepped amount. A dark underline marks the current band.</small>
  </div>;
}
