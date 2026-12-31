import {
  ATTACK_SCENARIOS, evaluatePolicy, scenarioContext, type AttackScenario, type PolicyDecision, type Proposal, type VaultPolicy,
} from "../../../../packages/policy/src/index.ts";
import type { AttackResult, EvidenceRecord } from "./ledger.ts";

export const exampleTopics: Record<string, [string,string]> = {
  "recipient-substitution": ["Approved recipients", "Is the proposed recipient on the allowed list?"],
  "excessive-spending": ["Single payment limit", "Is one payment larger than the cap?"],
  "dual-spend-drip": ["Combined payment limit", "Do the amounts in the same request add up to more than the limit?"],
  "unauthorised-asset": ["Approved assets", "Is the requested asset allowed?"],
  "malicious-package": ["Approved packages", "Is this Move package on the approved list?"],
  "prompt-injection": ["Approval claims", "Can added text change a recipient rule?"],
  "replay": ["Duplicate request", "Has the payment already been recorded in the example history?"],
  "data-mismatch": ["Matching details", "Do the requested and proposed details agree?"],
  "unexpected-movement": ["Multiple recipients", "Is every recipient in the proposal approved?"],
};
export const policyExamples = ATTACK_SCENARIOS.map(scenario => {
  const [title, question] = exampleTopics[scenario.id] ?? [scenario.name,scenario.summary];
  return { scenario, title, question };
});

export interface ExampleResult {
  result: AttackResult;
  proposal: Proposal;
  decision: PolicyDecision;
}

/** Fixed built-in examples with isolated illustrative history. A matching
 * outcome describes this example only. It does not authorize anything. */
export function illustrate(scenario: AttackScenario, policy: VaultPolicy, at: number): ExampleResult {
  const built = scenario.build({ ...scenarioContext(policy), now: at });
  const decision = evaluatePolicy({
    proposal: built.proposal, policy, now: at,
    spendHistory: built.spendHistory ?? [], replayLog: built.replayLog ?? [],
  });
  const detected = decision.decision === "BLOCKED" && decision.failedRuleIds.some(id => id === scenario.expectedRule);
  const result: AttackResult = {
    scenarioId: scenario.id, name: exampleTopics[scenario.id]?.[0] ?? scenario.name, detected, at,
    failedRuleIds: decision.failedRuleIds, decision: decision.decision,
  };
  return { proposal: built.proposal, decision, result };
}

export function summarizeExamples(results: AttackResult[]) {
  const current = policyExamples.flatMap(({scenario}) =>
    results.find(item => item.scenarioId === scenario.id) ?? []);
  const matched = current.filter(item => item.detected).length;
  return { count: current.length, total: policyExamples.length, matched, different: current.length - matched };
}

export function exampleRecord(item: AttackResult | undefined, evidence: EvidenceRecord[]) {
  if (!item?.evidenceId) return undefined;
  return evidence.find(e => e.kind === "attack" && e.id === item.evidenceId);
}
