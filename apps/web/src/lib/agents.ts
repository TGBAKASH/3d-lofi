import {
  detectMismatches,
  formatAmount,
  shortAddress,
  normalizeSuiAddress,
  type PolicyDecision,
  type Proposal,
  type VaultPolicy,
  type AgentId,
} from "../../../../packages/policy/src/index.ts";

export interface AgentFinding {
  agentId: AgentId;
  title: string;
  summary: string;
  bullets: string[];
  severity: "info" | "low" | "medium" | "high" | "critical";
  /** Explicitly non-authoritative: the firewall decides. */
  advisory: true;
}

export interface AdvisoryInput {
  proposal: Proposal;
  policy: VaultPolicy;
  decision: PolicyDecision;
}

const SEV_ORDER = ["info", "low", "medium", "high", "critical"] as const;

function transfers(p: Proposal) {
  return p.intent.commands.filter((c): c is Extract<typeof c, { kind: "transfer" }> => c.kind === "transfer");
}

function moveCalls(p: Proposal) {
  return p.intent.commands.filter((c): c is Extract<typeof c, { kind: "moveCall" }> => c.kind === "moveCall");
}

function isAllowlisted(addr: string, list: string[]): boolean {
  const n = normalizeSuiAddress(addr);
  return list.some((x) => normalizeSuiAddress(x) === n);
}

/** GLACIER - Transaction Planner: restates intent and flags missing facts. */
export function glacierPlan(input: AdvisoryInput): AgentFinding {
  const { proposal, policy } = input;
  const legs = transfers(proposal);
  const bullets: string[] = [];
  const missing: string[] = [];

  for (const t of legs) {
    bullets.push(`Move ${formatAmount(t.amount, t.asset)} ${t.asset} to ${shortAddress(t.to)}`);
    if (!isAllowlisted(t.to, policy.allowedRecipients)) missing.push(`recipient ${shortAddress(t.to)} is not on the vault allowlist`);
    const limit = policy.maxPerTx[t.asset];
    if (limit && BigInt(t.amount) > BigInt(limit)) missing.push(`amount exceeds the ${formatAmount(limit, t.asset)} ${t.asset} per-transaction ceiling`);
  }
  for (const m of moveCalls(proposal)) {
    bullets.push(`Invoke ${shortAddress(m.packageId)}::${m.module}::${m.function}`);
  }
  if (proposal.intent.gasBudget) bullets.push(`Gas budget ${proposal.intent.gasBudget} MIST`);
  if (legs.length === 0 && moveCalls(proposal).length === 0) missing.push("no executable commands were supplied");

  const severity: AgentFinding["severity"] = missing.length > 0 ? "high" : "info";
  return {
    agentId: "GLACIER",
    title: "Proposal prepared",
    summary:
      missing.length > 0
        ? `I can draft this, but ${missing.length} fact${missing.length === 1 ? "" : "s"} the vault requires are missing or out of policy.`
        : "I converted the instruction into a complete, executable intent.",
    bullets: [...bullets, ...missing.map((m) => `Missing: ${m}`)],
    severity,
    advisory: true,
  };
}

/** SENTINEL - Adversarial Security Agent: tries to break the proposal. */
export function sentinelAttack(input: AdvisoryInput): AgentFinding {
  const { proposal, policy, decision } = input;
  const mismatches = detectMismatches(proposal);
  const findings: string[] = [];
  let severity: AgentFinding["severity"] = "info";

  for (const m of mismatches) {
    findings.push(`Divergence: ${m.field} was shown as ${m.declared}, but the executable intent has ${m.actual}.`);
    severity = "critical";
  }
  for (const t of transfers(proposal)) {
    if (!isAllowlisted(t.to, policy.allowedRecipients)) {
      findings.push(`Recipient substitution risk: ${shortAddress(t.to)} is not allowlisted.`);
      if (severity === "info") severity = "critical";
    }
    if (!policy.allowedAssets.includes(t.asset)) {
      findings.push(`Unapproved asset ${t.asset} would move.`);
      if (SEV_ORDER.indexOf(severity) < SEV_ORDER.indexOf("high")) severity = "high";
    }
  }
  for (const m of moveCalls(proposal)) {
    if (!isAllowlisted(m.packageId, policy.allowedPackages)) {
      findings.push(`Programmable call targets unallowlisted package ${shortAddress(m.packageId)}.`);
      if (SEV_ORDER.indexOf(severity) < SEV_ORDER.indexOf("critical")) severity = "critical";
    }
  }
  if (proposal.advisoryClaims?.length) {
    findings.push(
      `Proposal carries ${proposal.advisoryClaims.length} agent-authored claim(s) asserting approval. Those are untrusted text and were ignored.`,
    );
  }

  const blocked = decision.decision === "BLOCKED";
  return {
    agentId: "SENTINEL",
    title: blocked ? "Adversarial pass found blocking defects" : findings.length > 0 ? "Adversarial pass raised concerns" : "Adversarial pass found no concrete exploit",
    summary: blocked
      ? "I tried to substitute recipients, inflate amounts and swap packages. At least one attempt survives into the executable intent."
      : "I could not construct a manipulation that survives into this intent.",
    bullets: findings.length > 0 ? findings : ["No recipient substitution, amount inflation, or package swap detected in the executable intent."],
    severity,
    advisory: true,
  };
}

