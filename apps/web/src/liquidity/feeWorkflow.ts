import { toBase64 } from "@mysten/sui/utils";
import { FEE_GAS_CAP, reviewedBytes, TESTNET_CETUS_FEES as pins, validatePlan, validDigest,
  type FeePlan, type FeeReceipt, type FeeReview } from "@citadel/liquidity/feeCall";
import type { FeePreview } from "@citadel/liquidity/feePreview";
import { stale, type Batch, type Position } from "@citadel/liquidity/model";
import { uint, units } from "@citadel/liquidity/money";

export function checkedFeePreview(preview:FeePreview,p:Position,now:number) {
  const tokens=[p.pool.a,p.pool.b];
  const s=preview.source;
  if(p.network!=="testnet"||p.pool.network!=="testnet"||p.kind!=="direct"||p.protocol!=="cetus"||p.pool.protocol!=="cetus"||
    preview.operation!=="cetus-collect-fees"||preview.network!=="testnet"||preview.owner!==p.owner||
    preview.position!==p.id||preview.pool!==p.pool.id||s?.quality!=="estimated"||
    preview.expiresAt!==s.expiresAt||!Number.isSafeInteger(s.fetchedAt)||s.fetchedAt<=0||
    !s.checkpoint||!Number.isSafeInteger(s.checkpoint)||s.checkpoint<=0||!s.observedAt||!Number.isSafeInteger(s.observedAt)||
    preview.expiresAt>s.observedAt+45_000||preview.expiresAt>s.fetchedAt+30_000||stale(s,now)||
    preview.maximumGasMist!==FEE_GAS_CAP||BigInt(uint(preview.gasMist))>BigInt(FEE_GAS_CAP)||
    !Array.isArray(preview.fees)||preview.fees.length!==2||preview.fees.some((h,i)=>
      h.token.type!==tokens[i]!.type||h.token.decimals!==tokens[i]!.decimals||typeof h.raw!=="string"||
      units(uint(h.raw),h.token.decimals)!==h.units))
    throw Error("The preview could not be verified for this position. Refresh and try again.");
  const clean=(i:0|1)=>({token:tokens[i]!,units:preview.fees[i].units,raw:preview.fees[i].raw});
  return {...preview,fees:[clean(0),clean(1)]} satisfies FeePreview;
}

export function checkFeePosition(plan:FeePlan,p:Position) {
  validatePlan(plan);
  if(plan.position.objectId!==p.id||plan.owner!==p.owner||plan.pool!==p.pool.id||
    plan.types[0]!==p.pool.a.type||plan.types[1]!==p.pool.b.type||p.kind!=="direct"||p.protocol!=="cetus"||
    p.pool.protocol!=="cetus"||p.network!=="testnet"||p.pool.network!=="testnet")
    throw Error("This fee request belongs to a different position or account.");
}
export async function checkFeeReview(review:FeeReview,p:Position,now:number) {
  const a=p.pool.deployment;
  if(!a||a.published!==pins.corePublished||a.expected!==pins.corePublished||a.origin!==pins.core||a.version!==pins.version||
    p.pool.paused||stale(p.source,now)||stale(p.pool.source,now))throw Error("Refresh the Testnet position and verify the Cetus package.");
  const {plan}=review;
  const preview=checkedFeePreview(review.preview,p,now);
  checkFeePosition(plan,p);
  if(preview.fees.every(f=>f.raw==="0"))throw Error("No fees to collect. No wallet request was made.");
  if(plan.observedAt!==preview.source.observedAt||plan.checkpoint!==preview.source.checkpoint||
    plan.checkpoint<Math.max(p.source.checkpoint??0,p.pool.source.checkpoint??0))
    throw Error("The fee review is older than the selected position or uses a different checkpoint.");
  await reviewedBytes(plan);
  return {plan,preview};
}
export function checkFeeReceipt(r:FeeReceipt,p:FeePlan,now:number) {
  if(r.network!=="testnet"||r.operation!==p.operation||r.owner!==p.owner||r.pool!==p.pool||r.position!==p.position.objectId||
    r.digest!==p.digest||!validDigest(r.checkpointDigest)||!validDigest(r.effectsDigest)||
    !Number.isSafeInteger(r.checkpoint)||r.checkpoint<p.checkpoint||!Number.isSafeInteger(r.at)||
    r.at<p.observedAt-15_000||r.at>now+15_000||typeof r.gasMist!=="string"||BigInt(uint(r.gasMist))>BigInt(FEE_GAS_CAP)||
    (r.outcome==="collected"?!Array.isArray(r.raw)||r.raw.length!==2||r.raw.some(n=>uint(n)!==n):
      r.outcome!=="failed"||"raw" in r||r.gasMist==="0"))throw Error("The Testnet receipt does not match this review.");
  return r;
}

