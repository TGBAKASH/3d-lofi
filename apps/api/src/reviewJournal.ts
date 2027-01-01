import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  assertTransition, exposureOf, terminal, type Phase, type ReviewCase, type QueueProof,
} from "../../../packages/policy/src/lifecycle.ts";
import {
  defaultRules, validRules, validTime, validateRows, understand, type Rulebook, type Intent,
} from "../../../packages/policy/src/rulebook.ts";
import { inspectPtb } from "../../../packages/policy/src/ptb.ts";
import type { Mandate, Payment } from "../../../packages/policy/src/mandate.ts";
import { ApiError } from "./http.ts";
import { controlProof, mandateTerms } from "./controlBook.ts";
import { checkFocus, validateFollowUps, type AdviceRecord } from "../../../packages/policy/src/reviewAdvice.ts";

export type StoredCase = ReviewCase & { encoded?:string };
export type PolicyEntry = {at:number; by:string; policy:Rulebook};
export type JournalSession = {
  now:number; policy:Rulebook; cases:StoredCase[]; policies:PolicyEntry[]; head:string;
  change:(item:StoredCase,phase:Phase,step:string,message:string,actor?:string)=>void;
  revise:(policy:Rulebook,by:string)=>void;
  queue:(intent:Intent,actor:string)=>QueueProof|undefined;
  advice:Map<string,AdviceRecord>;
  advise:(entry:AdviceRecord)=>void;
};
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const root="0".repeat(64);
function intact(ok:unknown):asserts ok {
  if(!ok)throw new ApiError(503,"The review journal is inconsistent. Signing and reservations are paused. Recover a verified backup.");
}
const mismatch=()=>new ApiError(409,"The server clock precedes recorded activity. Verify the clock before continuing.");
const approvalRequired=()=>new ApiError(409,"The original maker needs an active team approval for this exact reference, amount and recipient.");
function validateCase(c:StoredCase,policy:Rulebook,now:number) {
  const h=c.timeline;
  intact(Array.isArray(h)&&h.length===c.version && h.length && h[0]!.phase==="DRAFT" && h[0]!.at===c.createdAt &&
    h.at(-1)!.at===c.updatedAt && h.at(-1)!.phase===c.phase && h.at(-1)!.digest===(c.inspection?.digest??null) &&
    c.updatedAt<=now && validTime(c.expiresAt) && c.policyVersion===policy.version);
  const plan=understand(c.instruction,c.intent.sender,c.intent.reference,policy);
  intact("intent" in plan && isDeepStrictEqual(c.intent,plan.intent));
  for(const [k,e] of h.entries()){
    intact(e.version===k+1 && validTime(e.at) && e.policyVersion===c.policyVersion);
    if(k>0){
      const previous=h[k-1]!;
      intact(previous.at<=e.at && !terminal(previous.phase));
      if(previous.phase!==e.phase)assertTransition(previous.phase,e.phase);
    }
  }
  if(c.encoded){
    const bytes=Buffer.from(c.encoded,"base64");
    intact(bytes.toString("base64")===c.encoded && c.observation &&
      isDeepStrictEqual(c.inspection,inspectPtb(bytes,{...c.intent,epoch:c.observation.epoch})));
  }
  if(["held","pending","settled"].includes(c.hold))intact(c.encoded && c.inspection?.ok && c.ruling && c.council);
  if(c.hold==="held")intact(["SIMULATING","AWAITING_APPROVAL","APPROVED"].includes(c.phase)&&!c.handoffAt);
  if(c.declinedAt)intact(c.handoffAt && c.declinedAt>=c.handoffAt && !c.signedAt && !c.submittedAt);
  if(c.hold==="pending")intact(c.handoffAt && ["APPROVED","SIGNED","SUBMITTED"].includes(c.phase));
  if(["APPROVED","SIGNED","SUBMITTED","CONFIRMED"].includes(c.phase))intact(c.approval && c.approval.digest===c.inspection?.digest &&
    c.approval.by===c.actor && c.approval.at<=c.updatedAt && c.approval.at>=c.createdAt && c.approval.at<c.expiresAt &&
    c.simulation?.ok && c.simulation.phase==="simulation" && c.simulation.verified && c.simulation.digest===c.inspection?.digest);
  if(c.hold==="settled"||c.phase==="CONFIRMED")intact(c.phase==="CONFIRMED" && c.hold==="settled" && c.finality?.verified && c.finality.membership &&
    c.finality.phase==="finality" && c.finality.status==="success" && c.finality.digest===c.inspection?.digest &&
    c.settledAt!==undefined && c.settledAt===c.finality.timestampMs);
  if(c.hold==="failed")intact(c.phase==="FAILED" && c.finality?.verified && c.finality.membership && c.finality.phase==="finality" &&
    c.finality.status==="failed" && c.finality.digest===c.inspection?.digest);
}

