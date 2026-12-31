import { useEffect, useRef, useState } from "react";
import { Download, FileInput, FileSpreadsheet, RefreshCcw, X, ArrowUpRight } from "lucide-react";
import { useNow } from "../lib/rehearsal";
import {
  analyzeCase, baseline, cash, cutLabel, exampleCase, exportCase, importCase, loadMarket, marketCase, MAX_CASE, MAX_DESK_NUMBER, BID_TEXT_LIMIT, parseBids,
  px, readSnapshot, recent, signedCash, sizeLabel, snapshotFresh, withoutBids, type DeskCase, type Snapshot, type Ticket,
} from "./case";
import { reviewStudy } from "./study";
import { saleDecimal, saleUnits, type SaleAllocation } from "../../../../packages/policy/src/executionCapacity.ts";

function iso(n:number) {return new Date(n).toISOString().replace("T"," ").slice(0,19)+" UTC";}
export function sourceTitle(data:DeskCase) {
  const {source}=data;
  const kind=source.kind==="empty"?"No order book":source.kind==="example"?"Illustrative book":source.kind==="snapshot"?"DeepBook snapshot":"Manual book";
  return (data.imported?"Imported · ":"")+kind;
}

function SnapshotLine({data,snapshot,set}: {data:DeskCase;snapshot:Snapshot;set:(t:Partial<Ticket>)=>void}) {
  const now = useNow(1000);
  const primaryFresh=snapshotFresh(snapshot,now);
  const quote=snapshot.independent;
  const canCompareAt=(at:number)=>quote && !data.imported && snapshotFresh(snapshot,at) && recent(quote.observedAt,at);
  const price=data.ticket.referencePrice;
  return <div className="snapshot-line">
    <div className="market-print">
      <span>{data.imported?"Imported time · unverified":!primaryFresh?"Historical snapshot · refresh before use":"Captured snapshot"} · {iso(snapshot.observedAt)}</span>
      <span>{snapshot.bids.length} bid levels · up to 50</span>
    </div>
    <p>DeepBook SUI/USDC · Mainnet market data only. Best bid {snapshot.bids[0]!.price}, ask {snapshot.bestAsk}.
      {" "}<button className="desk-link" disabled={price===snapshot.referencePrice} onClick={()=>set({referencePrice:snapshot.referencePrice})}>
        {price===snapshot.referencePrice?"Using":"Use"} midpoint {snapshot.referencePrice}</button>
      {price!==snapshot.referencePrice&&<> · {quote && price===quote.price?"Reference matches comparison trade":"Custom reference"}</>}
    </p>
    {quote?<p>{quote.source} · {quote.price} as of {iso(quote.observedAt)}.{" "}
      {canCompareAt(now)?<button className="desk-link" disabled={price===quote.price} onClick={()=>{
        // The display updates once per second. Recheck at the moment of use.
        if (canCompareAt(Date.now())) set({referencePrice:quote.price});
      }}>Use comparison trade</button>:
        "Historical comparison only."}</p>:<p>Independent trade unavailable. No substitute price used.</p>}
    <details><summary>Source and timing</summary>
      <p>Pool {snapshot.poolId} · retrieved {iso(snapshot.fetchedAt)}. The time comes from the indexer. Each book is a point-in-time sample. A refresh can reuse a read for 10 seconds. Readings older than 90 seconds are historical.</p>
      <p>An outside quote always remains an assumption. Refreshing replaces the reference with the new midpoint and leaves your negotiated price unchanged.</p>
      <a href="https://docs.sui.io/onchain-finance/deepbook/deepbookv3/deepbookv3-indexer" rel="noreferrer" target="_blank">DeepBook indexer <ArrowUpRight size={13}/></a>
    </details>
  </div>;
}

