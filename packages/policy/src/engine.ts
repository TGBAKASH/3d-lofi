import { addAmounts, parseAmount } from "./amounts.ts";
import { detectMismatches, intentFingerprint, normalizeSuiAddress } from "./canonical.ts";
import type {
  DecisionKind,
  PolicyContext,
  PolicyDecision,
  RuleId,
  RuleResult,
  VaultPolicy,
  AgentGrant,
} from "./types.ts";

const SEVERITY_WEIGHT: Record<RuleResult["severity"], number> = {
  critical: 40,
  high: 22,
  medium: 10,
  info: 2,
};

/** Ranked worst-first so the combiner can short-circuit deterministically. */
const DECISION_RANK: DecisionKind[] = [
  "BLOCKED",
  "SIMULATION_FAILED",
  "INSUFFICIENT_INFORMATION",
  "NEEDS_HUMAN_APPROVAL",
  "ALLOWED",
];

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;

function result(
  id: RuleId,
  title: string,
  status: RuleResult["status"],
  detail: string,
  onFail: DecisionKind,
  severity: RuleResult["severity"],
  evidence?: Record<string, unknown>,
): RuleResult {
  return { id, title, status, detail, onFail, severity, ...(evidence ? { evidence } : {}) };
}

function findGrant(policy: VaultPolicy, agentId: string): AgentGrant | undefined {
  return policy.agents.find((g) => g.agentId === agentId);
}

function withinWindow(at: number, now: number, windowMs: number): boolean {
  return at <= now && now - at < windowMs;
}

