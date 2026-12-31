import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as equal } from "node:util";
import { checkReviewText, type ReviewFile } from "../../../packages/policy/src/reviewFile.ts";
import { exposureOf } from "../../../packages/policy/src/lifecycle.ts";
import { evaluateRules, validRules, validTime, type Rulebook } from "../../../packages/policy/src/rulebook.ts";
import { analyzeSpecialists } from "../../../packages/policy/src/specialists.ts";
import { inspectPtb } from "../../../packages/policy/src/ptbInspect.ts";
import type { StoredCase } from "./reviewJournal.ts";

const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const invalid="Journal replay failed. Check the file, original journal, software revision and stored event history.";
function requireEvidence(condition:unknown):asserts condition {
  if(!condition)throw Error(invalid);
}

/** This is a separate, strictly read-only audit path. No maintain(), policy
 * edits, provider calls, wallet access or expiry side effects. The history
 * can advance after export. Match the selected case at its historical head. */
export function replayReview(text:string,path:string) {
  const checked=checkReviewText(text);
  const file=JSON.parse(text) as ReviewFile;
  const cases=new Map<string,{seq:number;hash:string;value:StoredCase}>();
  const policies:Rulebook[]=[];
  let advice:unknown;
  let head="0".repeat(64),seq=0,at=0,matchedAt=0,decisions=0;
  let db:DatabaseSync|undefined;
  try{
    db=new DatabaseSync(path,{readOnly:true,allowExtension:false,timeout:5000});
    db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; BEGIN");
    const meta=db.prepare("SELECT seq,head,at FROM review_meta WHERE id=1").get();
    requireEvidence(meta);
    for(const row of db.prepare("SELECT seq,at,kind,entity,revision,data,link FROM review_events ORDER BY seq").iterate()){
      requireEvidence(row.seq===++seq && validTime(row.at) && row.at>=at && typeof row.data==="string" &&
        typeof row.entity==="string" && Number.isSafeInteger(row.revision) && Number(row.revision)>0);
      at=row.at;
      const hash=sha(row.data);
      head=sha(JSON.stringify([head,seq,at,row.kind,row.entity,row.revision,hash]));
      requireEvidence(head===row.link);
      const value=JSON.parse(row.data);
      if(row.kind==="policy"){
        requireEvidence(row.entity==="rules" && row.revision===policies.length+1 && value.at===at &&
          validRules(value.policy) && value.policy.version===row.revision);
        policies.push(value.policy);
      }else if(row.kind==="advice"){
        requireEvidence(value.id===row.entity);
        if(row.entity===checked.id)advice=value;
      }else{
        const c=value as StoredCase;
        const prev=cases.get(row.entity)?.value;
        const policy=policies[c.policyVersion-1];
        requireEvidence(row.kind==="case" && c.id===row.entity && c.version===row.revision &&
          c.version===(prev?.version??0)+1 && c.updatedAt===at && c.timeline.length===c.version && policy);
        if(c.id===checked.id && !matchedAt){
          requireEvidence(equal(c.timeline.slice(0,-1),prev?.timeline??[]) &&
            c.timeline.at(-1)?.at===at && c.timeline.at(-1)?.phase===c.phase &&
            (!prev||equal(c.intent,prev.intent)&&c.instruction===prev.instruction&&c.actor===prev.actor&&c.policyVersion===prev.policyVersion));
          const bytes=c.encoded?Uint8Array.from(Buffer.from(c.encoded,"base64")):undefined;
          const ptb=bytes?inspectPtb(bytes,{...c.intent,epoch:c.observation?.epoch}):undefined;
          requireEvidence(equal(ptb,c.inspection));
          const step=c.timeline.at(-1)?.step;
          const rerun=!equal(c.ruling,prev?.ruling)||!equal(c.council,prev?.council)||
            ["inspect","preflight","compare","human","handoff","dispatch","simulation"].includes(step??"");
          if(rerun){
            const own=prev?.hold==="held"||prev?.hold==="pending";
            const rows=Array.from(cases.values(),entry=>entry.value).filter(p=>own||p.id!==c.id).map(exposureOf);
            const input={policy,version:c.policyVersion,now:at,intent:c.intent,rows,ptb,observation:c.observation,ownId:own?c.id:undefined};
            const ruling=evaluateRules(input);
            const council=analyzeSpecialists({...input,bytes,instruction:c.instruction,effects:c.simulation});
            requireEvidence(equal(c.ruling,ruling)&&equal(c.council,council));
            decisions++;
          }
        }
        cases.set(c.id,{seq,hash,value:c});
      }
      if(head===file.head){
        const record=cases.get(file.review.id);
        requireEvidence(!matchedAt && record && at<=file.exportedAt);
        const {encoded:_,...redacted}=record.value;
        requireEvidence(equal(redacted,file.review) && equal(file.policy,policies[redacted.policyVersion-1]) && equal(file.advisory,advice));
        matchedAt=seq;
      }
    }
    requireEvidence(matchedAt && meta.head===head && meta.seq===seq && meta.at===at);
    let count=0;
    for(const row of db.prepare("SELECT id,seq,data FROM review_current").iterate()){
      const current=cases.get(String(row.id));
      requireEvidence(current && current.seq===row.seq && typeof row.data==="string" && sha(row.data)===current.hash);
      count++;
    }
    requireEvidence(count===cases.size);
    return {matchedAt,events:seq,decisions,head,authorizesExecution:false as const};
  }catch{throw Error(invalid);}
  finally{db?.close();}
}
