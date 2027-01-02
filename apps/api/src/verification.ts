import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { inspectPtb } from "../../../packages/policy/src/ptb.ts";
import { analyzeSpecialists } from "../../../packages/policy/src/specialists.ts";
import {
  budgetAt, eligible, evaluateRules, LAB_ADDRESSES, understand, validRules,
  type Intent, type Rulebook,
} from "../../../packages/policy/src/rulebook.ts";
import {
  SIMULATION_MS, exposureOf, terminal, type CaseCommand, type Phase, type Snapshot, type ReviewCase,
} from "../../../packages/policy/src/lifecycle.ts";
import type { Actor, Mandate } from "../../../packages/policy/src/mandate.ts";
import { openJournal, type JournalSession, type StoredCase } from "./reviewJournal.ts";
import { ApiError } from "./http.ts";
import type { Network, SuiEvidence } from "./testnet.ts";
import { advisoryBrief, separateDisclosure, type Disclosure } from "../../../packages/policy/src/reviewAdvice.ts";
import type { ProviderOptions } from "./providers.ts";
import { getAiStatus } from "./aiProvider.ts";
import { requestFocus } from "./reviewAdvice.ts";

const bad=(message:string)=>new ApiError(400,message);
const conflict=(message:string)=>new ApiError(409,message);
const stale=()=>conflict("This review changed or expired. Refresh and check the current record.");
const denied=()=>new ApiError(403,"This action requires the original operator and an eligible review.");
const invalid=()=>bad("Invalid review command. Check the fields and use the current version.");
export const localOperator:Actor={id:"local",name:"Local operator",role:"maker"};
function verifiedFields(body:Record<string,unknown>,fields:string[]){
  if(Object.keys(body).length!==fields.length+1 || !fields.every(k=>Object.hasOwn(body,k)) || !Object.hasOwn(body,"action"))throw invalid();
}
export function readCommand(body:Record<string,unknown>):CaseCommand {
  if(!body || typeof body!=="object" || Array.isArray(body))throw invalid();
  const {action,id,version,digest}=body;
  const versioned=()=>{if(typeof version!=="number" || !Number.isSafeInteger(version) || version<1)throw invalid();};
  const uuid=(id:unknown)=>typeof id==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
  if(action==="rules"){
    verifiedFields(body,["policy","version"]);versioned();
    if(!validRules(body.policy as Rulebook))throw bad("Check the policy amounts, times, recipient names and addresses.");
  } else if(action==="create"){
    verifiedFields(body,["policy","key","sender","instruction","reference"]);
    if(!uuid(body.key)||typeof body.policy!=="number"||!Number.isSafeInteger(body.policy)||
      typeof body.instruction!=="string"||typeof body.sender!=="string"||typeof body.reference!=="string")throw invalid();
  } else {
    if(!uuid(id))throw invalid();
    if(action==="select")verifiedFields(body,["id"]);
    else{
      versioned();
      if(action==="check"||action==="cancel"||action==="reconcile")verifiedFields(body,["id","version"]);
      else if(action==="advice"){
        verifiedFields(body,["id","version","disclosure","consent"]);
        if(body.consent!==true || !body.disclosure || typeof body.disclosure!=="object" || Array.isArray(body.disclosure))throw invalid();
      }
      else {
        const fields=["id","version","digest"];
        if(typeof digest!=="string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(digest))throw invalid();
        if(action==="approve"){
          verifiedFields(body,[...fields,"extra","reviewed"]);
          if(body.reviewed!==true||typeof body.extra!=="boolean")throw invalid();
        } else if(action==="wallet"||action==="reject")verifiedFields(body,fields);
        else if(action==="signed"||action==="submit"){
          verifiedFields(body,[...fields,"signature","confirm"]);
          if(body.confirm!==true || typeof body.signature!=="string" || !/^[A-Za-z0-9+/]{64,4000}={0,2}$/.test(body.signature))throw invalid();
        }else throw invalid();
      }
    }
  }
  return body as CaseCommand;
}
function current(s:JournalSession,id:string,version?:number) {
  const row=s.cases.find(c=>c.id===id);
  if(!row)throw new ApiError(404,"Review not found.");
  if(version!==undefined && row.version!==version)throw stale();
  return row;
}
function canEdit(c:StoredCase,actor:Actor) {
  if(actor.role!=="maker" || c.actor!==actor.id)throw denied();
}
function hasStage(c:StoredCase,phase:Phase) {
  if(c.phase!==phase)throw stale();
}
function requireQueue(s:JournalSession,x:StoredCase) {
  const q=s.queue(x.intent,x.actor);
  if(!isDeepStrictEqual(q,x.queue))throw conflict("The associated team decision changed.");
}
function failCase(s:JournalSession,c:StoredCase,message:string,step="safety stop"){
  if(c.hold==="pending"){
    s.change(c,c.phase,step,message+" Keep the reservation until reconciliation.");
  }else{
    c.hold="released";
    s.change(c,"FAILED",step,message);
  }
}
function readBytes(c:StoredCase) {
  if(!c.encoded || !c.observation || !c.inspection?.digest)throw stale();
  const bytes=Uint8Array.from(Buffer.from(c.encoded,"base64"));
  const checked=inspectPtb(bytes,{...c.intent,epoch:c.observation.epoch});
  if(!checked.ok||checked.digest!==c.inspection.digest)throw stale();
  return bytes;
}
function assess(s:JournalSession,c:StoredCase,tx?:SuiEvidence,own=false) {
  const ptb=tx?.inspection??c.inspection,observation=tx?.observation??c.observation;
  const bytes=tx?.bytes??(c.encoded?Uint8Array.from(Buffer.from(c.encoded,"base64")):undefined);
  const input={policy:s.policy,version:c.policyVersion,rows:s.cases.filter(row=>row!==c || own).map(exposureOf),
    now:s.now,ptb,observation,intent:c.intent,ownId:own?c.id:undefined};
  // No model or advisory result enters the deterministic rule input.
  const council=analyzeSpecialists({...input,instruction:c.instruction,bytes,effects:c.simulation});
  const ruling=evaluateRules(input);
  return {council,ruling};
}
function validSignReview(s:JournalSession,c:StoredCase,digest:string){
  if(c.declinedAt || !c.approval || c.approval.digest!==digest || c.approval.by!==c.actor || !c.simulatedAt || !c.simulation?.ok ||
    c.simulation.digest!==digest || c.inspection?.digest!==digest || s.now>=c.expiresAt || s.now-c.simulatedAt>=SIMULATION_MS ||
    c.policyVersion!==s.policy.version || s.policy.paused || (c.intent.network!=="mainnet" && c.intent.network!=="testnet") ||
    LAB_ADDRESSES.includes(c.intent.recipient) || LAB_ADDRESSES.includes(c.intent.sender)) throw stale();
  requireQueue(s,c);
}
function validCheck(s:JournalSession,c:StoredCase,tx:SuiEvidence) {
  if(!tx.inspection.ok || !isDeepStrictEqual(c.inspection,tx.inspection) || !c.observation ||
    c.observation.epoch!==tx.observation.epoch || BigInt(tx.observation.checkpoint)<BigInt(c.observation.checkpoint))throw stale();
  const {council,ruling}=assess(s,c,tx,true);
  c.ruling=ruling;c.council=council;c.observation=tx.observation;
  if(!eligible(ruling) || !council.complete || ruling.extraApproval && !c.approval?.extra)
    throw conflict(!eligible(ruling)?ruling.explanation:"The current budget, required acknowledgment or evidence changed. Review again.");
}
function apiCase(c:StoredCase):ReviewCase {
  const {encoded:_,...value}=c;
  return value;
}
const deadline=()=>AbortSignal.timeout(14_000);
type Options={ path:string; network:Network; chain?:"mainnet"|"testnet"; clock?:()=>number; team?:Mandate; providers?:ProviderOptions };
export function openVerification({path,network,chain="mainnet",clock=Date.now,team,providers}:Options){
  const chainLabel=chain==="mainnet"?"Mainnet":"Testnet";
  const publicReason=(e:unknown)=> e instanceof ApiError && e.status<500 ? e.message :
    "Sui "+chainLabel+" did not provide a complete response in time. No payment was requested.";
  const journal=openJournal(path,clock,team,chain);
  const {run}=journal;
  let lastRead:number|null=null,down=false;
  function disclosure(actor:Actor,c:ReviewCase,separate=false):Disclosure|undefined{
    if(!providers||!c.council||!c.ruling||actor.role!=="maker"||actor.id!==c.actor||
      !["AWAITING_APPROVAL","FAILED","CONFIRMED"].includes(c.phase))return;
    const ai=getAiStatus(providers.env);
    if(!ai.configured||!ai.origin||!ai.model)return;
    const base={origin:ai.origin,model:ai.model,summary:advisoryBrief(c)};
    return separate?separateDisclosure(base,c):base;
  }
  async function advice(actor:Actor,cmd:Extract<CaseCommand,{action:"advice"}>){
    if(!providers)throw denied();
    const pending=run(s=>{
      const row=current(s,cmd.id,cmd.version);canEdit(row,actor);
      const prompt=disclosure(actor,row,Array.isArray(cmd.disclosure.separate));
      if(!prompt||!isDeepStrictEqual(cmd.disclosure,prompt))throw conflict("The provider or evidence changed. Review the disclosure again.");
      if(s.advice.has(row.id))throw conflict("This case already has an advisory request. No repeat request was sent.");
      const entry={actor:actor.id,id:row.id,version:row.version,phase:row.phase,requestedAt:s.now,
        status:"requested" as const,disclosure:prompt};
      s.advise(entry);
      return entry;
    });
    // Never hold the spending lock across an external model call. The model
    // has no way to write a case, reserve funds or request a transition.
    const stillCurrent=(row:StoredCase)=>row.version===pending.version &&
      isDeepStrictEqual(disclosure(actor,row,!!pending.disclosure.separate),pending.disclosure);
    const outcome=await requestFocus(providers,pending.disclosure,()=>run(s=>stillCurrent(current(s,cmd.id))));
    run(s=>{
      const row=current(s,cmd.id);
      if(!stillCurrent(row)){
        s.advise({...pending,status:"outdated",at:s.now,calls:outcome.calls});
      }else s.advise({...pending,...outcome,at:s.now});
    });
  }
  function snapshot(actor:Actor,id?:string) {
    return run(s=>{
      const selected=id?apiCase(current(s,id)):undefined;
      const advisory=selected?s.advice.get(selected.id):undefined;
      const cases=s.cases.slice().sort((a,b)=>b.updatedAt-a.updatedAt).filter((c,i)=>i<120||!terminal(c.phase));
      return {
        mode:team?"team":"local",actor,now:s.now,policy:s.policy,history:s.policies.slice(-50).reverse(),
        advisory,disclosure:selected&&!advisory?disclosure(actor,selected):undefined,
        cases:cases.map(({id,intent,phase,updatedAt,hold,version,actor,expiresAt})=>({id,intent,phase,updatedAt,hold,version,actor,expiresAt})),
        selected,selectedPolicy:selected?s.policies[selected.policyVersion-1]!.policy:undefined,
        budget:budgetAt(s.policy,s.cases.map(exposureOf),s.now),
        health:{storage:"verified",chain:down?"unavailable":lastRead===null?"unchecked":s.now-lastRead>90_000?"stale":"current",observedAt:lastRead},
        digestHead:s.head,authorizesExecution:false,
      } satisfies Snapshot;
    });
  }
  function create(actor:Actor,cmd:Extract<CaseCommand,{action:"create"}>) {
    if(actor.role!=="maker")throw denied();
    return run(s=>{
      const prev=s.cases.find(c=>c.key===cmd.key);
      if(prev){
        if(prev.actor!==actor.id || prev.intent.sender!==cmd.sender || prev.instruction!==cmd.instruction.trim().replace(/ +/g," ") ||
          prev.intent.reference!==cmd.reference || prev.policyVersion!==cmd.policy)throw conflict("This retry key belongs to another payment.");
        return prev.id;
      }
      if(cmd.policy!==s.policy.version)throw stale();
      const plan=understand(cmd.instruction,cmd.sender,cmd.reference,s.policy);
      if("clarification" in plan)throw bad(plan.clarification);
      if(s.cases.filter(c=>!terminal(c.phase)).length>=500)throw conflict("Close an existing request before starting another.");
      const {intent,instruction}=plan;
      const queue=s.queue(intent,actor.id);
      const permission=s.policy.recipients.find(r=>r.address===intent.recipient);
      const expiresAt=Math.min(s.now+15*60_000,queue?.expiresAt??Infinity,
        s.policy.expiresAt>s.now?s.policy.expiresAt:Infinity,permission&&permission.until>s.now?permission.until:Infinity);
      const c:StoredCase={id:randomUUID(),key:cmd.key,instruction,intent,actor:actor.id,policyVersion:s.policy.version,
        createdAt:s.now,updatedAt:s.now,expiresAt,phase:"DRAFT",version:0,timeline:[],hold:"released",reason:"",queue};
      s.change(c,"DRAFT","intent","Parsed one payment. Verify its full address and amount before continuing.",actor.id);
      return c.id;
    });
  }
  async function check(actor:Actor,id:string,version:number) {
    const start=run(s=>{
      const c=current(s,id,version);canEdit(c,actor);hasStage(c,"DRAFT");requireQueue(s,c);
      s.change(c,"ANALYSING","plan","Payment and network fixed from the operator’s instruction.",actor.id);
      const pre=assess(s,c);
      if(pre.ruling.failed.length) {
        Object.assign(c,pre);
        s.change(c,"POLICY_CHECK","preflight","Preflight stopped before contacting Sui "+chainLabel+".");
        failCase(s,c,pre.ruling.explanation,"policy");
        return;
      }
      const occupied=s.cases.filter(a=>a.hold==="held"||a.hold==="pending").flatMap(a=>a.inspection?.gasPayments.map(r=>r.objectId)??[]);
      return {intent:c.intent,version:c.version,gasCap:s.policy.gasCap,occupied};
    });
    if(!start)return;
    let expectedVersion=start.version;
    try {
      const signal=deadline();
      const tx=await network.build(start.intent,start.gasCap,signal,start.occupied);
      signal.throwIfAborted();
      lastRead=clock();down=false;
      const reserved=run(s=>{
        const c=current(s,id,expectedVersion);hasStage(c,"ANALYSING");requireQueue(s,c);
        c.encoded=Buffer.from(tx.bytes).toString("base64");
        c.observation=tx.observation;
        c.inspection=inspectPtb(tx.bytes,{...c.intent,epoch:tx.observation.epoch});
        const assessment=assess(s,c);
        Object.assign(c,assessment);
        s.change(c,"POLICY_CHECK","inspect","Decoded the actual transaction and evaluated five specialist reports and the rulebook.");
        if(!c.inspection.ok || !assessment.council.complete || !eligible(assessment.ruling)){
          failCase(s,c,!eligible(assessment.ruling)?assessment.ruling.explanation:"The independent findings could not be reconciled.","policy");
          return;
        }
        const occupied=new Set(s.cases.filter(a=>a.id!==id && (a.hold==="held" || a.hold==="pending"))
          .flatMap(a=>a.inspection?.gasPayments.map(r=>r.objectId)??[]));
        if(c.inspection.gasPayments.some(g=>occupied.has(g.objectId))){
          failCase(s,c,"A pending payment already needs this gas coin. Finish it first.","gas reservation");return;
        }
        c.hold="held";
        s.change(c,"SIMULATING","reserve","Reserved the payment and its exact coin references. Running a checked "+chainLabel+" simulation.");
        return c.version;
      });
      if(!reserved)return;
      expectedVersion=reserved;
      const simulation=await network.simulate(start.intent,tx,signal);
      signal.throwIfAborted();
      run(s=>{
        const c=current(s,id,expectedVersion);hasStage(c,"SIMULATING");requireQueue(s,c);
        c.simulatedAt=s.now;c.simulation=simulation;
        const {council,ruling}=assess(s,c,tx,true);c.council=council;c.ruling=ruling;
        if(!simulation.ok||!simulation.verified||simulation.status!=="success"||simulation.phase!=="simulation"||simulation.digest!==c.inspection?.digest ||
            !eligible(ruling)||!council.complete) {
          failCase(s,c,simulation.issues[0]?.message??(!eligible(ruling)?ruling.explanation:"Insufficient verified effect evidence."),"simulation");return;
        }
        c.expiresAt=Math.min(c.expiresAt,s.now+SIMULATION_MS,tx.observation.checkpointAt+90_000,tx.observation.observedAt+90_000);
        if(c.expiresAt<=s.now){failCase(s,c,"The observation expired during simulation. Check the current checkpoint.","freshness");return;}
        s.change(c,"AWAITING_APPROVAL","compare","Simulation matched the payment, gas and object changes. Human review is required.");
      });
    }catch(e){
      if(!(e instanceof ApiError))down=true;
      run(s=>{
        const c=current(s,id);
        if(c.version!==expectedVersion||terminal(c.phase))return;
        if(!c.ruling)Object.assign(c,assess(s,c));
        failCase(s,c,publicReason(e),"preflight or provider");
      });
    }
  }
  async function reconcile(actor:Actor,id:string,version:number){
    const c=run(s=>{
      const row=current(s,id,version);
      if(row.hold!=="pending" || !row.simulation?.ok || !row.observation || !row.approval || !row.handoffAt)throw stale();
      if(actor.role==="auditor")throw denied();
      return row;
    });
    let result;
    try{
      result=await network.receipt(c.intent,readBytes(c),c.observation!,c.simulation!,deadline());
      lastRead=clock();down=false;
    }catch{down=true;result={kind:"unknown"} as const;}
    run(s=>{
      const row=current(s,id,version);
      if(result.kind==="expired"){
        row.hold="released";
        s.change(row,row.declinedAt&&row.phase==="APPROVED"?"CANCELLED":"EXPIRED","reconcile","Epoch closed with no receipt and every gas reference unchanged. Hold released.",actor.id);return;
      }
      if(result.kind==="record"){
        const fx=result.effects;row.finality=fx;
        if(fx.phase==="finality" && fx.verified && fx.membership && fx.digest===row.inspection?.digest && fx.epoch===row.observation?.epoch &&
            fx.checkpoint && fx.timestampMs && Number.isSafeInteger(fx.timestampMs) && fx.timestampMs<=s.now+15_000 &&
            fx.timestampMs>=row.handoffAt!-15_000 && (fx.status==="success" || fx.status==="failed")){
          if(fx.timestampMs>s.now){
            s.change(row,row.phase,"clock","Checkpoint ahead of this clock. Check again after it catches up.");return;
          }
          // A closed tab can lose both wallet replies. A verified checkpoint is
          // direct evidence of signing and submission, never a browser assertion.
          if(row.phase==="APPROVED")s.change(row,"SIGNED","recovery","Signature evidenced by a matching executed transaction.");
          if(row.phase==="SIGNED")s.change(row,"SUBMITTED","recovery","Submission evidenced by a matching checkpoint.");
          if(fx.status==="failed"){
            row.hold="failed";s.change(row,"FAILED","checkpoint","The checkpoint verifies gas-only failure. Principal released.",actor.id);
          }else{
            // A delayed lookup must charge the period in which the checkpoint landed.
            row.settledAt=fx.timestampMs;
            row.hold="settled";
            s.change(row,"CONFIRMED","checkpoint",fx.ok?"The checkpoint matches the reviewed payment and simulation.":
              "Payment verified and counted. Final effects differ from simulation. Investigate before any further action.",actor.id);
          }
          return;
        }
      }
      s.change(row,row.phase,"lookup","No conclusive checkpoint for this exact transaction. Capacity remains reserved. Do not resubmit.",actor.id);
    });
  }
  async function revalidate(actor:Actor,cmd:Extract<CaseCommand,{action:"wallet"|"reject"|"signed"|"submit"}>){
    const isSubmit=cmd.action==="submit";
    const c=run(s=>{
      const item=current(s,cmd.id,cmd.version);canEdit(item,actor);
      hasStage(item,isSubmit?"SIGNED":"APPROVED");
      validSignReview(s,item,cmd.digest);
      if(cmd.action==="wallet"?item.hold!=="held"||!!item.handoffAt:item.hold!=="pending" || !item.handoffAt)throw stale();
      return item;
    });
    const bytes=readBytes(c);
    const signal=deadline();
    if(cmd.action!=="wallet" && cmd.action!=="reject"){
      if(!await network.signature(bytes,cmd.signature,c.intent.sender))throw bad("The wallet signature cannot be verified for the expected sender and bytes.");
    }
    if(cmd.action==="signed"){
      run(s=>{
        const fresh=current(s,c.id,c.version);validSignReview(s,fresh,cmd.digest);
        fresh.signedAt=s.now;
        s.change(fresh,"SIGNED","signature","The wallet signature matches these exact bytes. Submission needs a separate confirmation.",actor.id);
      });
      return;
    }
    let tx:SuiEvidence;
    try{
      tx=await network.recheck(c.intent,bytes,signal);
      const sim=await network.simulate(c.intent,tx,signal);
      signal.throwIfAborted();
      if(!isDeepStrictEqual(sim,c.simulation))throw conflict("The dry run changed. No further wallet action is permitted.");
      lastRead=clock();down=false;
    }catch(e){
      if(!(e instanceof ApiError))down=true;
      run(s=>{const item=current(s,c.id,c.version);failCase(s,item,publicReason(e),"revalidation");});
      return;
    }
    const next=run(s=>{
      const item=current(s,c.id,c.version);validSignReview(s,item,cmd.digest);
      try{validCheck(s,item,tx);}
      catch(error){
        if(!(error instanceof ApiError))throw error;
        failCase(s,item,error.message,"revalidation");return;
      }
      if(isSubmit){
        item.submittedAt=s.now;
        s.change(item,"SUBMITTED","dispatch","A single submission attempt was reserved. The outcome is unknown until the checkpoint is verified.",actor.id);
      }else{
        item.handoffAt=s.now;item.hold="pending";
        s.change(item,"APPROVED","handoff","The exact payment was released for wallet review. Its hold will survive a lost response.",actor.id);
      }
      return item.version;
    });
    if(next===undefined)return;
    if(cmd.action==="wallet")return {encoded:Buffer.from(bytes).toString("base64")};
    if(cmd.action==="submit"){
      let acknowledgement=false;
      try{acknowledgement=(await network.deliver(bytes,cmd.signature,deadline()))===cmd.digest;}catch{down=true;}
      const pending=run(s=>{
        const item=current(s,c.id);
        if(item.version!==next)return;
        s.change(item,"SUBMITTED","response",acknowledgement?"A matching submission digest was returned. Awaiting checkpoint evidence.":
          "No matching submission response. Keep the reservation and check the checkpoint before taking any other action.");
        return item.version;
      });
      if(pending)await reconcile(actor,c.id,pending);
    }
  }
  async function handle(actor:Actor,cmd?:CaseCommand):Promise<Snapshot & {encoded?:string}> {
    if(cmd===undefined)return snapshot(actor);
    readCommand(cmd);
    if(cmd.action==="rules"){
      if(team?actor.role!=="treasury":actor.id!=="local")throw denied();
      run(s=>{
        if(cmd.version!==s.policy.version || cmd.policy.version!==s.policy.version+1)throw stale();
        if(!validRules(cmd.policy))throw invalid();
        s.revise(cmd.policy,actor.id);
      });
      return snapshot(actor);
    }
    if(cmd.action==="create")return snapshot(actor,create(actor,cmd));
    let released:{encoded:string}|undefined;
    if(cmd.action==="advice")await advice(actor,cmd);
    else if(cmd.action==="check")await check(actor,cmd.id,cmd.version);
    else if(cmd.action==="approve" || cmd.action==="cancel" || cmd.action==="reject"){
      run(s=>{
        const c=current(s,cmd.id,cmd.version);canEdit(c,actor);
        if(cmd.action==="approve"){
          hasStage(c,"AWAITING_APPROVAL");requireQueue(s,c);
          if(!cmd.reviewed || !c.simulation?.ok || !c.simulatedAt || c.simulation.phase!=="simulation" || !c.simulation.verified || c.simulation.digest!==cmd.digest ||
            c.inspection?.digest!==cmd.digest || c.hold!=="held" || c.policyVersion!==s.policy.version ||
            LAB_ADDRESSES.includes(c.intent.recipient) || LAB_ADDRESSES.includes(c.intent.sender))throw denied();
          const {council,ruling}=assess(s,c,undefined,true);
          if(!eligible(ruling)||!council.complete || ruling.extraApproval&&!cmd.extra)throw conflict("Current checks or extra acknowledgment are incomplete.");
          c.council=council;c.ruling=ruling;
          c.approval={by:actor.id,at:s.now,digest:cmd.digest,extra:cmd.extra,version:c.version};
          s.change(c,"APPROVED","human","The operator explicitly approved the exact simulated transaction.",actor.id);
        }else{
          if(terminal(c.phase) || c.hold==="pending" && (cmd.action!=="reject" || c.phase!=="APPROVED" || c.declinedAt ||
            c.inspection?.digest!==cmd.digest || !c.handoffAt) || cmd.action==="reject" && c.hold!=="pending")throw stale();
          if(cmd.action==="reject"){
            // A wallet decline is a browser report, not proof the released bytes
            // can never land. It cannot release a hold or authorize a later signature.
            c.declinedAt=s.now;
            s.change(c,"APPROVED","reject","The wallet prompt was declined. Further signing and submission are disabled. Check the digest after the epoch ends to release the hold.",actor.id);
          }else{
            c.hold="released";
            s.change(c,"CANCELLED","cancel","The operator cancelled before signing.",actor.id);
          }
        }
      });
    }else if(cmd.action==="reconcile")await reconcile(actor,cmd.id,cmd.version);
    else if(cmd.action!=="select")released=await revalidate(actor,cmd);
    const response=snapshot(actor,cmd.id);
    return released ? {...response,...released}:response;
  }
  return {handle,close:journal.close};
}