export function settlementDataSynced(
  plan:FeePlan,
  receipt:FeeReceipt,
  activeBatches:readonly (Batch<Position>|undefined)[],
  activeDirect:readonly (Position|undefined)[],
  activeActivities:readonly ({source?:{checkpoint?:number}}|undefined)[],
):boolean {
  const candidates=[
    ...activeBatches.map(b=>b?.items.find(x=>x.id===plan.position.objectId)),
    ...activeDirect,
  ];
  const updated=candidates.find(Boolean);
  if(!updated||updated.owner!==plan.owner||updated.pool.id!==plan.pool||
    (updated.source.checkpoint??0)<receipt.checkpoint||(updated.pool.source.checkpoint??0)<receipt.checkpoint)
    return false;
  if(candidates.some(x=>x&&(x.owner!==plan.owner||x.pool.id!==plan.pool||
    (x.source.checkpoint??0)<receipt.checkpoint||(x.pool.source.checkpoint??0)<receipt.checkpoint)))
    return false;
  return activeActivities.every(a=>(a?.source?.checkpoint??0)>=receipt.checkpoint);
}

type StorageAccess=Pick<Storage,"getItem"|"setItem"|"removeItem">;
export const pendingKey=(owner:string,position:string)=>"glacier.testnet.fee.pending.v1."+owner+"."+position;
// Only exact public references needed to look up a possible submission are
// retained across a reload. A stored plan never authorizes another submission.
export function feeJournal(storage:StorageAccess,p:Position) {
  const key=pendingKey(p.owner,p.id);
  function read():FeePlan|undefined {
    const text=storage.getItem(key);
    if(text===null)return;
    if(text.length>4096)throw Error("Invalid pending fee reference.");
    const plan:FeePlan=JSON.parse(text);
    checkFeePosition(plan,p);
    return plan;
  }
  return {read,
    reserve(plan:FeePlan) {
      checkFeePosition(plan,p);
      if(read())throw Error("A previous fee request is awaiting a receipt check.");
      const text=JSON.stringify(plan);
      storage.setItem(key,text);
      if(storage.getItem(key)!==text)throw Error("Could not save the receipt lookup. Nothing was sent.");
    },
    clear(plan:FeePlan,r:FeeReceipt,now:number) {
      checkFeeReceipt(r,plan,now);
      if(read()?.digest!==plan.digest)throw Error("The pending fee request changed in another tab.");
      storage.removeItem(key);
    }
  };
}

type Proof={bytes:string;signature:string};
export interface FeePort {
  now:()=>number;
  current:()=>Position;
  recheck:()=>Promise<FeeReview>;
  sign:(bytes:Uint8Array)=>Promise<Proof>;
  valid:(bytes:Uint8Array,signature:string,owner:string)=>Promise<boolean>;
  reserve:(plan:FeePlan)=>void;
  broadcast:(bytes:Uint8Array,signature:string)=>Promise<string>;
}
export type FeeStage="review"|"approving"|"signed"|"sending"|"pending"|"stopped";
const changed=()=>Error("The Testnet estimate or position changed. Start a new review. Nothing was sent.");

// One instance per user review. Approval and submission are separate user
// actions. Even a timeout after handing off the bytes consumes the attempt.
export function feeWorkflow(input:FeeReview,port:FeePort) {
  const initial=structuredClone(input);
  let stage:FeeStage="review",proof:Proof|undefined;
  let stopped=false;
  function active(){
    if(stopped||stale(initial.preview.source,port.now()))throw changed();
    const p=port.current();
    checkFeePosition(initial.plan,p);
    if(p.pool.paused||stale(p.source,port.now())||stale(p.pool.source,port.now()))throw changed();
    return p;
  }
  async function fresh(){
    await checkFeeReview(initial,active(),port.now());
    const next=await port.recheck();
    const checked=await checkFeeReview(next,active(),port.now());
    const {plan,preview}=initial;
    if(checked.plan.digest!==plan.digest||checked.plan.table!==plan.table||
      checked.plan.checkpoint<plan.checkpoint||checked.plan.observedAt<plan.observedAt||
      checked.preview.gasMist!==preview.gasMist||checked.preview.fees.some((f,i)=>f.raw!==preview.fees[i]!.raw))
      throw changed();
    const bytes=await reviewedBytes(plan);
    active();
    return bytes;
  }
  return {
    get stage(){return stage;},
    stop(){stopped=true;proof=undefined;if(stage!=="pending")stage="stopped";},
    async approve(){
      if(stage!=="review")throw Error("This review has already been used.");
      stage="approving";
      try {
        const bytes=await fresh(),encoded=toBase64(bytes);
        const signed=await port.sign(bytes.slice());
        active();
        if(signed.bytes!==encoded||!signed.signature||!(await port.valid(bytes,signed.signature,initial.plan.owner)))
          throw Error("The wallet response did not match the reviewed transaction. Nothing was sent.");
        active();proof={...signed};stage="signed";
      }catch(e){
        stage="stopped";proof=undefined;
        if(e&&typeof e==="object"&&"code" in e&&e.code===4001)throw Error("Wallet review declined. Nothing was sent.");
        throw e;
      }
    },
    async send(){
      if(stage!=="signed"||!proof)throw Error("No current wallet approval for this review.");
      const signed=proof;proof=undefined;stage="sending";
      try {
        const bytes=await fresh();
        if(toBase64(bytes)!==signed.bytes||!(await port.valid(bytes,signed.signature,initial.plan.owner)))throw changed();
        active();
        port.reserve(structuredClone(initial.plan));
        stage="pending";
        const returned=await port.broadcast(bytes,signed.signature);
        if(returned!==initial.plan.digest)throw Error("A different digest was returned. Check the original receipt.");
        return returned;
      }catch(e){
        if(stage!=="pending")stage="stopped";
        throw e;
      }
    }
  };
}
