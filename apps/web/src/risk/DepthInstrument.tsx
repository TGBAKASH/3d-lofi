import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, ChartColumn, ChevronLeft, ChevronRight, Scan } from "lucide-react";
import type { SaleAnalysis, SaleAllocation } from "../../../../packages/policy/src/executionCapacity.ts";
import type { SaleScenario } from "../../../../packages/policy/src/saleRisk.ts";
import { useCitadel } from "../lib/store";
import { cutLabel, px, sizeLabel } from "./case";
import { scenarioNames, shortResult } from "./studyText";
import { adjustedBid, depthColumns, MAX_DEPTH_COLUMNS, type DisplayColumn } from "./depth";
import { FillTimeline } from "./FillTimeline";
import type { openDepthScene } from "./depthScene";
import "./depth.css";

function Graphic({cols,index,focus,detail,drop}: {cols:DisplayColumn[];index:number;focus:(i:number)=>void;detail:boolean;drop:number}) {
  return <div className="book-projection">{cols.map((col,i)=>
    <button key={i} type="button" aria-label={detail?"Inspect bid "+(col.start+1):"Inspect bid group "+(i+1)}
      aria-description={adjustedBid(col.first,drop)+(col.first===col.last?"":" to "+adjustedBid(col.last,drop))+" USDC/SUI"} aria-pressed={i===index}
      onClick={()=>focus(i)}>
      <span style={{height:Math.max(0,col.totalHeight-col.usedHeight-col.remainingHeight)*100+"%"}}/>
      <span style={{height:col.remainingHeight*100+"%"}}/>
      <span style={{height:col.usedHeight*100+"%"}}/>
      {col.priceBand && <i className="depth-price-bar" style={{background:"linear-gradient(90deg,#54ead2 "+col.priceBand.ratio*100+"%,#fea063 0)"}}/>}
      {col.checkpoint && <i className="depth-checkpoint" data-excess={col.checkpoint.exceeds} style={{bottom:col.usedHeight*100+"%"}}/>}
    </button>
  )}</div>;
}

