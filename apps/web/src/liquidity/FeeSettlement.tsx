import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { compareBcsBytes } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { isValidTransactionSignature } from "@mysten/sui/verify";
import { reviewedBytes, TESTNET_CETUS_FEES, type FeePlan, type FeeReceipt, type FeeReview } from "@citadel/liquidity/feeCall";
import { genesis, stale, type Batch, type Position, type Source } from "@citadel/liquidity/model";
import { holding, units } from "@citadel/liquidity/money";
import { testnetAccount } from "../lib/addresses";
import { ledgerCurrent, useCitadel } from "../lib/store";
import { dAppKit } from "../lib/sui";
import { withWallet } from "../lib/walletAction";
import { key, request } from "./api";
import { checkFeeReceipt, checkFeeReview, feeJournal, feeWorkflow, pendingKey, settlementDataSynced } from "./feeWorkflow";
import { useGuardian } from "./monitor";
import { Assets, CopyId, Explore, Facts, Note, Panel, useNow, when } from "./ui";

// The browser build and the read service must both opt in. Receipt recovery
// remains usable when wallet review has been switched off.
const enabled=import.meta.env.VITE_GLACIER_TESTNET_FEE_REVIEW==="enabled";
const pendingError="A submission may have reached Testnet. Check the saved digest before doing anything else.";

function wallet(owner:string) {
  const account=dAppKit.stores.$connection.get().account;
  if(!enabled||document.hidden||!window.isSecureContext||!navigator.locks||!account||
    dAppKit.stores.$currentNetwork.get()!=="testnet"||testnetAccount(account)!==owner||
    useCitadel.getState().policy.paused||!ledgerCurrent())
    throw Error("Verify your Testnet account, local pause and browser storage before reviewing fees.");
  return account;
}

