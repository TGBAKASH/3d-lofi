import { formatAmount } from "../../../../packages/policy/src/amounts.ts";
import { terminal, type ReviewCase, type Snapshot } from "../../../../packages/policy/src/lifecycle.ts";
import type { WorldReview } from "./store.ts";

/** The scene carries a small, read-only snapshot. It has no bytes, signatures,
 * operator tokens or callbacks and cannot start a wallet prompt. */
export function verifiedScene(c:ReviewCase,view:Pick<Snapshot,"now"|"mode"|"policy"|"budget">,at=Date.now()):WorldReview {
  const findings:WorldReview["findings"]={};
  const notes:NonNullable<WorldReview["notes"]>={};
  for(const f of c.council?.findings??[]){
    findings[f.role]=f.signal;
    notes[f.role]={title:f.title,summary:f.summary};
  }
  if(c.phase==="ANALYSING")findings.GLACIER="active";
  if(c.phase==="POLICY_CHECK")findings.SENTINEL="active";
  if(c.phase==="SIMULATING")findings.ARCHIVIST="active";
  if(c.phase==="FAILED"&&c.simulation?.ok===false || c.finality && !c.finality.ok){
    findings.ARCHIVIST="blocked";
    notes.ARCHIVIST={title:"Independent verifier",summary:c.finality?.issues[0]?.message??c.simulation?.issues[0]?.message??c.reason};
  }
  const exposure=c.hold==="held"?"Reserved":c.hold==="pending"?"Pending":c.hold==="settled"?"Settled":"No active hold";
  const cap=BigInt(view.policy.daily)<BigInt(view.policy.rolling)?BigInt(view.policy.daily):BigInt(view.policy.rolling);
  const availableFraction=cap>0n?Number(BigInt(view.budget.available)*1_000_000n/cap)/1_000_000:0;
  return {phase:c.phase,label:c.intent.reference,findings,notes,id:c.id,version:c.version,source:view.mode,reason:c.reason,
    policyVersion:c.policyVersion,observedAt:view.now,refreshBy:terminal(c.phase)?undefined:at+Math.min(90_000, Math.max(0,c.expiresAt-view.now)),
    pause:view.policy.paused,amount:formatAmount(c.intent.amount,c.intent.asset)+" "+c.intent.asset,exposure,
    available:formatAmount(view.budget.available,"SUI")+" SUI",fee:c.simulation?.fee?formatAmount(c.simulation.fee,"SUI")+" SUI":undefined,
    timeline:c.timeline.map(e=>({phase:e.phase,message:e.message,at:e.at})),
    availableFraction,changed:c.finality?.matchesSimulation===false && c.finality.status==="success",
    declined:!!c.declinedAt && c.hold==="pending",
  };
}
export function sceneExpired(snapshot:WorldReview,now:number){
  return snapshot.refreshBy!==undefined && now>=snapshot.refreshBy;
}