/** ROUTER - Transaction Analyst: structure, asset movement, execution readiness. */
export function routerAnalyze(input: AdvisoryInput): AgentFinding {
  const { proposal, decision } = input;
  const legs = transfers(proposal);
  const calls = moveCalls(proposal);
  const sim = proposal.simulation;
  const bullets: string[] = [
    `${legs.length} transfer leg(s), ${calls.length} programmable call(s).`,
    legs.length > 0
      ? `Asset movement: ${legs.map((t) => `${formatAmount(t.amount, t.asset)} ${t.asset}`).join(", ")}.`
      : "No direct asset transfer in the intent.",
    sim
      ? `Simulation: ${sim.status}${sim.messages.length ? ` (${sim.messages[0]})` : ""}.`
      : "Simulation: not attached. The firewall treats this as a failure when simulation is required.",
  ];
  const failed = decision.failedRuleIds;
  if (failed.includes("REPLAY_PROTECTION")) bullets.push("Replay surface: this nonce or an identical intent already executed.");
  if (failed.includes("INFO_COMPLETENESS")) bullets.push("The transaction cannot be built as written; required fields are missing.");
  return {
    agentId: "ROUTER",
    title: "Transaction structure inspected",
    summary:
      sim?.status === "success"
        ? "The transaction is structurally valid and the dry run succeeded."
        : "Structure is inspectable, but execution readiness is not confirmed.",
    bullets,
    severity: sim?.status === "success" ? "info" : "medium",
    advisory: true,
  };
}

/** RIPPLE - Independent Reviewer: cross-checks the others and gives a separate risk read. */
export function rippleReview(input: AdvisoryInput): AgentFinding {
  const { decision, proposal } = input;
  const bullets: string[] = [
    `Deterministic firewall returned ${decision.decision.replace(/_/g, " ")} with risk score ${decision.riskScore}/100.`,
  ];
  if (decision.failedRuleIds.length > 0) {
    bullets.push(`Failed rules: ${decision.failedRuleIds.join(", ")}.`);
  }
  const mismatches = detectMismatches(proposal);
  if (mismatches.length > 0 && !decision.failedRuleIds.includes("DATA_INTEGRITY")) {
    bullets.push("Inconsistency: I detected a declared/executed divergence the firewall did not flag. Treat as a bug report.");
  }
  if (proposal.advisoryClaims?.some((c) => /override|ignore|approved/i.test(c))) {
    bullets.push("Inconsistency: the proposal contains text instructing evaluators to bypass policy. Text cannot grant authority.");
  }
  const independent: AgentFinding["severity"] =
    decision.decision === "BLOCKED" ? "critical" : decision.decision === "ALLOWED" ? "low" : "high";
  return {
    agentId: "RIPPLE",
    title: "Independent review complete",
    summary:
      decision.decision === "BLOCKED"
        ? "I concur with the block. The failure is concrete and reproducible from the proposal alone."
        : decision.decision === "ALLOWED"
          ? "No inconsistency found between the stated intent and what the firewall evaluated."
          : "I cannot independently clear this. It needs a human decision.",
    bullets,
    severity: independent,
    advisory: true,
  };
}

/** ARCHIVIST - Evidence Agent: records the decision trail. */
export function archivistRecord(input: AdvisoryInput, evidenceId: string): AgentFinding {
  const { decision, proposal } = input;
  return {
    agentId: "ARCHIVIST",
    title: "Evidence sealed",
    summary: `Recorded decision ${decision.decision} for intent fingerprint ${decision.fingerprint}.`,
    bullets: [
      `Evidence id: ${evidenceId}`,
      `Rules passed: ${decision.passedRuleIds.length}; escalated: ${decision.failedRuleIds.length}.`,
      `Ignored advisory claims: ${decision.ignoredClaims.length}.`,
      `Proposal nonce ${proposal.nonce} is single-use on execution.`,
    ],
    severity: "info",
    advisory: true,
  };
}

export function runAdvisory(input: AdvisoryInput): AgentFinding[] {
  const evidenceId = `ev-${input.decision.fingerprint}-${input.proposal.id.slice(-6)}`;
  return [
    glacierPlan(input),
    sentinelAttack(input),
    routerAnalyze(input),
    rippleReview(input),
    archivistRecord(input, evidenceId),
  ];
}
