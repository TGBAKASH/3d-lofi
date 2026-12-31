import { useEffect, useMemo } from "react";
import { ArrowUpRight, ChevronDown, ShieldCheck, X } from "lucide-react";
import { useCitadel, type WorldReview } from "../lib/store";
import { rememberSelection } from "../lib/reviewLink";
import { sceneExpired, verifiedScene } from "../lib/verifiedScene";
import { phaseLabel, reviewSignals, findingLabel } from "../world/reviewSignals";
import { seats } from "../world/council";
import type { Snapshot } from "../../../../packages/policy/src/lifecycle.ts";
import { TransferSteps } from "../world/TransferSteps";
import { transferSnapshot } from "../world/transferPath";

const time=(n:number)=>new Date(n).toISOString().slice(11,19)+" UTC";
function deselect(){
  useCitadel.setState({worldReview:null,guardian:null});
  rememberSelection();
}

/** Follow only the id previously selected in this tab. No credentials are
 * copied out of the team workspace. No automatic RPC, signature or dispatch. */
export function useSceneJournal(){
  const id=useCitadel(s=>s.worldReview?.id);
  useEffect(()=>{
    if(!id)return;
    let closed=false;
    let active:AbortController|undefined;
    let timer:number|undefined;
    function markStale(){
      const current=useCitadel.getState().worldReview;
      if(current&&current.id===id&&!current.stale)useCitadel.setState({worldReview:{...current,stale:true}});
    }
    async function read(){
      if(closed||active||document.hidden)return;
      const old=useCitadel.getState().worldReview;
      if(!old||old.id!==id||old.source!=="local")return;
      active=new AbortController();
      try{
        const response=await fetch("/api/verify",{method:"POST",cache:"no-store",redirect:"error",credentials:"omit",
          headers:{"content-type":"application/json"},body:JSON.stringify({action:"select",id}),
          signal:AbortSignal.any([active.signal,AbortSignal.timeout(6000)])});
        if(!response.ok)throw Error();
        const data:Snapshot=await response.json();
        if(closed || useCitadel.getState().worldReview?.id!==id)return;
        if(data.mode!=="local" || data.authorizesExecution!==false || data.selected?.id!==id || !data.selected ||
          !Number.isSafeInteger(data.now) || !Number.isSafeInteger(data.selected.version) || data.selected.version<(old.version??0) ||
          !data.health||data.health.storage!=="verified")throw Error();
        const next=verifiedScene(data.selected,data);
        const previous=useCitadel.getState().worldReview;
        if(next.version!==previous?.version || next.pause!==previous?.pause || next.available!==previous?.available ||
          next.availableFraction!==previous?.availableFraction ||
          !!previous?.stale!==sceneExpired(next,Date.now())){
          useCitadel.setState({worldReview:{...next,stale:sceneExpired(next,Date.now())}});
        }
        if(next.refreshBy!==undefined&&next.refreshBy>Date.now()){
          clearTimeout(timer);
          timer=window.setTimeout(markStale,next.refreshBy-Date.now()+10);
        }
      }catch{if(!closed)markStale();}
      finally{active=undefined;}
    }
    const update=()=>void read();
    update();
    const interval=window.setInterval(update,12_000);
    document.addEventListener("visibilitychange",update);
    return ()=>{closed=true;active?.abort();clearInterval(interval);clearTimeout(timer);document.removeEventListener("visibilitychange",update);};
  },[id]);
}

function VerifiedKeys({selected}:{selected:WorldReview}){
  const reading=useMemo(()=>transferSnapshot(selected),[selected]);
  return <TransferSteps id={selected.id!} stage="empty" selectedReading={reading}/>;
}
export function SelectedReview(){
  const {worldReview:c,district,guardian,setGuardian,policy}=useCitadel();
  if(!c?.id || c.source!=="local")return null;
  const signals=reviewSignals(c,undefined,policy.paused);
  const stopped=signals.shield==="blocked"||c.changed;
  return <section className="panel selected-review" aria-label="Selected verified transfer">
    <div className="panel-head">
      <span className="micro"><ShieldCheck size={15}/> Verified journal · v{c.policyVersion}</span>
      <button className="text-action" aria-label="Clear transfer from scene" onClick={deselect}><X size={16}/> Clear</button>
    </div>
    <div className="panel-body stack">
      <div className="split-title"><h2 id="execution-review" tabIndex={-1}>{c.label}</h2><strong>{c.amount}</strong></div>
      <div id="execution-status" tabIndex={-1} className={stopped?"alert-banner":c.phase==="CONFIRMED"?"info-banner":"notice"}>
        <strong>{c.declined?"Wallet declined":phaseLabel[c.phase]} · {c.exposure}</strong>
        <p>{c.reason}</p>
      </div>
      {c.stale&&<p className="alert-banner" role="status">Snapshot out of date. Return to the review for current evidence.</p>}
      {c.pause&&<p className="alert-banner">Service paused.</p>}
      {district==="execution"&&<VerifiedKeys selected={c}/>}
      {district==="tribunal"&&<div>
        {seats.map(id=>{
          const note=c.notes?.[id],active=id===guardian;
          return <article className="guardian-row" key={id} data-expanded={active}>
            <button id={"transfer-finding-"+id} aria-expanded={active} onClick={()=>setGuardian(active?null:id)}>
              <span className={"agent-chip agent-"+id}>{id.slice(0,2)}</span>
              <span><strong>{id} · {findingLabel[signals.findings[id]]}</strong><small>{note?.title??"No finding yet"}</small></span>
              <ChevronDown size={16}/>
            </button>
            {active&&<p className="guardian-answer">{note?.summary??"No evidence from this specialist at the selected stage."}</p>}
          </article>;
        })}
      </div>}
      {district==="archive"&&<ol className="selected-history">{c.timeline?.map((r,i)=><li key={i}><small>{time(r.at)} · {phaseLabel[r.phase]}</small><p>{r.message}</p></li>)}</ol>}
      {district==="treasury"&&<dl className="compact-list" id="verified-capacity" tabIndex={-1}>
        <div><dt>Journal allowance before gas</dt><dd>{c.stale?"Refresh needed":c.available}</dd></div>
        <div><dt>Simulated net fee</dt><dd>{c.fee??"Unknown"}</dd></div>
      </dl>}
      <a href="#verify">Open transfer evidence <ArrowUpRight size={14}/></a>
      <small>Observed {time(c.observedAt!)}. The Citadel can inspect this payment. Approval stays in Verified transfers.</small>
    </div>
  </section>;
}