function SourcePreview({ candidate }: { candidate: DeskCase }) {
  // Evaluate only the incoming inputs. File-supplied verdicts have no role.
  const {result, route, error, allocationError} = analyzeCase(candidate);
  const {source, ticket, shock} = candidate;
  const primary = result && route && baseline(result,route,
    source.kind==="empty" && candidate.study ? reviewStudy(candidate,Date.now()).result : undefined);
  return <div className="source-preview">
    <small>{sourceTitle(candidate)} · {source.bids.length} bid {source.bids.length === 1 ? "row" : "rows"}</small>
    {result && <p>{sizeLabel(result.quantity)} SUI at {px(result.reference)} USDC/SUI · {ticket.maximumLossBps} bp loss tolerance</p>}
    {!result || !route ? <p>Check the ticket after loading. {error ?? allocationError}</p> : <>
      {source.kind==="empty" ? <p>Zero bids assumed. Evaluate a separate pool under AMM pool.</p> :
        <p>{shock.removeBestLevel ? "Remove" : "Keep"} best bid · Withdraw {shock.withdrawnSUI} SUI · Cut {cutLabel(shock.depthHaircutBps)}</p>}
      <p>{sizeLabel(route.outside)} SUI outside · Floor {cash(result.target)} USDC</p>
      {result.maxOutside > 0n && <p>Assumed buyer capacity up to {sizeLabel(result.maxOutside)} SUI at {px(result.quote)} USDC/SUI net. No buyer or quote has been verified.</p>}
      {candidate.study && <p>Includes stress assumptions{candidate.study.inventorySUI && ", a holding"}{candidate.study.providers && ", provider sizes"}{candidate.study.pool && " and manual pool inputs"}. Check their source before relying on them.</p>}
      {primary?.result ? <strong data-result={primary.result.passes?"good":"bad"}>
        {primary.basis==="pool"&&"Pool only · "}{primary.result.net === null ?
          sizeLabel(primary.result.unfilled) + " SUI unfilled" :
          cash(primary.result.net) + " USDC net · " + signedCash(primary.result.margin!) + " margin"}</strong> :
        <p>No estimated proceeds until a pool or buyer is supplied.</p>}
    </>}
  </div>;
}
function openDownload(data: DeskCase) {
  const blob = new Blob([exportCase(data,Date.now())],{type:"application/json"});
  const link = document.createElement("a");
  link.href=URL.createObjectURL(blob); link.download="citadel-sale-case.json";link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5_000);
}
function parseManual(text:string,price:string,base:DeskCase,keepBuyer:boolean): DeskCase {
  if (price.length > MAX_DESK_NUMBER) throw new Error("Use at most 40 characters for the reference price.");
  const bids = parseBids(text);
  const referencePrice = saleUnits(saleDecimal(price,12,"Reference price"),12);
  return {
    source: {kind:"manual",bids},
    ticket:keepBuyer ? {...base.ticket,referencePrice} : {...base.ticket,referencePrice,outsidePrice:referencePrice,outsideCapacity:"0"},
    shock:base.shock,allocation:keepBuyer ? base.allocation : "0",
  };
}

