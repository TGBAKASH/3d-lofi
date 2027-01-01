import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, ChevronRight, Crosshair, Info, Pause, Pin, PinOff, Play, Printer, RefreshCw, SlidersHorizontal } from "lucide-react";
import { saleUnits, type SaleAnalysis } from "../../../../packages/policy/src/executionCapacity.ts";
import type { SaleScenario } from "../../../../packages/policy/src/saleRisk.ts";
import { Brand } from "../components/Brand";
import { useCitadel } from "../lib/store";
import { AllocationCurve } from "./AllocationCurve";
import { BidLossPanel } from "./BidLossPanel";
import { CaseComparison } from "./CaseComparison";
import { evaluatePin } from "./compare";
import { CaseReport } from "./CaseReport";
import { analyzeCase, baseline, CUT_HELP, cutLabel, editCut, emptyCase, loadMarket, marketCase, MAX_DESK_NUMBER, noShock, sizeLabel, type DeskCase, type Ticket } from "./case";
import { DepthInstrument } from "./DepthInstrument";
import { CutLimit, Decision, DepthAudit, Scenarios } from "./Results";
import { SourcePanel, sourceTitle } from "./SourcePanel";
import { reviewStudy } from "./study";
import { SaleRiskStudy, StudyLink } from "./SaleRiskStudy";
import "./desk.css";

// The desk and the transfer workflow can be visited in either order. Only
// retain a draft in this JS session. Never put prices or sizes in a URL.
let session: { data: DeskCase; pinned?: DeskCase } | undefined;
export function inspectGlacierSale(data:DeskCase) {
  if(data.source.kind!=="snapshot" || !analyzeCase(data).result) throw Error("Check the current book and sale size.");
  session = { data:structuredClone(data), pinned:session?.pinned };
  window.location.hash="risk";
}
function Input({title,unit,value,change,integer=false,children}:{
  title:string;unit?:string;value:string;change:(value:string)=>void;integer?:boolean;children?:ReactNode
}) {
  const help = useId();
  const limit = integer ? 5 : MAX_DESK_NUMBER;
  const excessive = value.length > limit;
  return <label className="desk-number"><span>{title}</span>
    <div><input type="text" inputMode={integer?"numeric":"decimal"} autoComplete="off" aria-label={title} value={value}
      aria-invalid={excessive || undefined} aria-describedby={excessive ? help : undefined}
      onChange={e=>change(e.target.value)} spellCheck={false}/>{unit&&<b>{unit}</b>}</div>{children}
    {excessive&&<small className="desk-field-error" id={help}>Use at most {limit} {integer?"digits":"characters"}.</small>}
  </label>;
}