export function FeeSettlement({p}:{p:Position}) {
  const cache=useQueryClient(),now=useNow();
  const {alerts}=useGuardian();
  const paused=useCitadel(s=>s.policy.paused);
  const flagged=alerts.some(a=>!a.ended&&a.subject==="position:"+p.id&&a.check.severity==="critical");
  const context=useRef({p,flagged});
  const alive=useRef(false);
  const lock=useRef(false);
  const machine=useRef<ReturnType<typeof feeWorkflow>|undefined>(undefined);
  const [review,setReview]=useState<FeeReview>();
  const [signed,setSigned]=useState(false);
  const [pending,setPending]=useState<FeePlan>();
  const [receipt,setReceipt]=useState<FeeReceipt>();
  const [problem,warn]=useState("");
  const [busy,status]=useState("");
  const [recovered,ready]=useState(false);
  const storageKey=pendingKey(p.owner,p.id);
  const journal=()=>feeJournal(localStorage,p);
  function drop(){
    machine.current?.stop();machine.current=undefined;
    setReview(undefined);setSigned(false);
  }
  useLayoutEffect(()=>{context.current={p,flagged};},[p,flagged]);
  useLayoutEffect(()=>{
    alive.current=true;
    const recover=()=>{
      drop();
      try {setPending(journal().read());ready(true);}
      catch {ready(false);warn("The saved Testnet fee reference is unreadable. Wallet review is paused.");}
    };
    const onStorage=(e:StorageEvent)=>{if(e.key===null||e.key===storageKey)recover();};
    recover();
    window.addEventListener("storage",onStorage);
    return ()=>{alive.current=false;machine.current?.stop();window.removeEventListener("storage",onStorage);};
  },[storageKey]);
  useEffect(()=>{
    if(!review)return;
    const timeout=setTimeout(()=>{
      if(machine.current?.stage==="pending")return;
      drop();warn("The review expired. Start over before requesting a wallet signature.");
    },Math.max(0,review.preview.expiresAt-Date.now()));
    return ()=>clearTimeout(timeout);
  },[review]);
  async function run(label:string,fn:()=>Promise<void>) {
    if(lock.current)return;
    lock.current=true;status(label);warn("");
    try {await fn();}
    catch(e){
      if(alive.current){
        drop();
        warn(e instanceof Error?e.message:"The review could not be verified.");
      }
    } finally {lock.current=false;if(alive.current)status("");}
  }
  function current() {
    if(!alive.current||context.current.flagged||journal().read())
      throw Error("Check the current position, critical alerts and any pending fee request.");
    wallet(p.owner);
    return context.current.p;
  }
  async function prepare() {
    current();
    const data=await request<FeeReview>("fee-prepare",undefined,{network:"testnet",protocol:"cetus",owner:p.owner,position:p.id,pool:p.pool.id});
    const checked=await checkFeeReview(data,current(),Date.now());
    current();
    return checked;
  }
  async function verify(plan:FeePlan) {
    await reviewedBytes(plan);
    const record=await request<FeeReceipt|{outcome:"unconfirmed"}>("fee-receipt",undefined,{plan});
    if(record.outcome==="unconfirmed")throw Error("Settlement not yet confirmed. Keep the digest and check again without resubmitting.");
    const r=checkFeeReceipt(record,plan,Date.now());
    if(!alive.current)return;
    setReceipt(r);
    // A receipt remains valid even when the subsequent portfolio refresh fails.
    const positionKey=[key,"positions","testnet",plan.owner,"cetus"];
    const directKey=[key,"position","testnet",plan.owner,plan.position.objectId];
    const activityKey=[key,"transactions","testnet",plan.owner,plan.position.objectId];
    try{
      await Promise.all([positionKey,directKey,activityKey].map(queryKey=>
        cache.refetchQueries({queryKey,exact:true,type:"active"},{throwOnError:true})));
      const activeBatches=cache.getQueriesData<Batch<Position>>({queryKey:positionKey,exact:true,type:"active"}).map(([,data])=>data);
      const activeDirect=cache.getQueriesData<Position>({queryKey:directKey,exact:true,type:"active"}).map(([,data])=>data);
      const activeActivities=cache.getQueriesData<{source?:Source}>({queryKey:activityKey,exact:true,type:"active"}).map(([,data])=>data);
      if(!settlementDataSynced(plan,r,activeBatches,activeDirect,activeActivities))
        throw Error("Awaiting post-settlement data");
    }catch {
      if(alive.current)warn("Receipt verified. The latest position, pool or activity could not be refreshed. Check again.");
      return;
    }
    if(alive.current){
      journal().clear(plan,r,Date.now());
      setPending(undefined);
    }
  }
  async function start() {
    drop();setReceipt(undefined);
    const next=await prepare();
    if(!alive.current)return;
    machine.current=feeWorkflow(next,{
      now:Date.now,current,recheck:prepare,
      sign:async bytes=>{
        const tx=Transaction.from(bytes);
        if(compareBcsBytes(await tx.build(),bytes)!==0||Date.now()>=next.preview.expiresAt)
          throw Error("The rebuilt call changed or expired before wallet review.");
        current();
        try {return await dAppKit.signTransaction({transaction:tx,account:wallet(p.owner),network:"testnet"});}
        catch(e){
          if(e&&typeof e==="object"&&"code" in e&&e.code===4001)throw e;
          throw Error("The wallet response could not be confirmed. No submission was requested.");
        }
      },
      valid:async(bytes,signature,owner)=>{
        try{return await isValidTransactionSignature(bytes,signature,{offline:true,address:owner});}catch{return false;}
      },
      reserve:plan=>{journal().reserve(plan);setPending(plan);},
      broadcast:async(bytes,signature)=>{
        const result=await dAppKit.getClient("testnet").executeTransaction({transaction:bytes,signatures:[signature],signal:AbortSignal.timeout(15000)});
        return (result.Transaction??result.FailedTransaction).digest;
      },
    });
    setReview(next);
  }
  async function authorize() {
    const flow=machine.current;
    if(!flow)return;
    await withWallet(()=>flow.approve());
    if(alive.current&&machine.current===flow)setSigned(true);
  }
  async function submit() {
    const flow=machine.current;
    if(!flow||!review)return;
    try {
      await withWallet(async()=>{
        const client=dAppKit.getClient("testnet");
        const info=await client.ledgerService.getServiceInfo({},{abort:AbortSignal.timeout(5000)}).response;
        if(info.chainId!==genesis.testnet||info.chain!=="testnet"||String(info.epoch)!==review.plan.epoch||
          !info.checkpointHeight||info.checkpointHeight<BigInt(review.plan.checkpoint))
          throw Error("The Testnet service or epoch changed. Nothing was sent.");
        await flow.send();
      });
    }catch(e){
      if(flow.stage==="pending")throw Error(pendingError);
      throw e;
    }
    if(!alive.current)return;
    drop();status("Checking the transaction and checkpoint…");
    await verify(review.plan);
  }

  if(!enabled&&!pending&&!receipt&&!problem)return null;
  const expired=review&&stale(review.preview.source,now);
  const blocked=!!busy||!recovered||flagged||paused||p.pool.paused||!!expired;
  return <Panel title="Testnet fee collection" action={<small>Owner approval required</small>}>
    {busy&&<span role="status">{busy}</span>}
    {problem&&<Note tone="warn">{problem}</Note>}
    {receipt&&<>
      <Note tone={receipt.outcome==="failed"?"warn":"good"}>{receipt.outcome==="failed"?"Testnet transaction failed. Gas was charged.":"Fee collection confirmed on Testnet."}</Note>
      {receipt.outcome==="collected"&&<Assets items={[holding(p.pool.a,receipt.raw[0]),holding(p.pool.b,receipt.raw[1])]}/>}
      <Facts items={[["Actual gas",units(receipt.gasMist,9)+" Testnet SUI"],["Checkpoint",receipt.checkpoint],
        ["Confirmed",when(receipt.at,true)],["Transaction",<Explore kind="tx" network="testnet" id={receipt.digest}/>]]}/>
    </>}
    {pending?<><p>Testnet receipt lookup · Your browser saved the public object references and transaction digest. Checking never resubmits the transaction.</p>
      <CopyId text={pending.digest}/>
      <button className="gl-button" disabled={!!busy} onClick={()=>void run("Checking the Testnet receipt…",()=>verify(pending))}>Check Testnet receipt</button>
    </>:enabled&&<>
      {(flagged||paused||p.pool.paused)&&<Note tone="warn">Wallet review is paused. Check the position and Guardian alerts.</Note>}
      {review?<>
        <p>Collect accumulated fees to the connected owner. Two coin::zero calls and pool_script_v2::collect_fee update the position and pool. No liquidity is withdrawn or swapped. Only Testnet SUI gas is spent.</p>
        <Assets items={review.preview.fees}/>
        <Facts items={[["Owner",<Explore kind="account" id={p.owner} network="testnet"/>],["Position",<Explore id={p.id} network="testnet"/>],
          ["Pool",<Explore id={p.pool.id} network="testnet"/>],["Cetus package",<Explore id={TESTNET_CETUS_FEES.integratePublished} network="testnet"/>],
          ["Estimated gas",units(review.preview.gasMist,9)+" SUI"],["Gas limit","0.01 Testnet SUI"],["Expires",when(review.preview.expiresAt,true)]]}/>
        <CopyId text={review.plan.digest}/>
        <small>Simulation estimates can change. There is no guaranteed payout. Even a failed transaction can charge gas.</small>
        <div className="gl-flex">{signed?
          <button className="gl-button" disabled={blocked} onClick={()=>void run("Rechecking and submitting once…",submit)}>Submit signed Testnet transaction</button>:
          <button className="gl-button" disabled={blocked} onClick={()=>void run("Checking fees for wallet review…",authorize)}>Review in Testnet wallet</button>}
          <button className="gl-link" disabled={!!busy} onClick={drop}>Discard review</button></div>
      </>:<>
        <p>Prepare a fresh simulation before reviewing in your wallet. Submission requires a separate confirmation. If submitted, public references stay on this device until receipt and portfolio checks pass.</p>
        <button className="gl-button" disabled={blocked} onClick={()=>void run("Preparing fee review…",start)}>Prepare Testnet wallet review</button>
      </>}
    </>}
  </Panel>;
}