type SourceProps={data:DeskCase;change:(d:DeskCase)=>void;route?:SaleAllocation;pinCurrent?:()=>void};
export function SourcePanel({data,change,route,pinCurrent}:SourceProps) {
  const [pending,setPending]=useState(false);
  const [issue,setIssue]=useState("");
  const [draft,setDraft]=useState<{value:DeskCase;type:"book"|"manual"|"file"|"reset";base:DeskCase}|null>(null);
  const file=useRef<HTMLInputElement>(null);
  const request=useRef<AbortController|null>(null);
  const preview=useRef<HTMLDialogElement>(null);
  const [manual,setManual]=useState("");
  const [noBook,setNoBook]=useState(false);
  const [keepBuyer,setKeepBuyer]=useState(false);
  const [newReference,setNewReference]=useState("");
  const [mark,setMark]=useState("");
  const [manualIssue,setManualIssue]=useState("");
  const [manualOpen,setManualOpen]=useState(false);
  const [keep,setKeep]=useState(false);
  const loading = useRef(0);
  const source=data.source;
  useEffect(()=>()=>{loading.current++;request.current?.abort();},[]);
  function cancel() {
    loading.current++;request.current?.abort();request.current=null;setPending(false);
  }
  function prepare(next:DeskCase,type:NonNullable<typeof draft>["type"]) {
    setManualOpen(false);setIssue("");setKeep(false);setDraft({value:next,type,base:data});
    if(!preview.current!.open)preview.current!.showModal();
  }
  function dismiss(){preview.current?.close();setDraft(null);setManualOpen(false);}
  function adopt(){
    if(!draft)return;
    if(draft.base!==data) {setIssue("Inputs changed while loading. Your edits were kept. Open the source again.");dismiss();return;}
    if(draft.type==="book"&&draft.value.source.kind==="snapshot"){
      try {readSnapshot(draft.value.source.snapshot,Date.now());}
      catch {setIssue("The preview expired. Request a new snapshot.");dismiss();return;}
    }
    if(keep && route)pinCurrent?.();
    change(draft.value);dismiss();
  }
  async function fetchBook() {
    if(request.current)return;
    const controller=new AbortController();
    const id=++loading.current;
    request.current=controller;setIssue("");setPending(true);
    try {
      const snapshot=await loadMarket(controller.signal);
      if(!controller.signal.aborted&&id===loading.current)prepare(marketCase(snapshot,data),"book");
    } catch {
      if(!controller.signal.aborted&&id===loading.current)setIssue("No current order book could be verified. Your existing case is unchanged. Check the local API or try again.");
    } finally {
      if(id===loading.current){request.current=null;setPending(false);}
    }
  }
  async function read(file: File|undefined) {
    if(!file) return;
    const id=++loading.current;
    setPending(true);setIssue("");
    try{
      if(file.size>MAX_CASE)throw new Error("Case exceeds 128 KiB.");
      const candidate=importCase(await file.text());
      if(id===loading.current)prepare(candidate,"file");
    }catch{
      if(id===loading.current)setIssue("This file could not be verified. Choose a Citadel sale case up to 128 KiB. Your current case is unchanged.");
    }finally{if(id===loading.current)setPending(false);}
  }
  function edit() {
    setNoBook(false);setNewReference("");
    setKeepBuyer(data.source.kind!=="example" || data.allocation!=="0" ||
      data.ticket.outsidePrice!==exampleCase().ticket.outsidePrice ||
      data.ticket.outsideCapacity!==exampleCase().ticket.outsideCapacity);
    setManual(data.source.bids.map(b=>b.price+", "+b.size).join("\n"));setMark(data.ticket.referencePrice);
    setManualOpen(true);setManualIssue("");setIssue("");preview.current!.showModal();
  }
  const book=draft?.value.source;
  return <>
    <section className="source-tools" aria-label="Scenario files and depth">
      <button className="source-market" disabled={pending} onClick={fetchBook}>
        <RefreshCcw size={15}/>{pending?"Reading…":source.kind==="snapshot"&&!data.imported?"Refresh DeepBook":"Load DeepBook"}
      </button>
      {pending&&<button onClick={cancel}>Cancel</button>}
      <button disabled={pending} onClick={edit}><FileSpreadsheet size={15}/>Edit bids</button>
      <button disabled={pending} onClick={()=>prepare(exampleCase(),"reset")}>Reset example</button>
      <button disabled={pending} onClick={()=>file.current?.click()}><FileInput size={15}/>Open case</button>
      <input hidden type="file" accept=".json,application/json" ref={file}
        onChange={e=>{void read(e.target.files?.[0]);e.currentTarget.value="";}}/>
      <button disabled={!route||pending} onClick={()=>{try{openDownload(data);}catch{setIssue("Check your inputs before exporting.");}}}><Download size={15}/>Export case</button>
    </section>
    {issue&&<p className="desk-issue" role="alert">{issue}</p>}
    {data.imported&&<p className="desk-note">File replay · Origin and dates are unverified. All results have been recalculated locally.</p>}
    {source.kind==="snapshot"&&<SnapshotLine data={data} snapshot={source.snapshot}
      set={t=>change({...data,ticket:{...data.ticket,...t}})}/>}
    <dialog ref={preview} className="desk-dialog" aria-labelledby="source-heading" onCancel={dismiss}>
      <div className="stack">
        <div className="desk-section-title">
          <h2 id="source-heading">{manualOpen?"Edit the order book":draft?.type==="book"?"Review market snapshot":draft?.type==="reset"?"Restore the worked example?":"Review incoming case"}</h2>
          <button className="icon-button" aria-label="Close preview" onClick={dismiss}><X/></button>
        </div>
        {manualOpen?<form className="stack" onSubmit={e=>{
          e.preventDefault();
          try {prepare(noBook ? withoutBids(newReference,data) : parseManual(manual,mark,data,keepBuyer),"manual");}
          catch(err){setManualIssue(err instanceof Error?err.message:"Check your bids.");}
        }}>
          <div className="study-presets" role="group" aria-label="Depth source">
            <button type="button" aria-pressed={!noBook} onClick={()=>{setNoBook(false);setManualIssue("");}}>Enter bids</button>
            <button type="button" aria-pressed={noBook} onClick={()=>{setNoBook(true);setManualIssue("");}}>Start without an order book</button>
          </div>
          <label>Reference price · USDC/SUI<input value={noBook?newReference:mark}
            aria-invalid={(noBook?newReference:mark).length > MAX_DESK_NUMBER}
            onChange={e=>{(noBook?setNewReference:setMark)(e.target.value);setManualIssue("");}} inputMode="decimal"/></label>
          {noBook?<p>Enter an independent reference. This keeps the mandate size, step, tolerance and costs,
            clears existing bids, shocks and buyer capacity, and opens the manual pool comparison.</p>:<>
          <label>Price, size in SUI<textarea value={manual} spellCheck={false} rows={9} aria-invalid={manual.length >= BID_TEXT_LIMIT}
            onChange={e=>{setManual(e.target.value);setManualIssue("");}}/></label>
          <p>One bid per line. Use decimal points and no thousands separators. Equal prices combine before any cuts. The current mandate and shocks stay in place.</p>
          <div className="study-presets" role="group" aria-label="Buyer assumptions">
            <button type="button" aria-pressed={!keepBuyer} onClick={()=>setKeepBuyer(false)}>Clear buyer capacity</button>
            <button type="button" aria-pressed={keepBuyer} onClick={()=>setKeepBuyer(true)}>Keep buyer assumptions</button>
          </div>
          {keepBuyer && <p>Preserve the current outside price, capacity and allocation as unverified assumptions.</p>}
          </>}
          {manualIssue&&<p role="alert" className="desk-issue">{manualIssue}</p>}
          <button className="btn btn-primary" type="submit">{noBook?"Preview without bids":"Preview bids"}</button>
        </form>:draft&&<>
          <SourcePreview candidate={draft.value}/>
          {book?.kind==="snapshot"&&<p>As of {iso(book.snapshot.observedAt)}. Bid {book.bids[0]!.price} · ask {book.snapshot.bestAsk} · midpoint {px(saleDecimal(book.snapshot.referencePrice,12,"Price"))}.</p>}
          {draft.type==="book"&&<p>{data.source.kind==="snapshot"&&!data.imported?
            "Refresh updates the book and midpoint. The negotiated price and size, cost assumptions, shocks and selected allocation stay unchanged.":
            "Start a new market case with an illustrative 50,000 SUI ticket, 10 bp fee and no outside capacity. The midpoint is an initial assumption for negotiations."}</p>}
          {draft.type==="file"&&<p>Any saved results will be ignored. This file cannot prove who supplied its data.</p>}
          {data.study && !draft.value.study && <p>The replacement resets the risk tests and clears holding, provider and pool inputs.
            {route ? pinCurrent ? " Pin the current case to keep them." : " Export the current case first to keep them." :
              " Keep the current case and correct the inputs to export it first."}</p>}
          {route && pinCurrent && draft.base===data && <label className="source-keep">
            <input type="checkbox" checked={keep} onChange={e=>setKeep(e.target.checked)}/>
            Pin current case for comparison
          </label>}
          <p>{keep && pinCurrent ? "Both cases stay in this tab until reload." :
            "Replacing this case discards unsaved edits."} Transfer plans, policy and wallet stay unchanged.</p>
          {draft.type==="manual"&&<button className="desk-link" onClick={()=>{setManualOpen(true);setManualIssue("");}}>Back to editing</button>}
          <div className="actions"><button className="btn" onClick={dismiss}>Keep current case</button>
            <button className="btn btn-primary" onClick={adopt}>{draft.type==="book"?"Use snapshot":draft.type==="manual"?
              book?.kind==="empty"?"Continue without bids":"Use edited bids":"Replace case"}</button>
          </div>
        </>}
      </div>
    </dialog>
  </>;
}