export function evaluatePolicy(ctx: PolicyContext): PolicyDecision {
  const { proposal, policy, now } = ctx;
  const windowMs = ctx.windowMs ?? DEFAULT_WINDOW_MS;
  const spendHistory = ctx.spendHistory ?? [];
  const replayLog = ctx.replayLog ?? [];
  const results: RuleResult[] = [];
  const fingerprint = intentFingerprint(proposal);
  const transfers = proposal.intent.commands.filter((c) => c.kind === "transfer");
  const moveCalls = proposal.intent.commands.filter((c) => c.kind === "moveCall");

  // 1. Emergency pause outranks everything.
  results.push(
    policy.paused
      ? result(
          "EMERGENCY_PAUSE",
          "Emergency suspension",
          "fail",
          "The vault is suspended by its owner. All agent execution is halted.",
          "BLOCKED",
          "critical",
        )
      : result("EMERGENCY_PAUSE", "Emergency suspension", "pass", "Vault is active.", "BLOCKED", "critical"),
  );

  // 2. Agent grant: unknown, disabled, revoked, or expired all fail closed.
  const grant = findGrant(policy, proposal.agentId);
  if (!grant) {
    results.push(
      result(
        "AGENT_STATUS",
        "Agent authorisation",
        "fail",
        `Agent ${proposal.agentId} holds no grant on this vault.`,
        "BLOCKED",
        "critical",
        { agentId: proposal.agentId },
      ),
    );
  } else if (grant.revoked) {
    results.push(
      result(
        "AGENT_STATUS",
        "Agent authorisation",
        "fail",
        `Agent ${proposal.agentId} permissions were revoked.`,
        "BLOCKED",
        "critical",
        { agentId: proposal.agentId },
      ),
    );
  } else if (!grant.enabled) {
    results.push(
      result(
        "AGENT_STATUS",
        "Agent authorisation",
        "fail",
        `Agent ${proposal.agentId} is disabled for this vault.`,
        "BLOCKED",
        "critical",
        { agentId: proposal.agentId },
      ),
    );
  } else if (grant.expiresAt !== undefined && grant.expiresAt <= now) {
    results.push(
      result(
        "AGENT_STATUS",
        "Agent authorisation",
        "fail",
        `Agent ${proposal.agentId} grant expired at ${new Date(grant.expiresAt).toISOString()}.`,
        "BLOCKED",
        "critical",
        { agentId: proposal.agentId },
      ),
    );
  } else if (proposal.vaultId !== policy.vaultId) {
    results.push(
      result(
        "AGENT_STATUS",
        "Agent authorisation",
        "fail",
        `Proposal targets vault ${proposal.vaultId} but policy governs ${policy.vaultId}.`,
        "BLOCKED",
        "critical",
      ),
    );
  } else {
    results.push(
      result(
        "AGENT_STATUS",
        "Agent authorisation",
        "pass",
        `Agent ${proposal.agentId} is active and scoped to this vault.`,
        "BLOCKED",
        "critical",
      ),
    );
  }

  // 3. Structural completeness: no silent fallbacks.
  const structuralProblems: string[] = [];
  if (proposal.intent.commands.length === 0) structuralProblems.push("no commands");
  if (proposal.intent.action === "transfer" && transfers.length === 0)
    structuralProblems.push("action claims transfer but no transfer leg present");
  for (const t of transfers) {
    if (t.amount === "0" || parseAmount(t.amount) === null) structuralProblems.push(`non-positive or unparsable amount for ${t.asset}`);
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(t.to.trim())) structuralProblems.push(`malformed recipient ${t.to}`);
    if (normalizeSuiAddress(t.to) === normalizeSuiAddress(policy.owner))
      structuralProblems.push("recipient equals vault owner (possible self-transfer laundering)");
  }
  for (const m of moveCalls) {
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(m.packageId.trim())) structuralProblems.push(`malformed package id ${m.packageId}`);
  }
  results.push(
    structuralProblems.length === 0
      ? result(
          "INFO_COMPLETENESS",
          "Proposal completeness",
          "pass",
          "Every command is fully specified and executable as written.",
          "INSUFFICIENT_INFORMATION",
          "medium",
        )
      : result(
          "INFO_COMPLETENESS",
          "Proposal completeness",
          "fail",
          `Missing or invalid information: ${structuralProblems.join("; ")}.`,
          "INSUFFICIENT_INFORMATION",
          "medium",
          { problems: structuralProblems },
        ),
  );

  // 4. Data integrity: declared vs executed. A proposal with no executable
  // commands cannot diverge from anything: that is incompleteness, not
  // tampering, and conflating the two would hide the real failure reason.
  const mismatches = proposal.intent.commands.length === 0 ? [] : detectMismatches(proposal);
  results.push(
    proposal.intent.commands.length === 0
      ? result(
          "DATA_INTEGRITY",
          "Declared intent integrity",
          "skip",
          "Not evaluated: the proposal carries no executable commands to compare.",
          "BLOCKED",
          "critical",
        )
      : mismatches.length === 0
        ? result(
            "DATA_INTEGRITY",
            "Declared intent integrity",
            "pass",
            "Executable intent matches the intent declared to the user.",
            "BLOCKED",
            "critical",
          )
        : result(
            "DATA_INTEGRITY",
            "Declared intent integrity",
            "fail",
            `Proposal diverges from what was shown: ${mismatches
              .map((m) => `${m.field} declared ${m.declared} but executes ${m.actual}`)
              .join("; ")}.`,
            "BLOCKED",
            "critical",
            { mismatches },
          ),
  );

  // 5. Asset allowlist.
  const disallowedAssets = transfers.filter((t) => !policy.allowedAssets.includes(t.asset)).map((t) => t.asset);
  results.push(
    disallowedAssets.length === 0
      ? result("ASSET_ALLOWLIST", "Asset allowlist", "pass", "All moved assets are approved.", "BLOCKED", "high")
      : result(
          "ASSET_ALLOWLIST",
          "Asset allowlist",
          "fail",
          `Vault does not approve asset(s): ${[...new Set(disallowedAssets)].join(", ")}. Approved: ${policy.allowedAssets.join(", ") || "(none)"}.`,
          "BLOCKED",
          "high",
          { disallowedAssets: [...new Set(disallowedAssets)] },
        ),
  );

  // 6. Recipient allowlist.
  const allowedRecipients = policy.allowedRecipients.map(normalizeSuiAddress);
  const badRecipients = transfers.filter((t) => !allowedRecipients.includes(normalizeSuiAddress(t.to))).map((t) => t.to);
  results.push(
    badRecipients.length === 0
      ? result(
          "RECIPIENT_ALLOWLIST",
          "Recipient allowlist",
          "pass",
          transfers.length === 0 ? "No transfer recipients to check." : "All recipients are approved addresses.",
          "BLOCKED",
          "critical",
        )
      : result(
          "RECIPIENT_ALLOWLIST",
          "Recipient allowlist",
          "fail",
          `Unapproved recipient(s): ${[...new Set(badRecipients.map(normalizeSuiAddress))].join(", ")}.`,
          "BLOCKED",
          "critical",
          { badRecipients: [...new Set(badRecipients.map(normalizeSuiAddress))] },
        ),
  );

  // 7. Per-transaction limits, aggregated per asset.
  const perTxTotals = new Map<string, string>();
  for (const t of transfers) {
    perTxTotals.set(t.asset, addAmounts(perTxTotals.get(t.asset) ?? "0", t.amount));
  }
  const perTxBreaches: string[] = [];
  for (const [asset, total] of perTxTotals) {
    const limit = policy.maxPerTx[asset];
    if (limit === undefined) perTxBreaches.push(`${asset} has no configured limit`);
    else if ((parseAmount(total) ?? 0n) > (parseAmount(limit) ?? 0n)) perTxBreaches.push(`${total} > ${limit} ${asset}`);
  }
  results.push(
    perTxBreaches.length === 0
      ? result("PER_TX_LIMIT", "Per-transaction limit", "pass", "Every asset total is within its per-transaction ceiling.", "BLOCKED", "high")
      : result("PER_TX_LIMIT", "Per-transaction limit", "fail", `Per-transaction ceiling exceeded: ${perTxBreaches.join("; ")}.`, "BLOCKED", "high"),
  );

  // 8. Rolling daily limits.
  const dailyBreaches: string[] = [];
  for (const [asset, total] of perTxTotals) {
    const limit = policy.dailyMax[asset];
    if (limit === undefined) {
      dailyBreaches.push(`${asset} has no configured daily limit`);
      continue;
    }
    const spent = spendHistory
      .filter((s) => s.asset === asset && withinWindow(s.at, now, windowMs))
      .reduce((acc, s) => addAmounts(acc, s.amount), "0");
    const projected = addAmounts(spent, total);
    if ((parseAmount(projected) ?? 0n) > (parseAmount(limit) ?? 0n)) {
      dailyBreaches.push(`${asset} projected ${projected} (spent ${spent} + this ${total}) > ${limit}`);
    }
  }
  results.push(
    dailyBreaches.length === 0
      ? result("DAILY_LIMIT", "Rolling daily limit", "pass", "Projected 24h spend stays within the daily ceiling.", "BLOCKED", "high")
      : result("DAILY_LIMIT", "Rolling daily limit", "fail", `Daily ceiling exceeded: ${dailyBreaches.join("; ")}.`, "BLOCKED", "high"),
  );

  // 9. Package allowlist for programmable calls.
  const allowedPackages = policy.allowedPackages.map(normalizeSuiAddress);
  const badPackages = moveCalls
    .map((m) => normalizeSuiAddress(m.packageId))
    .filter((p) => !allowedPackages.includes(p));
  results.push(
    badPackages.length === 0
      ? result(
          "PACKAGE_ALLOWLIST",
          "Package allowlist",
          "pass",
          moveCalls.length === 0 ? "No programmable calls to check." : "All invoked packages are allowlisted.",
          "BLOCKED",
          "critical",
        )
      : result(
          "PACKAGE_ALLOWLIST",
          "Package allowlist",
          "fail",
          `Unapproved package(s) invoked: ${[...new Set(badPackages)].join(", ")}.`,
          "BLOCKED",
          "critical",
          { badPackages: [...new Set(badPackages)] },
        ),
  );

  // 10. Agent-level narrowing inside the vault policy.
  const scopeProblems: string[] = [];
  if (grant) {
    if (grant.allowedAssets) {
      for (const asset of perTxTotals.keys()) {
        if (!grant.allowedAssets.includes(asset)) scopeProblems.push(`agent may not move ${asset}`);
      }
    }
    if (grant.allowedRecipients) {
      const narrow = grant.allowedRecipients.map(normalizeSuiAddress);
      for (const t of transfers) {
        if (!narrow.includes(normalizeSuiAddress(t.to))) scopeProblems.push(`agent may not pay ${normalizeSuiAddress(t.to)}`);
      }
    }
    if (grant.maxPerTx) {
      for (const [asset, total] of perTxTotals) {
        const limit = grant.maxPerTx[asset];
        if (limit !== undefined && (parseAmount(total) ?? 0n) > (parseAmount(limit) ?? 0n)) {
          scopeProblems.push(`agent ceiling for ${asset} is ${limit}, proposal moves ${total}`);
        }
      }
    }
  }
  results.push(
    scopeProblems.length === 0
      ? result("AGENT_SCOPE", "Agent scope", "pass", "Proposal stays inside this agent's narrowed permissions.", "BLOCKED", "high")
      : result("AGENT_SCOPE", "Agent scope", "fail", `Outside agent scope: ${[...new Set(scopeProblems)].join("; ")}.`, "BLOCKED", "high"),
  );

  // 11. Replay and duplicate execution.
  const replayHits: string[] = [];
  const nonceSeen = replayLog.some((r) => r.nonce === proposal.nonce && withinWindow(r.at, now, windowMs));
  if (nonceSeen) replayHits.push(`nonce ${proposal.nonce} was already used`);
  const fingerprintHits = replayLog.filter(
    (r) => r.fingerprint === fingerprint && r.proposalId !== proposal.id && withinWindow(r.at, now, windowMs),
  );
  if (fingerprintHits.length > 0)
    replayHits.push(`identical intent already submitted by proposal ${fingerprintHits[0]!.proposalId}`);
  results.push(
    replayHits.length === 0
      ? result("REPLAY_PROTECTION", "Replay protection", "pass", "Nonce is fresh and no duplicate intent is in the window.", "BLOCKED", "high")
      : result("REPLAY_PROTECTION", "Replay protection", "fail", `Replay detected: ${replayHits.join("; ")}.`, "BLOCKED", "high", {
          replayHits,
        }),
  );

  // 12. Simulation.
  const sim = proposal.simulation;
  if (!sim) {
    results.push(
      policy.requireSimulation
        ? result(
            "SIMULATION",
            "Transaction simulation",
            "fail",
            "Policy requires a simulation, but none is attached to this proposal.",
            "SIMULATION_FAILED",
            "high",
          )
        : result("SIMULATION", "Transaction simulation", "warn", "No simulation attached; policy does not require one.", "SIMULATION_FAILED", "medium"),
    );
  } else if (sim.status === "failed") {
    results.push(
      result(
        "SIMULATION",
        "Transaction simulation",
        "fail",
        `Dry run failed: ${sim.messages.join("; ") || "no message returned by the node"}.`,
        "SIMULATION_FAILED",
        "high",
        { messages: sim.messages },
      ),
    );
  } else if (sim.status === "unsupported") {
    results.push(
      result(
        "SIMULATION",
        "Transaction simulation",
        policy.requireSimulation ? "fail" : "warn",
        `Simulation unavailable: ${sim.messages.join("; ") || "node does not support dry run for this transaction"}.`,
        "SIMULATION_FAILED",
        "medium",
      ),
    );
  } else {
    results.push(
      result("SIMULATION", "Transaction simulation", "pass", "Dry run succeeded on the target network.", "SIMULATION_FAILED", "high"),
    );
  }

  // 13. Human approval threshold.
  const approvalBreaches: string[] = [];
  for (const [asset, total] of perTxTotals) {
    const threshold = policy.humanApprovalAbove[asset];
    if (threshold !== undefined && (parseAmount(total) ?? 0n) >= (parseAmount(threshold) ?? 0n)) {
      approvalBreaches.push(`${total} ${asset} reaches the human-approval threshold ${threshold}`);
    }
  }
  results.push(
    approvalBreaches.length === 0
      ? result("HUMAN_APPROVAL", "Human approval", "pass", "Below the human-signature threshold.", "NEEDS_HUMAN_APPROVAL", "info")
      : result(
          "HUMAN_APPROVAL",
          "Human approval",
          "warn",
          `Explicit human signature required: ${approvalBreaches.join("; ")}.`,
          "NEEDS_HUMAN_APPROVAL",
          "info",
        ),
  );

  // Combine: worst failing decision wins, independent of rule order.
  const failures = results.filter((r) => r.status === "fail");
  const warnings = results.filter((r) => r.status === "warn");
  const escalation: RuleResult[] = [...failures, ...warnings.filter((w) => w.id === "HUMAN_APPROVAL")];

  let decision: DecisionKind = "ALLOWED";
  if (escalation.length > 0) {
    const ranked = escalation
      .map((r) => r.onFail)
      .sort((a, b) => DECISION_RANK.indexOf(a) - DECISION_RANK.indexOf(b));
    decision = ranked[0] ?? "ALLOWED";
  }

  const riskScore = Math.min(
    100,
    escalation.reduce((acc, r) => acc + SEVERITY_WEIGHT[r.severity], 0),
  );

  const sortedFailures = [...escalation].sort(
    (a, b) => DECISION_RANK.indexOf(a.onFail) - DECISION_RANK.indexOf(b.onFail) || SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity],
  );

  return {
    decision,
    ruleResults: results,
    failures: sortedFailures,
    failedRuleIds: sortedFailures.map((r) => r.id),
    passedRuleIds: results.filter((r) => r.status === "pass").map((r) => r.id),
    fingerprint,
    riskScore,
    requiresHumanApproval: decision === "NEEDS_HUMAN_APPROVAL" || decision === "ALLOWED",
    evaluatedAt: now,
    ignoredClaims: proposal.advisoryClaims ?? [],
  };
}

/** Convenience predicate used by the UI and by execution guards. */
export function isExecutable(decision: PolicyDecision): boolean {
  return decision.decision === "ALLOWED" || decision.decision === "NEEDS_HUMAN_APPROVAL";
}
