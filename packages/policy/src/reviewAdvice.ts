import type { AgentId } from "./types.ts";
import type { ReviewCase } from "./lifecycle.ts";
import type { RuleMark } from "./rulebook.ts";

/** The optional model can select a follow-up question and order the five
 * reviews. Its vocabulary is closed and the controller supplies every fact.
 * No payment arguments, personal text, references or provider metadata. */
export const questions = {
  DESTINATION: "Compare the full destination with a trusted address for the intended recipient.",
  PRECISION: "Check the amount in base units and the selected token's decimal precision.",
  ENVIRONMENT: "Confirm the requested network and operation before continuing.",
  INSTRUCTIONS: "Trace the split result into the transfer. Look for any additional commands.",
  PROGRAMS: "Inspect every package and Move call. A direct payment needs neither.",
  OWNERSHIP: "Check who owns the new coin and which gas coins change or disappear.",
  RESTRICTIONS: "Compare recipient permissions, denylist entries and the current rulebook revision.",
  LIMITS: "Review the individual, daily and rolling limits, including outstanding holds.",
  CONSENT: "Check the combined recipient exposure and any additional approval requirement.",
  FEES: "Compare the estimated net fee with the gas cap and leave room for the full budget.",
  BALANCE: "Confirm the owned coin balance covers principal and maximum gas together.",
  CONCENTRATION: "Review the share of owned SUI committed to this recipient.",
  REUSE: "Check the reference, transaction digest and earlier payments before retrying.",
  FRESHNESS: "Verify the chain, checkpoint and epoch again before using a wallet.",
  AGREEMENT: "Resolve missing evidence and conflicting findings before relying on this review.",
} as const;
export type Topic = keyof typeof questions;
export const topics = {
  GLACIER:["DESTINATION","PRECISION","ENVIRONMENT"],
  ROUTER:["INSTRUCTIONS","PROGRAMS","OWNERSHIP"],
  SENTINEL:["RESTRICTIONS","LIMITS","CONSENT"],
  RIPPLE:["FEES","BALANCE","CONCENTRATION"],
  ARCHIVIST:["REUSE","FRESHNESS","AGREEMENT"],
} as const satisfies Record<AgentId,readonly Topic[]>;
const roles=Object.keys(topics) as AgentId[];
export type Priority = "stop"|"unknown"|"attention"|"check";
export type AdviceFact = { topic:Topic; priority:Priority };
export type Focus = AdviceFact & { role:AgentId };
export type Brief = { version:1; evidence:Record<AgentId,AdviceFact[]> };
export type RoleBrief = {
  version:2; role:AgentId; evidence:AdviceFact[]; checks:{id:string;mark:RuleMark}[];
};
export type Disclosure = { origin:string; model:string; summary:Brief; separate?:RoleBrief[] };
export type AdviceRecord = {
  id:string; version:number; phase:ReviewCase["phase"]; actor:string; requestedAt:number; disclosure:Disclosure;
} & ({ status:"requested" }|{ status:"rejected"|"unavailable"|"outdated"; at:number }|
  { status:"reviewed"; at:number; focus:Focus[]; followUps?:Focus[] }) & {calls?:number};
export const urgency:Record<Priority,number>={stop:3,unknown:2,attention:1,check:0};
const rating:Record<RuleMark,Priority>={pass:"check",review:"attention",missing:"unknown",fail:"stop"};
const worst=(...checks:Priority[])=>checks.reduce((a,b)=>urgency[a]>=urgency[b]?a:b,"check" as Priority);

export function advisoryBrief(c:ReviewCase):Brief {
  const rule=(...ids:string[])=>worst(...ids.map(id=>{
    const row=c.ruling?.rules.find(r=>r.id===id);
    return row?rating[row.mark]:"unknown";
  }));
  const facts=(role:AgentId,values:[Priority,Priority,Priority])=>topics[role].map((topic,i)=>({topic,priority:values[i]!}));
  const sim=c.simulation, share=c.council?.exposure?.shareBps;
  const agreement=c.council?.findings.find(f=>f.role==="ARCHIVIST")?.signal;
  const compared:Priority=!sim?"unknown":!sim.verified||!sim.ok?"stop":"check";
  return {version:1,evidence:{
    GLACIER:facts("GLACIER",[rule("RECIPIENT","PERMISSION"),rule("ASSET"),rule("NETWORK","OPERATION")]),
    ROUTER:facts("ROUTER",[rule("BYTES"),rule("PACKAGES"),compared]),
    SENTINEL:facts("SENTINEL",[rule("VERSION","PAUSE","VALIDITY","PERMISSION","DENYLIST"),
      rule("PER_TRANSFER","DAILY","ROLLING","FREQUENCY"),rule("THRESHOLD")]),
    RIPPLE:facts("RIPPLE",[worst(rule("GAS"),sim?.fee==null?"unknown":"check"),rule("BALANCE"),
      share==null?"unknown":share>=5000||c.council?.exposure?.large?"attention":"check"]),
    ARCHIVIST:facts("ARCHIVIST",[rule("REFERENCE","DUPLICATE","REPLAY"),rule("CHAIN"),
      agreement==="blocked"||c.council?.disagreements.length||c.finality&&!c.finality.ok?"stop":
      agreement==="clear"?"check":agreement==="attention"?"attention":"unknown"]),
  }};
}

