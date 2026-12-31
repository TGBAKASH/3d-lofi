import type { PtbReport, PtbEffects } from "./ptbTypes.ts";
import type { Intent, Rulebook, ExposureRow, Ruling, Observation, Budget } from "./rulebook.ts";
import type { CouncilResult } from "./specialists.ts";
import type { Actor } from "./mandate.ts";
import type { AdviceRecord, Disclosure } from "./reviewAdvice.ts";
export const phases = ["DRAFT","ANALYSING","POLICY_CHECK","SIMULATING","AWAITING_APPROVAL","APPROVED",
  "SIGNED","SUBMITTED","CONFIRMED","FAILED","EXPIRED","CANCELLED"] as const;
export type Phase=typeof phases[number];
export const transitions: Record<Phase, readonly Phase[]> = {
  DRAFT:["ANALYSING","CANCELLED","EXPIRED","FAILED"],
  ANALYSING:["POLICY_CHECK","FAILED","CANCELLED","EXPIRED"],
  POLICY_CHECK:["SIMULATING","FAILED","CANCELLED","EXPIRED"],
  SIMULATING:["AWAITING_APPROVAL","FAILED","CANCELLED","EXPIRED"],
  AWAITING_APPROVAL:["APPROVED","FAILED","CANCELLED","EXPIRED"],
  APPROVED:["SIGNED","FAILED","CANCELLED","EXPIRED"],
  SIGNED:["SUBMITTED","FAILED","EXPIRED"],
  SUBMITTED:["CONFIRMED","FAILED","EXPIRED"],
  CONFIRMED:[],FAILED:[],EXPIRED:[],CANCELLED:[],
};
export const terminal=(phase:Phase)=>transitions[phase].length===0;
export function assertTransition(from:Phase,to:Phase){
  if(!phases.includes(from)||!transitions[from].includes(to)) throw new Error("Invalid payment transition.");
}
export type HistoryEvent={ at:number; phase:Phase; step:string; actor:string; message:string; version:number; policyVersion:number; digest:string|null };
export type QueueProof={ id:string; version:number; mandate:string; expiresAt:number; reviewers:string[] };
export type ReviewCase={
  id:string; key:string; instruction:string; intent:Intent; actor:string; policyVersion:number;
  createdAt:number; updatedAt:number; expiresAt:number; phase:Phase; version:number; timeline:HistoryEvent[];
  observation?:Observation; inspection?:PtbReport; council?:CouncilResult; ruling?:Ruling; queue?:QueueProof;
  simulation?:PtbEffects; simulatedAt?:number; approval?:{ by:string; at:number; digest:string; extra:boolean; version:number };
  handoffAt?:number; declinedAt?:number; signedAt?:number; submittedAt?:number; finality?:PtbEffects; settledAt?:number;
  hold:ExposureRow["status"]; reason:string;
};
export type CaseListEntry=Pick<ReviewCase,"id"|"intent"|"phase"|"updatedAt"|"hold"|"version"|"actor"|"expiresAt">;
export interface Snapshot {
  mode:"local"|"team"; actor:Actor; now:number; policy:Rulebook; history:{at:number;by:string;policy:Rulebook}[];
  cases:CaseListEntry[]; selected?:ReviewCase; selectedPolicy?:Rulebook; budget:Budget;
  health:{storage:"verified"; chain:"unchecked"|"current"|"stale"|"unavailable"; observedAt:number|null};
  digestHead:string; authorizesExecution:false;
  advisory?:AdviceRecord; disclosure?:Disclosure;
}
type Versioned<A extends string,Extra=unknown>={ [K in A]: {action:K;id:string;version:number} & Extra }[A];
export type CaseCommand =
 | { action:"create"; key:string; policy:number; sender:string; instruction:string; reference:string }
 | { action:"rules"; policy:Rulebook; version:number }
 | { action:"select"; id:string }
 | Versioned<"advice",{disclosure:Disclosure; consent:true}>
 | Versioned<"check"|"cancel"|"reconcile">
 | { action:"approve"; id:string; version:number; digest:string; extra:boolean; reviewed:true }
 | Versioned<"wallet"|"reject",{digest:string}>
 | Versioned<"signed"|"submit",{digest:string; signature:string; confirm:true}>;
export const SIMULATION_MS=120_000;
export function exposureOf(x:ReviewCase):ExposureRow {
  return {id:x.id,recipient:x.intent.recipient,amount:x.intent.amount,reference:x.intent.reference,
    status:x.hold,at:x.settledAt??x.createdAt,expiresAt:x.expiresAt,digest:x.inspection?.digest??null};
}