export function DepthInstrument({a,route,openLoss,test,clearTest,slippageBps}: {
  a:SaleAnalysis;route?:SaleAllocation;openLoss:(price?:bigint)=>void;test?:SaleScenario;clearTest:(back:boolean)=>void;slippageBps?:number;
}) {
  const [requested,setRequested]=useState(true);
  const [status,setStatus]=useState<"loading"|"rendered"|"failed">("loading");
  const [elevation,setElevation]=useState(false);
  const [hover,setHover]=useState<number>();
  const [trace,setTrace]=useState<{scenario:SaleScenario;step:number}>();
  const tracing=trace && trace.scenario===test ? trace : undefined;
  const stop=tracing?.scenario.trace.stops[tracing.step];
  const motion=useCitadel(s=>s.motion);
  const canvas=useRef<HTMLCanvasElement>(null);
  const scene=useRef<ReturnType<typeof openDepthScene>|null>(null);
  // Keep the same price selected through allocation and shock edits. A
  // replacement book may put completely different bids at these indices.
  const book = useMemo(()=>a.levels.map(l=>l.price+":"+l.original).join(","),[a]);
  const [selection, setSelection] = useState<{ book: string; index: number; expanded?: number }>({book,index:0});
  // Reset before committing the new book. An effect would briefly present the
  // previous group's controls and price to assistive tools and the 3D picker.
  const { index:i, expanded } = selection;
  if (selection.book !== book) setSelection({book,index:0});
  const overview = useMemo(()=>depthColumns(a,route,MAX_DEPTH_COLUMNS,undefined,test,slippageBps,stop),[a,route,test,slippageBps,stop]);
  const group = expanded===undefined ? undefined : overview[expanded];
  const cols = useMemo(()=>group ? depthColumns(a,route,MAX_DEPTH_COLUMNS,group,test,slippageBps,stop) : overview,[a,route,group,overview,test,slippageBps,stop]);
  const index = Math.min(i,cols.length-1);
  const focus=useCallback((index:number)=>setSelection(s=>({...s,index})),[]);
  const props=useMemo(()=>({cols,focused:index,motion,elevation}),[cols,index,motion,elevation]);
  const latest=useRef(props);
  const col=cols[index]!;
  const peek=hover === undefined ? undefined : cols[hover];
  const single=col.start===col.end;
  const price=single && col.size>0n ? col.first : undefined;
  const drop = test?.moveBps ?? 0;
  const prices=adjustedBid(col.first,drop)+(single ? "" : "–"+adjustedBid(col.last,drop));
  const filled=route ? sizeLabel(col.used) : "—";
  const unused=sizeLabel(col.size-col.used);
  const removed=sizeLabel(col.original-col.size);
  const wide=prices.length>13 || Math.max(filled.length,unused.length,removed.length)>10;
  const rowLabel=group ? "bid" : "bid group";
  const show=requested && status==="rendered";
  useEffect(()=>{latest.current=props;scene.current?.update(props);},[props]);
  useEffect(()=>setTrace(undefined),[test]);
  useEffect(()=>{
    if(!requested)return;
    const target=canvas.current!;
    let stopped=false;
    const fail=()=>{if(!stopped){setStatus("failed");setRequested(false);}};
    async function start(){
      await Promise.resolve();
      if(stopped)return;
      if(!target.getContext("webgl2",{antialias:true,alpha:true,powerPreference:"low-power"})) return fail();
      const {openDepthScene}=await import("./depthScene");
      if(stopped)return;
      scene.current=openDepthScene(target,latest.current,focus,fail,setHover);
      setStatus("rendered");
    }
    start().catch(fail);
    return ()=>{stopped=true;scene.current?.close();scene.current=null;};
  },[requested,focus]);
  function step(by:number){focus((index+by+cols.length)%cols.length);}
  function toggleGroup(){
    setSelection(group ? {book,index:group.index} : {book,index:0,expanded:index});
  }
  function traceTo(step:number){
    if(!test)return;
    const target=test.trace.stops[step];
    if(!target)return;
    setTrace({scenario:test,step});
    const index=overview.findIndex(col=>col.start<=target.index&&target.index<=col.end);
    if(group && group.start<=target.index && group.end>=target.index) {
      setSelection({book,index:target.index-group.start,expanded});
    } else setSelection({book,index});
  }
  return <section className="book-instrument" id="sale-depth" tabIndex={-1} aria-label="Bid depth">
    <div className="book-tools">
      <h2>Bid depth <small>{a.levels.length} {a.levels.length===1?"price":"prices"}</small></h2>
      <div className="book-modes" role="group" aria-label="Depth display">
        {show&&<button aria-label="Overhead view" aria-pressed={elevation} onClick={()=>setElevation(!elevation)}><Scan size={16}/></button>}
        <button aria-pressed={requested} onClick={()=>{if(!requested){setStatus("loading");setRequested(true);}}}><Box size={14}/>{status==="failed"?"Retry 3D":"3D"}</button>
        <button aria-pressed={!requested} onClick={()=>setRequested(false)}><ChartColumn size={14}/>2D</button>
      </div>
    </div>
    {test && <div className="depth-test">
      <strong>{scenarioNames[test.id]} · {tracing ? "Tracing book fills" : shortResult(test)}</strong>
      <small>Preview only. {test.moveBps>0 && "Prices include the "+cutLabel(test.moveBps)+" drop. "}The selected split is unchanged.</small>
      <div>
        <button type="button" onClick={()=>clearTest(true)}>Return to tests</button>
        <button type="button" onClick={()=>clearTest(false)}>Show selected depth</button>
        {test.bookFilled>0n && slippageBps!==undefined && <button type="button" aria-expanded={!!tracing}
          onClick={()=>tracing ? setTrace(undefined) : traceTo(0)}>{tracing ? "Close fill trace" : "Trace book fills"}</button>}
      </div>
    </div>}
    <div className="book-model" data-ready={show}>
      {!show&&<Graphic cols={cols} index={index} focus={focus} detail={!!group} drop={drop}/>}
      {requested&&<canvas ref={canvas} aria-hidden="true"/>}
      {show && peek && <div className="depth-peek" aria-hidden="true">
        <strong>{adjustedBid(peek.first,drop)}{peek.first!==peek.last && "–"+adjustedBid(peek.last,drop)} USDC/SUI</strong>
        <span>{sizeLabel(peek.size)} SUI available{route && " · "+sizeLabel(peek.used)+" filled"}</span>
      </div>}
      {status==="failed"&&<small className="book-fallback" role="status">3D unavailable · 2D view</small>}
    </div>
    {tracing && slippageBps !== undefined && <FillTimeline row={tracing.scenario} step={tracing.step}
      limit={slippageBps} jump={traceTo}/>}
    {test && slippageBps!==undefined && <div className="depth-band-key">
      <div><span><i/>At or above {adjustedBid(a.reference,slippageBps)} USDC/SUI</span><span><i/>Below</span></div>
      <small>{col.priceBand ? sizeLabel(col.priceBand.eligible)+" of "+sizeLabel(col.size)+" SUI here is within the per-bid limit. "+
        sizeLabel(col.used-col.priceBand.used)+" SUI fills below it." : "No surviving bids in this column."}
        {" "}The slippage test uses the average across fills.</small>
    </div>}
    <div className="book-rail" data-wide={wide} aria-live="polite" aria-atomic="true">
      <button type="button" aria-label={"Previous "+rowLabel} onClick={()=>step(-1)}><ChevronLeft size={18}/></button>
      <div className="book-price"><span>Bid {col.start+1}{col.end!==col.start?"–"+(col.end+1):""} · USDC</span>
        <b>{prices}</b></div>
      <div><span><i/>Filled · SUI</span><b>{filled}</b></div>
      <div><span><i/>{route?"Unused":"Available"}</span><b>{unused}</b></div>
      <div><span><i/>Removed</span><b>{removed}</b></div>
      <button type="button" aria-label={"Next "+rowLabel} onClick={()=>step(1)}><ChevronRight size={18}/></button>
    </div>
    {(group || !single)&&<div className="depth-zoom">
      <span>{group ? "Bids "+(group.start+1)+"–"+(group.end+1)+" · scaled to this group" : "Adjacent prices grouped"}</span>
      <button type="button" aria-expanded={!!group} onClick={toggleGroup}>
        {group ? "All "+a.levels.length+" prices" : "Inspect bids "+(col.start+1)+"–"+(col.end+1)}
      </button>
    </div>}
    <small className="depth-note">{!route ? "Check the allocation to show fills." :
      group && !test ? "Select a price to check its loss." : "Select a column to inspect size. Best price on the left."}
      {!test&&route&&single&&a.visible>0n&&<> <button type="button" className="depth-loss-link" onClick={()=>openLoss(price)}>
        {price===undefined?"Test remaining bids":"Test loss at "+px(price)+" USDC/SUI"}
      </button></>}
    </small>
  </section>;
}