// The only transmitted rule names are constants defined here, even if the
// stored review contains extra fields. No human text or on-chain labels.
const shareable={
  GLACIER:["RECIPIENT","PERMISSION","ASSET","NETWORK","OPERATION"],
  ROUTER:["BYTES","PACKAGES"],
  SENTINEL:["VERSION","PAUSE","VALIDITY","DENYLIST","PERMISSION","PER_TRANSFER","DAILY","ROLLING","FREQUENCY","THRESHOLD"],
  RIPPLE:["BALANCE","GAS","PER_TRANSFER","DAILY","ROLLING","THRESHOLD"],
  ARCHIVIST:["REFERENCE","DUPLICATE","REPLAY","CHAIN","RESERVATION"],
} as const satisfies Record<AgentId,readonly string[]>;

/** A fresh deterministic disclosure enables exact consent for five separate
 * contexts. No replies from earlier models enter any other prompt. */
export function separateDisclosure(base:Disclosure,c:ReviewCase):Disclosure {
  const summary=advisoryBrief(c);
  return {origin:base.origin,model:base.model,summary,separate:roles.map(role=>({
    version:2 as const,role,evidence:summary.evidence[role],
    checks:shareable[role].flatMap(id=>{
      const r=c.ruling?.rules.find(v=>v.id===id);
      return r&&Object.hasOwn(rating,r.mark)?[{id,mark:r.mark}]:[];
    }),
  }))};
}

/** A specialist chooses the two most important distinct questions, with
 * freedom only among equally supported alternatives. The controller always
 * recomputes severity from evidence and supplies every displayed word. */
export function checkRole(raw:unknown,brief:RoleBrief):{focus:Focus;followUp:Focus}|undefined {
  if(!raw || typeof raw!=="object" || Array.isArray(raw) || Object.keys(raw).length!==4 ||
    !["role","topic","priority","followUp"].every(k=>Object.hasOwn(raw,k)))return;
  const a=raw as Focus & {followUp:Topic};
  if(a.role!==brief.role || a.followUp===a.topic)return;
  const best=brief.evidence.find(f=>f.topic===a.topic && f.priority===a.priority);
  const remaining=brief.evidence.filter(f=>f.topic!==a.topic);
  const other=remaining.find(f=>f.topic===a.followUp);
  if(!best||!other||best.priority!==worst(...brief.evidence.map(f=>f.priority))||
    other.priority!==worst(...remaining.map(f=>f.priority)))return;
  return {focus:{role:a.role,...best},followUp:{role:a.role,...other}};
}

export function validateFollowUps(briefs:RoleBrief[],focus:Focus[],followUps?:Focus[]){
  if(!Array.isArray(followUps)||followUps.length!==5||briefs.length!==5)return false;
  return focus.every((f,index)=>{
    const brief=briefs.find(v=>v.role===f.role),follow=followUps[index];
    if(!brief||!follow||Object.keys(follow).length!==3)return false;
    const checked=checkRole({...f,followUp:follow.topic},brief);
    return !!checked&&follow.role===f.role&&checked.followUp.priority===follow.priority;
  });
}

/** Reject unsupported assertions, extra fields, omissions, downgrades and any
 * response that buries more serious evidence behind a routine question. */
export function checkFocus(raw:unknown,brief:Brief):Focus[]|undefined {
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).length!==1||!Object.hasOwn(raw,"focus"))return;
  const items=(raw as {focus:unknown}).focus;
  if(!Array.isArray(items)||items.length!==roles.length)return;
  const found=new Set<AgentId>();
  const result:Focus[]=[];
  let previous=Infinity;
  for(const item of items){
    if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).length!==3||
      !["role","topic","priority"].every(key=>Object.hasOwn(item,key)))return;
    const {role,topic,priority}=item as Focus;
    if(!roles.includes(role)||found.has(role))return;
    const facts=brief.evidence[role];
    const verified=facts.find(r=>r.topic===topic&&r.priority===priority);
    if(!verified||priority!==worst(...facts.map(f=>f.priority))||urgency[priority]>previous)return;
    found.add(role);
    result.push({role,...verified});previous=urgency[priority];
  }
  return result;
}