/** One write lock spans journal verification, policy lookup, capacity calculation
 * and the event/hold commit. No awaited I/O is permitted inside this boundary.
 * Signed payloads never enter SQLite. Each revision retains its evidence. */
export function openJournal(path:string,clock:()=>number=Date.now,team?:Mandate,network:"mainnet"|"testnet"="mainnet") {
  if(path!==":memory:")mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path,{timeout:5000});
  const scope=team?"team":"local";
  try {
    db.exec("PRAGMA synchronous = FULL; BEGIN IMMEDIATE");
    db.exec("CREATE TABLE IF NOT EXISTS review_meta(id INTEGER PRIMARY KEY CHECK(id=1), scope TEXT NOT NULL, seq INTEGER NOT NULL, head TEXT NOT NULL, at INTEGER NOT NULL) STRICT;"+
      "CREATE TABLE IF NOT EXISTS review_events(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, entity TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), link TEXT NOT NULL UNIQUE, UNIQUE(kind,entity,revision)) STRICT;"+
      "CREATE TABLE IF NOT EXISTS review_current(id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, data TEXT NOT NULL CHECK(json_valid(data)), retry TEXT AS (data ->> 'key') NOT NULL UNIQUE) STRICT;");
    const meta=db.prepare("SELECT scope FROM review_meta WHERE id=1").get();
    if(!meta){
      intact(!db.prepare("SELECT 1 FROM review_events LIMIT 1").get()&&!db.prepare("SELECT 1 FROM review_current LIMIT 1").get());
      db.prepare("INSERT INTO review_meta VALUES(1,?,0,?,0)").run(scope,root);
    }else intact(meta.scope===scope);
    db.exec("COMMIT");
  }catch(e){if(db.isTransaction)db.exec("ROLLBACK");db.close();throw e;}

  function run<T>(fn:(s:JournalSession)=>T):T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const now=clock();
      const meta=db.prepare("SELECT * FROM review_meta WHERE id=1").get();
      intact(meta && meta.scope===scope && validTime(now));
      if(now<Number(meta.at))throw mismatch();
      let seq=0,head=root,at=0;
      const last=new Map<string,{seq:number;version:number;hash:string}>();
      const policies:PolicyEntry[]=[];
      const advice=new Map<string,AdviceRecord>();
      function verifyAdvice(entry:AdviceRecord,id:string,version:number,when:number) {
        const previous=advice.get(id);
        intact(entry.id===id && (entry.version===(last.get(id)?.version??0) || !!previous));
        if(version===1){
          intact(!previous && entry.status==="requested" && entry.requestedAt===when);
        }else{
          intact(version===2 && previous?.status==="requested" && entry.status!=="requested" && entry.at===when &&
            ["reviewed","unavailable","rejected","outdated"].includes(entry.status) && entry.version===previous.version &&
            entry.phase===previous.phase && entry.actor===previous.actor && entry.requestedAt===previous.requestedAt &&
            isDeepStrictEqual(previous.disclosure,entry.disclosure));
          const independent=entry.disclosure.separate;
          const count=independent?5:1;
          // Legacy single-provider entries omitted the count.
          intact(entry.calls===undefined?!independent:Number.isInteger(entry.calls)&&entry.calls>=0&&entry.calls<=count);
          if(entry.status==="reviewed"){
            intact(checkFocus({focus:entry.focus},entry.disclosure.summary) && (entry.calls??1)===count);
            if(independent)intact(validateFollowUps(independent,entry.focus,entry.followUps));
            else intact(entry.followUps===undefined);
          }
        }
        advice.set(id,entry);
      }
      // Verify the append-only log and its projection independently before using a balance.
      for(const r of db.prepare("SELECT * FROM review_events ORDER BY seq").iterate()){
        const data=String(r.data),entity=String(r.entity),revision=Number(r.revision);
        intact(++seq===r.seq && at<=Number(r.at) && Number(r.at)<=now && (r.kind==="case"||r.kind==="policy"||r.kind==="advice"));
        at=Number(r.at);
        const digest=hash(data);
        head=hash(JSON.stringify([head,seq,at,r.kind,entity,revision,digest]));
        intact(head===r.link);
        if(r.kind==="policy"){
          const p=JSON.parse(data) as PolicyEntry;
          intact(revision===policies.length+1 && p.policy.version===revision && p.at===at && validRules(p.policy));
          policies.push(p);
        }else if(r.kind==="advice"){
          verifyAdvice(JSON.parse(data) as AdviceRecord,entity,revision,at);
        }else {
          intact(revision===(last.get(entity)?.version??0)+1);
          last.set(entity,{seq,version:revision,hash:digest});
        }
      }
      intact(meta.seq===seq && meta.head===head && meta.at===at);
      const cases:StoredCase[]=[];
      for(const row of db.prepare("SELECT id,seq,data FROM review_current ORDER BY seq DESC").iterate()){
        const id=String(row.id),entry=last.get(id),data=String(row.data);
        intact(entry && entry.seq===row.seq && entry.hash===hash(data));
        const c=JSON.parse(data) as StoredCase;
        intact(c.id===id && c.version===entry.version && policies[c.policyVersion-1]);
        validateCase(c,policies[c.policyVersion-1]!.policy,now);
        cases.push(c);
      }
      intact(cases.length===last.size && validateRows(cases.map(exposureOf),now));
      function append(kind:string,id:string,revision:number,value:unknown) {
        const data=JSON.stringify(value);
        seq++;
        head=hash(JSON.stringify([head,seq,now,kind,id,revision,hash(data)]));
        db.prepare("INSERT INTO review_events VALUES(?,?,?,?,?,?,?)").run(seq,now,kind,id,revision,data,head);
        db.prepare("UPDATE review_meta SET seq=?,head=?,at=? WHERE id=1").run(seq,head,now);
        if(kind==="case")db.prepare("INSERT INTO review_current(id,seq,data) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq,data=excluded.data").run(id,seq,data);
      }
      if(!policies.length){
        intact(!seq);
        const policy=defaultRules(now,network);
        if(team){
          policy.recipients=team.recipients.map(r=>({...r,from:now,until:policy.expiresAt}));
          policy.perTransfer=team.perRequest;policy.daily=team.limit;policy.rolling=team.limit;policy.approvalAt=team.dualAt;
          intact(validRules(policy));
        }
        const initial={at:now,by:"system",policy};
        policies.push(initial);append("policy","rules",1,initial);
      }
      function change(c:StoredCase,phase:Phase,step:string,message:string,actor="system") {
        if(!c.version){intact(phase==="DRAFT" && !cases.some(a=>a.id===c.id));cases.unshift(c);}
        else {
          intact(cases.includes(c) && !terminal(c.phase));
          if(phase!==c.phase)assertTransition(c.phase,phase);
        }
        c.phase=phase;c.updatedAt=now;c.version++;c.reason=message;
        c.timeline.push({at:now,phase,step,message,actor,policyVersion:c.policyVersion,version:c.version,digest:c.inspection?.digest??null});
        validateCase(c,policies[c.policyVersion-1]!.policy,now);
        append("case",c.id,c.version,c);
      }
      function advise(entry:AdviceRecord){
        const revision=entry.status==="requested"?1:2;
        verifyAdvice(entry,entry.id,revision,now);
        append("advice",entry.id,revision,entry);
      }
      function maintain(policy:Rulebook){
        for(const c of cases){
          if(terminal(c.phase) || c.hold==="pending")continue;
          if(team && c.queue){
            let ok=false;
            try{ok=isDeepStrictEqual(queue(c.intent,c.actor),c.queue);}
            catch(e){if(!(e instanceof ApiError)||e.status!==409)throw e;}
            if(!ok){c.hold="released";change(c,"EXPIRED","team","The team approval expired, changed or was withdrawn. Hold released.");continue;}
          }
          if(now>=c.expiresAt || policy.version!==c.policyVersion){
            c.hold="released";
            change(c,"EXPIRED","release",policy.version!==c.policyVersion?"Policy changed. A new review is required.":"The review expired. Its reservation was released.");
          }
        }
      }
      const active=policies.at(-1)!.policy;
      maintain(active);
      function revise(policy:Rulebook,by:string) {
        intact(validRules(policy) && policy.version===policies.length+1);
        const entry={at:now,by,policy};
        policies.push(entry);append("policy","rules",policy.version,entry);
        maintain(policy);
      }
      function queue(i:Intent,actor:string):QueueProof|undefined {
        if(!team)return undefined;
        if(!db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='payments'").get())throw approvalRequired();
        const row=db.prepare("SELECT data,terms FROM payments WHERE reference=?").get(i.reference);
        if(!row || row.terms!==mandateTerms(team))throw approvalRequired();
        const p=JSON.parse(String(row.data)) as Payment;
        const recipients=team.recipients.map(r=>r.address);
        const events=db.prepare("SELECT data FROM events WHERE data ->> 'id'=? ORDER BY seq").all(p.id)
          .map(row=>JSON.parse(String(row.data)));
        const basis=p.reviewBasis;
        intact(p.maker.role==="maker" && p.createdAt<=now && p.expiresAt===p.createdAt+team.ttlMs &&
          p.version===events.length && events[0]?.action==="submit" && events[0].at===p.createdAt &&
          isDeepStrictEqual(p.maker,events[0].actor) && events.every((e,k)=>e.id===p.id && e.version===k+1 &&
            e.at<=now && (k===0 || e.at>=events[k-1]!.at)));
        if(p.status==="approved"){
          intact(basis && basis.dualAt===team.dualAt && /^(0|[1-9]\d{0,19})$/.test(basis.recipientHeldBefore) &&
            BigInt(p.amount)>0n && BigInt(p.amount)<=BigInt(team.perRequest) && p.version===p.approvals.length+1 &&
            p.approvals.every((a,k)=>isDeepStrictEqual(a,events[k+1]?.actor) && events[k+1]?.action==="approve") &&
            isDeepStrictEqual(p.required, BigInt(p.amount)+BigInt(basis.recipientHeldBefore)>=BigInt(team.dualAt)?["risk","treasury"]:["treasury"]));
          if(!events[0]!.proof)throw new ApiError(409,"This approval predates payment evidence checks. Obtain a new team review with a new reference.");
          // The queue's mutable projection is never the sole source of payment
          // terms. Reconstruct each approved revision from the separately
          // recorded commands and bind it to the corresponding immutable event.
          for(const [k,e] of events.entries()){
            const receipts=k===0 ?
              db.prepare("SELECT key,command FROM receipts WHERE actor=? AND command ->> 'action'='submit' AND command ->> 'reference'=? LIMIT 2")
                .all(e.actor.id,p.reference) :
              db.prepare("SELECT key,command FROM receipts WHERE actor=? AND command ->> 'action'='approve' AND command ->> 'id'=? AND command ->> 'version'=? LIMIT 2")
                .all(e.actor.id,p.id,k);
            intact(receipts.length===1 && typeof receipts[0]!.command==="string" && validTime(e.at) && e.at<p.expiresAt);
            const receipt=receipts[0]!;
            const command=String(receipt.command);
            const common={key:receipt.key,action:e.action,policy:p.policy};
            const expected=k===0 ? {...common,reference:p.reference,purpose:p.purpose,recipient:p.recipient,amount:p.amount} :
              {...common,id:p.id,version:k,note:e.note};
            const revision:Payment={...p,version:k+1,approvals:p.approvals.slice(0,k),status:k===p.approvals.length?"approved":"pending"};
            intact(isDeepStrictEqual(JSON.parse(command),expected) && (k>0 || e.note===p.purpose) &&
              e.proof===controlProof(revision,mandateTerms(team),e,command));
          }
        }
        if(p.policy!==team.version || p.status!=="approved" || p.expiresAt<=now || p.maker.id!==actor || p.recipient!==i.recipient ||
          p.amount!==i.amount || p.reference!==i.reference || !recipients.includes(p.recipient) || p.required.at(-1)!=="treasury" ||
          p.required.length!==p.approvals.length || !p.required.every((role,k)=>p.approvals[k]?.role===role) ||
          new Set([p.maker.id,...p.approvals.map(v=>v.id)]).size!==p.approvals.length+1 ||
          (BigInt(i.amount)>=BigInt(team.dualAt) && p.required[0]!=="risk"))throw approvalRequired();
        return {id:p.id,version:p.version,mandate:p.policy,expiresAt:p.expiresAt,reviewers:p.approvals.map(a=>a.id)};
      }
      db.exec("SAVEPOINT request");
      try {
        const value=fn({now,policy:active,cases,policies,get head(){return head;},change,revise,queue,advice,advise});
        if(value instanceof Promise)throw new Error("Cannot await inside a journal transaction.");
        db.exec("COMMIT");return value;
      } catch(e){
        if(e instanceof ApiError && e.status<500)db.exec("ROLLBACK TO request; COMMIT");
        throw e;
      }
    }catch(e){
      if(db.isTransaction)db.exec("ROLLBACK");
      if(e instanceof ApiError)throw e;
      throw new ApiError(503,"Review storage could not be verified. No new authorization is available.");
    }
  }
  return {run,close:()=>db.close()};
}
