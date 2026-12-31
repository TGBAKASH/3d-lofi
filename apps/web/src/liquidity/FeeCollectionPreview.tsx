import { useEffect, useRef, useState } from "react";
import { FlaskConical } from "lucide-react";
import type { FeePreview } from "@citadel/liquidity/feePreview";
import { stale, type Position } from "@citadel/liquidity/model";
import { units } from "@citadel/liquidity/money";
import { checkedFeePreview as verifyResponse } from "./feeWorkflow";
import { FeeSettlement } from "./FeeSettlement";
import { request, useAccount } from "./api";
import { Assets, Facts, Note, Panel, SourceLine, useNow, when } from "./ui";

type Result=ReturnType<typeof verifyResponse>;
function PreviewPanel({p}:{p:Position}) {
  const [result,setResult]=useState<Result>();
  const [error,setError]=useState<string>();
  const [pending,setPending]=useState(false);
  const [expired,setExpired]=useState(false);
  const active=useRef<AbortController|null>(null);
  const now=useNow();
  useEffect(()=>()=>{active.current?.abort();},[]);
  useEffect(()=>{
    if(!result)return;
    const timer=setTimeout(()=>setExpired(true),Math.max(0,result.expiresAt-Date.now()));
    return ()=>clearTimeout(timer);
  },[result]);
  async function preview() {
    if(active.current || p.pool.paused)return;
    const controller=new AbortController();
    active.current=controller;
    setPending(true);setError(undefined);setResult(undefined);setExpired(false);
    try {
      const data=await request<FeePreview>("fee-preview",controller.signal,{
        network:"testnet",protocol:"cetus",owner:p.owner,position:p.id,pool:p.pool.id,
      });
      if(!controller.signal.aborted)setResult(verifyResponse(data,p,Date.now()));
    }catch(e){
      if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Fee preview unavailable.");
    }finally{
      if(active.current===controller)active.current=null;
      if(!controller.signal.aborted)setPending(false);
    }
  }
  const old=result&&(expired||stale(result.source,now));
  return <Panel title="Fee collection preview" action={<button type="button" className="gl-button"
    onClick={()=>void preview()} disabled={pending||p.pool.paused}><FlaskConical size={16}/>{pending?"Running preview…":"Preview Testnet fees"}</button>}>
    <p>Estimate trading fees and gas for this Testnet position. The preview uses your public address and runs without a signature or gas charge.</p>
    {p.pool.paused&&<Note tone="warn">This pool is paused. Fee previews are unavailable.</Note>}
    {pending&&<small role="status">Checking the position and simulating fee collection…</small>}
    {error&&<Note tone="bad">{error}</Note>}
    {old&&<Note tone="warn">This fee preview expired. Run a new preview for current estimates.</Note>}
    {result&&!old&&!p.pool.paused&&<>
      <h3>Estimated trading fees</h3>
      {result.fees.every(h=>h.raw==="0")&&<small>No trading fees were available in this preview.</small>}
      <Assets items={result.fees}/>
      <Facts items={[
        ["Estimated gas",units(result.gasMist,9)+" Testnet SUI"],
        ["Simulation gas budget",units(result.maximumGasMist,9)+" Testnet SUI"],
        ["Preview expires",when(result.expiresAt,true)],
      ]}/>
      <SourceLine source={result.source}/>
      <details><summary>What the simulation checks</summary>
        <p>Two coin::zero calls create empty coins for this pair. Cetus pool_script_v2::collect_fee pays accrued trading fees to the position owner. The call updates the position and pool without withdrawing liquidity or collecting rewards.</p>
        <p>Only Testnet SUI pays gas. There is no swap or minimum payout. A later execution could pay different fees, fail or charge gas. This estimate cannot establish settlement.</p>
      </details>
    </>}
  </Panel>;
}

export function FeeCollectionPreview({p}:{p:Position}) {
  const {connected,owner,watching,network}=useAccount();
  if(network!=="testnet" || p.network!=="testnet" || p.protocol!=="cetus" || p.kind!=="direct" ||
    watching || !connected || connected!==p.owner || owner!==connected)return null;
  return <><PreviewPanel key={[network,connected,p.id,p.pool.id,p.pool.paused].join(":")} p={p}/>
    <FeeSettlement key={[connected,p.id,p.pool.id].join(":")} p={p}/></>;
}
