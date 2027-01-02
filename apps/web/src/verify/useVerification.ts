import { useCallback, useEffect, useRef, useState } from "react";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { Transaction } from "@mysten/sui/transactions";
import { compareBcsBytes } from "@mysten/sui/bcs";
import { isValidTransactionSignature } from "@mysten/sui/verify";
import type { CaseCommand, ReviewCase, Snapshot } from "../../../../packages/policy/src/lifecycle.ts";
import { terminal } from "../../../../packages/policy/src/lifecycle.ts";
import { eligible, validRules } from "../../../../packages/policy/src/rulebook.ts";
import { inspectPtb } from "../../../../packages/policy/src/ptb.ts";
import { networkAccount } from "../lib/addresses";
import { ledgerCurrent, useCitadel } from "../lib/store";
import { verifiedScene } from "../lib/verifiedScene";
import { unresolvedRequest } from "../lib/ledger";
import { singleSuiTransfer } from "../lib/review";
import { ACTIVE_NETWORK, NETWORK_LABEL, NETWORK_SHORT, dAppKit } from "../lib/sui";
import { withWallet } from "../lib/walletAction";
import { clearSeed, lastSelection, proposedReview, rememberSelection } from "../lib/reviewLink";

type Reply=Snapshot & { encoded?:string };
class ReviewError extends Error {}
function account(c:ReviewCase) {
  const state=useCitadel.getState();
  const a=dAppKit.stores.$connection.get().account;
  if(document.hidden || !state.verify || !a || state.policy.paused || !ledgerCurrent() ||
    dAppKit.stores.$currentNetwork.get()!==ACTIVE_NETWORK || networkAccount(a,ACTIVE_NETWORK)!==c.intent.sender ||
    state.walletAddress!==c.intent.sender || state.evidence.some(r=>{
      if(!unresolvedRequest(r))return false;
      const previous=singleSuiTransfer(r.proposal);
      return previous && previous.to===c.intent.recipient && previous.amount===c.intent.amount;
    }))throw new ReviewError("Check the current wallet, local pause and unresolved requests. The sender must match on "+NETWORK_LABEL+".");
  return a;
}
function project(view?:Snapshot){
  const c=view?.selected;
  useCitadel.setState({worldReview:c && view?verifiedScene(c,view):null});
  rememberSelection(c?.id);
}
export function useVerification(){
  const [view,setView]=useState<Reply>();
  const [busy,setBusy]=useState("Opening the review journal");
  const [problem,setProblem]=useState("");
  const [locked,setLocked]=useState(false);
  const [stale,setStale]=useState(false);
  const [clock,setClock]=useState(Date.now);
  const offset=useRef(0);
  const token=useRef("");
  const signed=useRef<{digest:string;signature:string;id:string}|null>(null);
  const request=useRef<AbortController|null>(null);
  const passive=useRef(false);
  const generation=useRef(0);
  const alive=useRef(false);
  const seen=useRef<Reply|undefined>(undefined);
  const set=(reply:Reply)=>{
    if(!validRules(reply.policy)||!reply.health || !reply.actor?.id || reply.authorizesExecution!==false ||
      !Number.isSafeInteger(reply.now) || !Array.isArray(reply.cases) || !reply.budget ||
      (token.current?reply.mode!=="team":reply.mode!=="local"))throw new ReviewError("The review service returned incomplete evidence.");
    const {encoded:_,...data}=reply;
    const row=data.selected;
    if(!row || signed.current?.digest!==row.inspection?.digest || signed.current?.id!==row.id || row.phase!=="SIGNED" ||
      row.policyVersion!==data.policy.version || row.expiresAt<=data.now || data.policy.paused)signed.current=null;
    offset.current=data.now-Date.now();
    setClock(data.now);setStale(false);setProblem("");setLocked(false);
    seen.current=data;
    setView(data);
    project(data);
    const seed=proposedReview();
    if(row || seed?.maker && (data.mode!=="team" || data.actor.id!==seed.maker || data.actor.role!=="maker"))clearSeed();
  };
  const call=async(cmd?:CaseCommand):Promise<Reply>=>{
    const active=request.current;
    if(!active || active.signal.aborted || !alive.current)throw new ReviewError("Review interrupted.");
    const response=await fetch("/api/verify",{
      method:cmd?"POST":"GET",cache:"no-store",redirect:"error",credentials:"omit",
      headers:{...(cmd?{"content-type":"application/json"}:{}),...(token.current?{authorization:"Bearer "+token.current}:{})},
      body:cmd?JSON.stringify(cmd):undefined,signal:AbortSignal.any([active.signal,AbortSignal.timeout(35_000)]),
    });
    if(response.status===404 && !cmd)throw new ReviewError("The connected API does not support verified transfers. Start the matching server.");
    const data=await response.json();
    if(active!==request.current || !alive.current)throw new ReviewError("Review interrupted.");
    if(response.status===401 || data.signInRequired===true){
      setLocked(true);setView(undefined);seen.current=undefined;token.current="";signed.current=null;
      project();
      throw new ReviewError(response.status===401?"Sign in with a valid operator token.":"");
    }
    if(!response.ok)throw new ReviewError(typeof data.error==="string"?data.error:"The service could not verify the request.");
    if(cmd && "id" in cmd && data.selected?.id!==cmd.id)throw new ReviewError("The returned record differs from the selected request.");
    return data;
  };
  async function guard(task:()=>Promise<void>,label:string,quiet=false){
    if(!alive.current || request.current && (quiet||!passive.current))return false;
    request.current?.abort();
    const controller=new AbortController();
    passive.current=quiet;
    request.current=controller;
    if(!quiet){setBusy(label);setProblem("");}
    try{
      await task();return true;
    }catch(e){
      if(alive.current && !controller.signal.aborted){
        const msg=e instanceof ReviewError?e.message:"No verified response. Refresh the journal before trying again. A missing reply does not establish failure.";
        if(msg)setProblem(msg);
        if(!quiet || !stale)setStale(true);
        const last=useCitadel.getState().worldReview;
        if(last)useCitadel.setState({worldReview:{...last,stale:true}});
      }
      return false;
    }finally{
      if(request.current===controller){
        request.current=null;
        if(alive.current)setBusy("");
      }
    }
  }
  const refresh=useCallback((quiet=false)=>guard(async()=>{
    const id=token.current && !seen.current?undefined:lastSelection();
    const data=await call(id?{action:"select",id}:undefined);
    // A rolling window can open without an appended journal event.
    set(data);
  },"Refreshing evidence",quiet),[stale]);
  const refreshRef=useRef(refresh);
  refreshRef.current=refresh;
  function resetTeam(){
    generation.current++;
    request.current?.abort();request.current=null;setBusy("");
    token.current="";signed.current=null;seen.current=undefined;
    clearSeed();project();setView(undefined);setLocked(true);setProblem("");
  }
  useEffect(()=>{
    alive.current=true;
    let live=true;
    queueMicrotask(()=>{if(live)void refreshRef.current();});
    const update=()=>{if(!document.hidden && seen.current)void refreshRef.current(true);};
    const refreshTimer=window.setInterval(update,15000);
    const clockTimer=window.setInterval(()=>{
      const now=Date.now()+offset.current;
      if(signed.current && (seen.current?.selected?.expiresAt??0)<=now)signed.current=null;
      if(!document.hidden)setClock(now);
    },1000);
    const hide=()=>{
      if(token.current || seen.current?.mode==="team"){resetTeam();return;}
      generation.current++;
      request.current?.abort();request.current=null;signed.current=null;setBusy("");setStale(true);clearSeed();
    };
    const show=(e:PageTransitionEvent)=>{if(e.persisted&&seen.current?.mode==="local")void refreshRef.current();};
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",show);
    document.addEventListener("visibilitychange",update);
    return ()=>{
      live=false;alive.current=false;generation.current++;request.current?.abort();request.current=null;
      token.current="";signed.current=null;
      if(seen.current?.mode==="team"){project();clearSeed();}
      if(!useCitadel.getState().verify)clearSeed();
      window.removeEventListener("pagehide",hide);window.removeEventListener("pageshow",show);
      clearInterval(refreshTimer);clearInterval(clockTimer);document.removeEventListener("visibilitychange",update);
    };
  },[]);
  const execute=(cmd:CaseCommand,label:string)=>guard(async()=>{
    if(stale && cmd.action!=="select")throw new ReviewError("Refresh the review before continuing.");
    const data=await call(cmd);
    set(data);
  },label);
  async function wallet(c:ReviewCase){
    const epoch=generation.current;
    const active=()=>{
      if(!alive.current||epoch!==generation.current||!request.current||request.current.signal.aborted)
        throw new ReviewError("The wallet session ended. Refresh the payment to check its hold.");
    };
    return guard(async()=>withWallet(async()=>{
      active();
      if(stale || c.expiresAt<=Date.now()+offset.current)throw new ReviewError("Refresh this review before opening a wallet.");
      account(c);
      const digest=c.inspection?.digest;
      if(!digest || seen.current?.selected!==c || c.approval?.digest!==digest || c.phase!=="APPROVED" || c.handoffAt)throw new ReviewError("This payment is not ready for a wallet.");
      const response=await call({action:"wallet",id:c.id,version:c.version,digest});
      const item=response.selected;
      set(response);
      if(!response.encoded || item?.hold!=="pending" || !item.observation || !item.handoffAt || !item.ruling ||
        !eligible(item.ruling) || response.policy.version!==c.policyVersion || item.approval?.digest!==digest ||
        item.simulation?.digest!==digest || !item.simulation.ok || item.phase!=="APPROVED" ||
        !item.council?.complete || item.id!==c.id || item.expiresAt<=response.now)throw new ReviewError("Revalidation did not release this payment for the wallet.");
      const bytes=fromBase64(response.encoded);
      const check=inspectPtb(bytes,{...c.intent,epoch:item.observation.epoch});
      if(!check.ok || check.digest!==digest || toBase64(bytes)!==response.encoded || c.inspection?.gasBudget!==check.gasBudget)
        throw new ReviewError("The independently decoded wallet bytes differ from the approved transaction.");
      const transaction=Transaction.from(bytes);
      if(compareBcsBytes(await transaction.build(),bytes)!==0 || Date.now()+offset.current>=item.expiresAt)
        throw new ReviewError("The wallet transaction changed or expired.");
      active();
      const signer=account(c);
      setBusy("Waiting for independent wallet review");
      let result;
      try{
        result=await dAppKit.signTransaction({transaction,account:signer,network:ACTIVE_NETWORK});
      }catch(e){
        active();
        if(e && typeof e==="object" && "code" in e && e.code===4001) {
          set(await call({action:"reject",id:c.id,version:item.version,digest}));
          return;
        }
        throw new ReviewError("No wallet response could be verified. No submission was requested. Keep the hold and check the digest.");
      }
      active();account(c);
      if(result.bytes!==response.encoded || !(await isValidTransactionSignature(bytes,result.signature,{offline:true,address:c.intent.sender})))
        throw new ReviewError("The wallet returned different bytes or an unsupported signature. No submission was requested.");
      active();account(c);
      const checked=await call({action:"signed",id:c.id,version:item.version,digest,signature:result.signature,confirm:true});
      if(checked.selected?.phase!=="SIGNED" || checked.selected.inspection?.digest!==digest)
        throw new ReviewError("The signature check did not complete. No submission was requested.");
      signed.current={id:c.id,digest,signature:result.signature};
      set(checked);
    }),"Rechecking "+NETWORK_SHORT+", policy and reservations");
  }
  async function submit(c:ReviewCase){
    return guard(async()=>withWallet(async()=>{
      const proof=signed.current;
      if(stale || !proof || proof.id!==c.id || proof.digest!==c.inspection?.digest || c.phase!=="SIGNED" || Date.now()+offset.current>=c.expiresAt ||
          seen.current?.selected!==c)throw new ReviewError("The in-memory signature is unavailable or expired. Check the digest without resubmitting.");
      account(c);signed.current=null;
      set(await call({action:"submit",id:c.id,version:c.version,digest:proof.digest,signature:proof.signature,confirm:true}));
    }),"Submitting once and checking the "+NETWORK_SHORT+" checkpoint");
  }
  const selected=view?.selected;
  const expired=!!selected && !terminal(selected.phase) && clock>=selected.expiresAt;
  return {view,busy,problem,clock,locked,stale,expired,execute,refresh,wallet,submit,
    signatureReady:!!signed.current && signed.current.id===selected?.id,
    newReview:()=>{if(view && !request.current){clearSeed();setProblem("");set({...view,selected:undefined,selectedPolicy:undefined,advisory:undefined,disclosure:undefined});}},
    login:(value:string)=>{
      if(!window.isSecureContext || !/^[0-9a-f]{64}$/.test(value)){setProblem("Use the operator token over a secure connection.");return;}
      if(request.current)return;
      token.current=value;setLocked(false);setStale(false);void refresh();
    },
    logout:resetTeam};
}
export type VerificationService=ReturnType<typeof useVerification>;
