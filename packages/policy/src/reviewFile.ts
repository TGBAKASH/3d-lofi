import { bcs } from "@mysten/sui/bcs";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { inspectPtb } from "./ptbInspect.ts";
import { assertTransition, phases, terminal, type ReviewCase, type Snapshot } from "./lifecycle.ts";
import { fullAddress, mist, CHAIN_GENESIS, understand, validRules, validTime, type Rulebook } from "./rulebook.ts";
import type { PtbEffects, PtbReport } from "./ptbTypes.ts";
import type { AdviceRecord } from "./reviewAdvice.ts";

/** The export is a private observation. It carries no wallet capability.
 * This module depends only on local code and never invokes a service. */
export const MAX_REVIEW_FILE=2*1024*1024;
export interface ReviewFile {
  format:"citadel.review.v1"; exportedAt:number; head:string; authorizesExecution:false;
  policy:Rulebook; review:ReviewCase; advisory?:AdviceRecord;
}
export function reviewText(c:ReviewCase,view:Snapshot) {
  const policy=view.selectedPolicy??view.history.find(h=>h.policy.version===c.policyVersion)?.policy;
  if(!policy||view.selected?.id!==c.id||view.selected.version!==c.version||policy.version!==c.policyVersion)throw Error("Refresh the selected review before exporting.");
  // Explicitly exclude any accidental transport-only fields even if an internal
  // service type is passed instead of the redacted API record.
  const {encoded:_,signature:__,...review}=c as ReviewCase & {encoded?:unknown;signature?:unknown};
  return JSON.stringify({format:"citadel.review.v1",exportedAt:view.now,head:view.digestHead,authorizesExecution:false,
    policy,review,advisory:view.advisory} satisfies ReviewFile,null,2);
}
export async function reviewFingerprint(text:string) {
  const bytes=await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
class Mismatch extends Error {}
function requireMatch(test:unknown,reason:string):asserts test {
  if(!test)throw new Mismatch(reason);
}
const digest=(v:unknown):v is string=>typeof v==="string"&&v.length<=44&&isValidTransactionDigest(v);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const uuid=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
const timeError="The timeline, revision or approval is inconsistent.";
const byteError="The rebuilt payment differs from the recorded transaction. Check the instruction, gas and digest.";
const effectError="The recorded fee, balance changes or object ownership do not match the payment.";
const fileError="Choose an original Citadel review JSON file up to 2 MiB. Keep the original formatting.";

/** Rebuild from independent BCS fields, not the service's transaction builder.
 * Only the inspector's public, re-derived report leaves this function. */
function rebuild(c:ReviewCase) {
  const t=c.inspection,o=c.observation,i=c.intent;
  const expectedGenesis = o && (o.network==="mainnet" || o.network==="testnet") ? CHAIN_GENESIS[o.network] : "";
  requireMatch(t?.ok===true && o && expectedGenesis!=="" && o.chainId===expectedGenesis && mist(o.epoch,true) &&
    mist(o.checkpoint) && validTime(o.observedAt) && validTime(o.checkpointAt) &&
    mist(t.gasPrice) && mist(t.gasBudget) && t.gasPrice===o.referenceGasPrice &&
    Array.isArray(t.gasPayments) && t.gasPayments.length>0 && t.gasPayments.length<=250 &&
    t.gasPayments.every(g=>fullAddress(g.objectId)&&mist(g.version)&&digest(g.digest)),byteError);
  const bytes=bcs.TransactionData.serialize({V1:{
    sender:i.sender,expiration:{Epoch:Number(o.epoch)},
    gasData:{owner:i.sender,payment:t.gasPayments,price:t.gasPrice,budget:t.gasBudget},
    kind:{ProgrammableTransaction:{
      inputs:[{Pure:{bytes:bcs.u64().serialize(i.amount).toBase64()}},{Pure:{bytes:bcs.Address.serialize(i.recipient).toBase64()}}],
      commands:[
        {SplitCoins:{coin:{GasCoin:true},amounts:[{Input:0}]}},
        {TransferObjects:{objects:[{NestedResult:[0,0]}],address:{Input:1}}},
      ],
    }},
  }}).toBytes();
  const actual=inspectPtb(bytes,{...i,epoch:o.epoch});
  requireMatch(actual.ok && same(actual,t),byteError);
  return actual;
}

/** Check the retained arithmetic and coin references only. Raw effects and
 * validator certificates are not present in this portable JSON format. */
function checkReportedEffects(fx:PtbEffects,t:PtbReport,sim?:PtbEffects) {
  const g=fx.gas,success=fx.status==="success";
  requireMatch(fx.verified===true && (success||sim && fx.status==="failed") &&
    fx.digest===t.digest && fx.epoch===t.expiration?.maxEpoch && g &&
    [g.computationCost,g.storageCost,g.storageRebate,g.nonRefundableStorageFee].every(v=>mist(v,true)),effectError);
  const fee=BigInt(g.computationCost)+BigInt(g.storageCost)-BigInt(g.storageRebate);
  requireMatch(String(fee)===fx.fee && fee<=BigInt(t.gasBudget!) && BigInt(g.computationCost)<=BigInt(t.gasBudget!),effectError);
  const balances=[{address:t.sender,amount:String(-(success?BigInt(t.amount!):0n)-fee)}];
  if(success)balances.push({address:t.recipient,amount:t.amount!});
  requireMatch(Array.isArray(fx.balances)&&fx.balances.length===balances.length && balances.every(b=>
    fx.balances.some(v=>v.address===b.address && v.amount===b.amount && v.coinType==="0x2::sui::SUI")),effectError);
  const next=String(t.gasPayments.reduce((v,r)=>BigInt(r.version)>v?BigInt(r.version):v,0n)+1n);
  requireMatch(Array.isArray(fx.objects)&&fx.objects.length===t.gasPayments.length+Number(success) &&
    new Set(fx.objects.map(obj=>obj.objectId)).size===fx.objects.length,effectError);
  for(const obj of fx.objects){
    const index=t.gasPayments.findIndex(g=>g.objectId===obj.objectId);
    const ref=t.gasPayments[index];
    requireMatch(fullAddress(obj.objectId)&&obj.type==="0x2::coin::Coin<0x2::sui::SUI>" &&
      obj.inputVersion===(ref?.version??null) && obj.inputDigest===(ref?.digest??null) &&
      obj.inputOwner===(ref?t.sender:null) && obj.inputOwnerKind===(ref?"AddressOwner":null),effectError);
    if(index>0){
      requireMatch(obj.role==="merged" && obj.operation==="Deleted" && obj.outputVersion===null &&
        obj.outputOwner===null && obj.outputOwnerKind===null && obj.outputDigest===null,effectError);
    }else{
      requireMatch((ref ? obj.role==="gas"&&obj.operation==="None" : success&&obj.role==="payment"&&obj.operation==="Created") &&
        obj.outputOwner===(ref?t.sender:t.recipient) && obj.outputOwnerKind==="AddressOwner" &&
        obj.outputVersion===next && digest(obj.outputDigest),effectError);
    }
  }
  requireMatch(t.gasPayments.every(g=>fx.objects.some(o=>o.objectId===g.objectId)),effectError);
  if(!sim){
    requireMatch(fx.phase==="simulation" && fx.ok===true && !fx.issues.length && fx.timestampMs===null &&
      fx.checkpoint===null && fx.matchesSimulation===null && !fx.membership,effectError);
  }else{
    const m=fx.membership;
    const matches=success && same(fx.gas,sim.gas) && same(fx.balances,sim.balances) && same(fx.objects,sim.objects);
    requireMatch(fx.phase==="finality" && fx.ok===matches && fx.matchesSimulation===matches &&
      mist(fx.checkpoint) && validTime(fx.timestampMs) && m && (m.version===1||m.version===2) &&
      [m.checkpointDigest,m.contentsDigest,m.effectsDigest].every(digest) && Number.isSafeInteger(m.count) &&
      Number.isSafeInteger(m.position) && m.position>=0 && m.position<m.count,
      "The reported checkpoint fields or comparison with the dry run are inconsistent.");
  }
}

function checkHistory(c:ReviewCase,exportedAt:number) {
  const events=c.timeline;
  requireMatch(uuid(c.id)&&uuid(c.key)&&validTime(c.createdAt)&&validTime(c.updatedAt)&&validTime(c.expiresAt)&&
    c.updatedAt<=exportedAt && c.expiresAt>c.createdAt && Array.isArray(events)&&events.length>0 &&
    events.length===c.version && events[0]?.phase==="DRAFT" && events[0].at===c.createdAt &&
    events.at(-1)?.at===c.updatedAt && events.at(-1)?.phase===c.phase && events.at(-1)?.message===c.reason,timeError);
  let bound=false;
  for(const [index,event] of events.entries()){
    const prev=events[index-1];
    if(event.digest!==null)bound=true;
    requireMatch(validTime(event.at)&&phases.includes(event.phase)&&event.version===index+1&&event.policyVersion===c.policyVersion&&
      event.digest===(bound?c.inspection?.digest:null)&&(!prev||prev.at<=event.at&&!terminal(prev.phase)),timeError);
    if(prev&&prev.phase!==event.phase){
      try{assertTransition(prev.phase,event.phase);}catch{throw new Mismatch(timeError);}
    }
  }
  requireMatch(events.at(-1)?.digest===(c.inspection?.digest??null),timeError);
  const approved=events.find(e=>e.phase==="APPROVED");
  requireMatch(!!approved===!!c.approval,timeError);
  if(approved){
    const a=c.approval!;
    requireMatch(a.at===approved.at && approved.step==="human" && approved.actor===c.actor && a.by===c.actor &&
      a.version===approved.version-1 && a.digest===c.inspection?.digest && c.simulation?.ok && a.at<c.expiresAt &&
      typeof a.extra==="boolean" && (!c.ruling?.extraApproval||a.extra||c.ruling.at>a.at),timeError);
  }
  for(const [step,at] of [["handoff",c.handoffAt],["reject",c.declinedAt],["signature",c.signedAt],["dispatch",c.submittedAt]] as const){
    requireMatch(events.find(e=>e.step===step)?.at===at,timeError);
  }
  const expected=c.phase==="CONFIRMED"?"settled":c.phase==="FAILED"&&c.finality?.verified&&c.finality.status==="failed"?"failed":
    terminal(c.phase)?"released":c.handoffAt?"pending":["SIMULATING","AWAITING_APPROVAL","APPROVED"].includes(c.phase)?"held":"released";
  requireMatch(c.hold===expected && (!c.handoffAt||approved&&c.handoffAt>=approved.at) &&
    (!["SIGNED","SUBMITTED","CONFIRMED"].includes(c.phase)||!!c.handoffAt) &&
    (!c.simulation||c.simulatedAt!==undefined&&validTime(c.simulatedAt)&&c.simulatedAt>=c.createdAt&&c.simulatedAt<=c.updatedAt) &&
    (!events.some(e=>e.phase==="AWAITING_APPROVAL") || c.simulation?.ok===true) &&
    (c.phase==="CONFIRMED"?c.finality?.status==="success"&&c.finality.verified&&c.settledAt===c.finality.timestampMs:c.settledAt===undefined),timeError);
}
export type ReviewCheck={
  id:string; phase:ReviewCase["phase"]; version:number; policyVersion:number; head:string;
  report?:PtbReport; simulation:"compared"|"unverified"|"absent"; finality:"compared"|"unverified"|"absent";
  authorizesExecution:false;
};
export function checkReviewText(text:string):ReviewCheck {
  try{
    requireMatch(typeof text==="string" && text.length<=MAX_REVIEW_FILE && new TextEncoder().encode(text).length<=MAX_REVIEW_FILE,fileError);
    const data=JSON.parse(text) as ReviewFile;
    requireMatch(data?.format==="citadel.review.v1" && data.authorizesExecution===false && validTime(data.exportedAt) &&
      typeof data.head==="string" && /^[a-f0-9]{64}$/.test(data.head) &&
      Object.keys(data).every(k=>["format","exportedAt","authorizesExecution","head","policy","review","advisory"].includes(k)) &&
      JSON.stringify(data,null,2)===text && !/"(?:encoded|signature|__proto__|constructor|prototype)"\s*:/.test(text),fileError);
    const {review:c,policy}=data;
    requireMatch(validRules(policy)&&policy.version===c.policyVersion && (!c.ruling||c.ruling.policyVersion===c.policyVersion),
      "The policy or its recorded version is inconsistent.");
    const parsed=understand(c.instruction,c.intent.sender,c.intent.reference,policy);
    requireMatch("intent" in parsed && same(parsed.intent,c.intent) && parsed.instruction===c.instruction,
      "The instruction does not reproduce the recorded payment plan.");
    checkHistory(c,data.exportedAt);
    const report=c.inspection?rebuild(c):undefined;
    if(c.simulation?.ok){
      requireMatch(report && c.simulation.verified,effectError);
      checkReportedEffects(c.simulation,report);
    }
    if(c.finality?.verified){
      requireMatch(report && c.simulation?.ok && c.handoffAt,effectError);
      checkReportedEffects(c.finality,report,c.simulation);
    }
    return {id:c.id,phase:c.phase,version:c.version,policyVersion:c.policyVersion,head:data.head,report,
      simulation:c.simulation?.ok?"compared":c.simulation?"unverified":"absent",
      finality:c.finality?.verified?"compared":c.finality?"unverified":"absent",authorizesExecution:false};
  }catch(e){
    if(e instanceof Mismatch)throw e;
    throw new Mismatch(fileError);
  }
}