function Parameters({data,set,analysis,choose}: {
  data:DeskCase; set:(d:DeskCase)=>void;analysis?:SaleAnalysis;choose:(n:bigint)=>void
}) {
  const {ticket,shock,allocation}=data;
  const adjust = (key:keyof Ticket)=>(v:string)=>set({...data,ticket:{...ticket,[key]:v}});
  const [percent,setPercent]=useState<string|null>(null);
  const invalidCut=shock.invalidCut!==undefined;
  function cut(depthHaircutBps:number) {
    setPercent(null);
    set({...data,shock:{...shock,depthHaircutBps,invalidCut:undefined}});
  }
  function cutTo(n:number) {
    const next={...data,shock:{...shock,depthHaircutBps:n}};
    const test=analyzeCase(next);
    set({...next,allocation:saleUnits(test.result?.minimumPassingAllocation?.outside??test.result?.best?.outside??0n,9)});
  }
  return <div className="desk-parameters">
    <fieldset>
      <legend><span>01</span> Sale mandate</legend>
      <Input title="Sale size" unit="SUI" value={ticket.quantity} change={adjust("quantity")}/>
      <Input title="Reference price" unit="USDC/SUI" value={ticket.referencePrice} change={adjust("referencePrice")}/>
      <div className="paired-fields">
        <Input title="Loss tolerance" unit="bp" value={ticket.maximumLossBps} change={adjust("maximumLossBps")} integer/>
        <Input title="Exchange fee" unit="bp" value={ticket.exchangeFeeBps} change={adjust("exchangeFeeBps")} integer/>
        <Input title="Cost reserve" unit="USDC" value={ticket.fixedCostUSDC} change={adjust("fixedCostUSDC")}/>
        <Input title="Allocation step" unit="SUI" value={ticket.lotSize} change={adjust("lotSize")}/>
      </div>
      <small>100 bp = 1%. The fee and reserve are assumptions.</small>
    </fieldset>
    {data.source.kind!=="empty" && <fieldset>
      <legend><span>02</span> Liquidity shock</legend>
      <label className="bid-switch">
        <input type="checkbox" checked={shock.removeBestLevel}
          onChange={e=>set({...data,shock:{...shock,removeBestLevel:e.target.checked}})}/>
        <span>Remove best bid</span>
        <b aria-hidden="true"/>
      </label>
      <Input title="Withdraw from the front" unit="SUI" value={shock.withdrawnSUI}
        change={v=>set({...data,shock:{...shock,withdrawnSUI:v}})}/>
      <div className="cut-range">
        <label htmlFor="depth-cut">Cut remaining bids</label>
        <span><input aria-label="Cut percentage" inputMode="decimal" autoComplete="off"
          aria-invalid={invalidCut} aria-describedby={invalidCut?"cut-error":undefined}
          value={shock.invalidCut??percent??String(shock.depthHaircutBps/100)}
          onBlur={()=>setPercent(null)} onChange={e=>{
            const v=e.target.value;
            setPercent(v);
            set({...data,shock:editCut(shock,v)});
          }}/>%</span>
        {invalidCut&&<small className="desk-field-error" id="cut-error">{CUT_HELP}</small>}
        <input id="depth-cut" type="range" min={0} max={10000} step={1} value={shock.depthHaircutBps}
          aria-valuetext={invalidCut?"Choose a new percentage":cutLabel(shock.depthHaircutBps)}
          onChange={e=>cut(e.target.valueAsNumber)}/>
      </div>
      <div className="quick-cuts">
        {[0,1000,2500,5000].map(n=><button key={n} aria-pressed={!invalidCut&&shock.depthHaircutBps===n} onClick={()=>cut(n)}>{cutLabel(n)}</button>)}
        <button onClick={()=>set({...data,shock:{...noShock}})}>Clear shocks</button>
      </div>
      {analysis&&<CutLimit a={analysis} setCut={cutTo}/>}
    </fieldset>}
    <fieldset>
      <legend><span>{data.source.kind==="empty"?"02":"03"}</span> Negotiated liquidity</legend>
      <small>Assume a separate buyer takes part of the sale at a net price you specify.</small>
      <Input title="Outside price" unit="USDC/SUI" value={ticket.outsidePrice} change={adjust("outsidePrice")}/>
      <Input title="Outside size limit" unit="SUI" value={ticket.outsideCapacity} change={adjust("outsideCapacity")}/>
      <Input title="Allocated outside" unit="SUI" value={allocation} change={v=>set({...data,allocation:v})}/>
      {analysis&&<div className="actions">
        <button className="desk-link" onClick={()=>choose(0n)}>None</button>
        <button className="desk-link" onClick={()=>choose(analysis.maxOutside)}>Maximum · {sizeLabel(analysis.maxOutside)} SUI</button>
      </div>}
    </fieldset>
  </div>;
}

