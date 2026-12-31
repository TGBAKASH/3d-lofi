import type { AgentId, PolicyDecision, RuleId, RuleResult, RuleStatus } from "../../../../packages/policy/src/index.ts";
import { team } from "../lib/team.ts";

/** The local engine makes one decision. The five guardians are views of
 * that decision, never votes or a second assessment. Keep every rule in
 * exactly one view and require an explicit place for any new rule. */
const speaker: Record<RuleId, AgentId> = {
  AGENT_STATUS: "GLACIER", AGENT_SCOPE: "GLACIER", INFO_COMPLETENESS: "GLACIER",
  DATA_INTEGRITY: "SENTINEL", RECIPIENT_ALLOWLIST: "SENTINEL",
  ASSET_ALLOWLIST: "ROUTER", PACKAGE_ALLOWLIST: "ROUTER", SIMULATION: "ROUTER",
  EMERGENCY_PAUSE: "RIPPLE", PER_TX_LIMIT: "RIPPLE", DAILY_LIMIT: "RIPPLE", HUMAN_APPROVAL: "RIPPLE",
  REPLAY_PROTECTION: "ARCHIVIST",
};

export const topics: Record<AgentId, string> = {
  GLACIER: "Request", SENTINEL: "Recipient", ROUTER: "Route", RIPPLE: "Limits", ARCHIVIST: "Replay",
};

export const statusName: Record<RuleStatus, string> = {
  fail: "Failed", warn: "Notice", pass: "Passed", skip: "Skipped",
};
const order: Record<RuleStatus, number> = { fail:0, warn:1, pass:2, skip:3 };

// Rotate the existing previous / next sequence to put the lead in the
// middle. Keyboard order matches the physical instrument from left to right.
export const seats = [...team.slice(-2), ...team.slice(0,-2)].map(([id]) => id);

export function councilChecks(decision: PolicyDecision, agent: AgentId): RuleResult[] {
  return decision.ruleResults.filter(check => speaker[check.id] === agent)
    .sort((a,b) => order[a.status] - order[b.status]);
}

/** Missing, repeated or unrecognised checks cannot imply a clean result. */
export function completeCouncilChecks(checks:RuleResult[],agent:AgentId) {
  const expected=Object.entries(speaker).filter(([,owner])=>owner===agent);
  return expected.length===checks.length && expected.every(([id])=>checks.some(c=>c.id===id));
}

/** Compact encoding for a texture dependency. No addresses or other
 * request data ever need to be drawn on the seals. */
export function sealMarks(decision: PolicyDecision | undefined, agent: AgentId) {
  return decision ? councilChecks(decision,agent).map(r => r.status).join(" ") : "";
}

export function stepSeat(index: number, delta:number): AgentId {
  return seats[(index+delta+seats.length)%seats.length]!;
}