export function RiskDesk() {
  const [data,setData]=useState<DeskCase>(()=>session?.data??emptyCase());
  const [pinned,setPinned]=useState<DeskCase | undefined>(()=>session?.pinned);
  const pin=useMemo(()=>pinned && evaluatePin(pinned),[pinned]);
  const [marketLoading,setMarketLoading]=useState(()=>!session?.data);
  const [marketError,setMarketError]=useState("");
  const [showInputs,setShowInputs]=useState(false);
  const [inspected,setInspected]=useState<{source:DeskCase["source"];price:bigint}>();
  const [depthTest,setDepthTest]=useState<{ data:DeskCase; row:SaleScenario }>();
  useEffect(()=>setDepthTest(undefined),[data]);
  const {motion,setMotion}=useCitadel();
  useEffect(()=>{session={data,pinned};},[data,pinned]);
  const fetchLive=()=>{
    const controller=new AbortController();
    setMarketLoading(true);setMarketError("");
    loadMarket(controller.signal).then(snapshot=>{
      if(!controller.signal.aborted){
        setData(prev=>prev.source.kind==="empty" && !prev.ticket.quantity ? marketCase(snapshot,prev) : prev);
      }
    }).catch(()=>{
      if(!controller.signal.aborted) setMarketError("Live DeepBook SUI/USDC orderbook is temporarily unavailable. Retry or enter bids manually.");
    }).finally(()=>{
      if(!controller.signal.aborted) setMarketLoading(false);
    });
    return ()=>controller.abort();
  };
  useEffect(()=>{
    if(session?.data && session.data.source.kind!=="empty") return;
    return fetchLive();
  },[]);
  const change=(next:DeskCase)=>{setMarketError("");setData(next);};
  const pinCurrent=()=>setPinned(structuredClone(data));
  const needsSize=!data.ticket.quantity.trim();
  const {result:a,route,error,allocationError}=useMemo(()=>analyzeCase(data),[data]);
  const risk=useMemo(()=>route ? reviewStudy(data,Date.now()) : undefined,[data,route]);
  const complete=risk?.result ? route : undefined;
  const showDepth=(row:SaleScenario)=>{
    setDepthTest({data,row});
    const target=document.getElementById("sale-depth");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"start"});
  };
  const clearTest=(back:boolean)=>{
    setDepthTest(undefined);
    if (back) {
      const target=document.getElementById("sale-study");
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"start"});
    }
  };
  const choose=(outside:bigint)=>change({...data,allocation:saleUnits(outside,9)});
  const inspect=(price:bigint)=>setInspected({source:data.source,price});
  function openLoss(price?:bigint) {
    if(price===undefined)setInspected(undefined);
    else inspect(price);
    const panel=document.getElementById("bid-loss");
    panel?.focus({preventScroll:true});
    panel?.scrollIntoView({block:"start"});
  }
  const hasBook=data.source.kind!=="empty";
  return <div className="risk-screen" data-motion={motion}>
    <a className="skip-link" href="#risk" onClick={e=>{e.preventDefault();document.getElementById("desk-start")?.focus();}}>Skip to results</a>
    <header className="desk-nav">
      <a href="#home" aria-label="Home"><Brand/></a>
      <nav aria-label="Citadel workspaces">
        <a href="#risk" aria-current="page">Execution desk</a>
        <a href="#glacier/portfolio">Glacier</a>
        <a href="#ops/gate">Transfer lab</a>
        <a href="#citadel/gate">3D Citadel</a>
      </nav>
      <div className="desk-device">
        <span><i/> Read only</span>
        <button title={motion?"Pause motion":"Resume motion"} aria-label={motion?"Pause motion":"Resume motion"} onClick={()=>setMotion(!motion)}>
          {motion?<Pause size={15}/>:<Play size={15}/>}
        </button>
      </div>
    </header>
    <main className="desk-main">
      <div className="desk-title">
        <div>
          <div className="micro"><i className="stripes"/> Execution risk <ChevronRight size={13}/> SUI / USDC</div>
          <h1>Rehearse a sale</h1>
        </div>
        <div className="desk-top-actions">
          <button className="btn btn-sm" disabled={!pinned && !complete}
            title={pinned?"Clear the comparison":"Keep this case to compare with later changes in this tab"}
            onClick={()=>pinned ? setPinned(undefined) : pinCurrent()}>
            {pinned?<><PinOff/>Unpin case</>:<><Pin/>Pin case</>}
          </button>
          <button className="btn btn-sm" disabled={!complete} onClick={()=>window.print()}><Printer size={16}/> Print</button>
        </div>
      </div>
      <div className="source-line">
        <div className="source-label"><span className="micro">{sourceTitle(data)}</span>
          <small>{marketLoading?"Loading live DeepBook book…":!hasBook?"No market book loaded":data.source.kind==="snapshot"?"Live Mainnet order book · modeled fills":"Your prices · no market feed"}</small>
        </div>
        <SourcePanel data={data} change={change} route={complete} pinCurrent={pinned ? undefined : pinCurrent}/>
      </div>
      {marketError&&<div className="desk-issue" role="alert">{marketError}{" "}<button className="desk-link" onClick={()=>{void fetchLive();}}><RefreshCw size={13}/> Retry live book</button></div>}
      {pin&&<CaseComparison pin={pin} current={a && complete ? {data,a,route:complete,primary:baseline(a,complete,risk?.result)} : undefined} swap={()=>{
        setPinned(data);
        change(pin.data);
      }}/>}
      <div className="desk-layout">
        <aside aria-label="Mandate and stress controls" className="control-bay" data-expanded={showInputs}>
          <button className="mobile-parameters" aria-expanded={showInputs} onClick={()=>setShowInputs(!showInputs)}>
            <SlidersHorizontal size={17}/> {showInputs?"Hide parameters":"Edit parameters"}
            <span>{data.ticket.quantity.length > MAX_DESK_NUMBER ? "Check sale size" : (data.ticket.quantity || "—") + " SUI"}</span>
          </button>
          <Parameters data={data} set={change} analysis={a} choose={choose}/>
        </aside>
        <div className="risk-output" id="desk-start" tabIndex={-1}>
          {needsSize ? <div className="desk-input-error" role="status">
            <Info size={24}/>
            <h2>{marketLoading?"Loading live SUI/USDC market data…":hasBook?"Live DeepBook book ready":"Enter your sale parameters"}</h2>
            <p>{hasBook&&data.source.kind==="snapshot"
              ? `Midpoint ${data.source.snapshot.referencePrice} USDC/SUI across ${data.source.snapshot.bids.length} live bid levels. Enter your SUI sale size to calculate fill depth, slippage, and execution risk.`
              : "Load the live DeepBook SUI/USDC book, enter bids manually, or open a saved case JSON file."}</p>
            <button className="desk-link" onClick={()=>{setShowInputs(true);document.querySelector(".desk-main")?.scrollTo({top:0});}}>Enter sale size</button>
          </div> : !a?<div className="desk-input-error" role="alert">
            <Info size={24}/><h2>Check the inputs</h2><p>{error}</p>
            <button className="desk-link" onClick={()=>{setShowInputs(true);document.querySelector(".desk-main")?.scrollTo({top:0});}}>Review parameters</button>
          </div>:<>
            <Decision a={a} route={route} issue={allocationError} choose={choose} pool={risk?.result?.pool?.full}/>
            {risk&&<StudyLink review={risk}/>}
            {hasBook && <div className="desk-content">
              <DepthInstrument a={a} route={route} openLoss={openLoss}
                test={depthTest?.data===data ? depthTest.row : undefined} clearTest={clearTest}
                slippageBps={risk?.result?.settings.slippageBps}/>
              <Scenarios a={a} route={route} choose={choose}/>
            </div>}
            {risk&&<SaleRiskStudy key={hasBook?"book":"empty"} data={data} review={risk} change={change} inspect={showDepth} closePreview={()=>clearTest(false)}/>}
            {(hasBook||a.maxOutside>0n)&&<AllocationCurve a={a} route={route} choose={choose} tryQuote={(price,outside)=>change({
              ...data,ticket:{...data.ticket,outsidePrice:saleUnits(price,12)},allocation:saleUnits(outside,9),
            })}/>}
            {hasBook && <><BidLossPanel a={a} route={route} data={data} inspect={inspect} choose={choose}
              price={inspected?.source===data.source?inspected.price:undefined}/>
            <DepthAudit a={a} route={route}/></>}
          </>}
        </div>
      </div>
      <footer className="desk-footer">
        <p><Crosshair size={16}/> Scenario only. No wallet connection, price lock or order. Cases stay in this tab until reload unless you export.</p>
        <a href="#ops/gate">Return to transfers <ArrowRight size={15}/></a>
      </footer>
    </main>
    {a && complete && <CaseReport data={data} a={a} route={complete}/>}
  </div>;
}
