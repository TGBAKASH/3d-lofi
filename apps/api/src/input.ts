import {
  AGENT_IDS, intentFingerprint, isValidSuiAddress,
  type AgentId, type IntentCommand, type PolicyDecision, type Proposal, type ReplayRecord,
  type RuleId, type RuleResult, type SimulationResult, type SpendRecord, type VaultPolicy,
} from "../../../packages/policy/src/index.ts";
import { ApiError } from "./http.ts";

// Decode known fields into new objects. TypeScript alone cannot validate an HTTP body.
type Decode<T> = (value: unknown) => T;
function invalid(field: string): never {
  throw new ApiError(400, "Invalid or missing " + field + ".");
}

export function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(field);
  return value as Record<string, unknown>;
}

export function text(value: unknown, field: string, max = 128, empty = false): string {
  if (typeof value !== "string" || value.length > max || (!empty && !value.trim())) invalid(field);
  return value;
}

function bool(value: unknown): boolean {
  return typeof value === "boolean" ? value : invalid("boolean flag");
}

export function optional<T>(value: unknown, decode: Decode<T>): T | undefined {
  return value === undefined ? undefined : decode(value);
}

export function array<T>(value: unknown, decode: Decode<T>, max = 128): T[] {
  if (!Array.isArray(value) || value.length > max) invalid("list or list length");
  return value.map((entry: unknown) => decode(entry));
}

export function oneOf<const T extends string>(value: unknown, values: readonly T[], field: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) invalid(field);
  return value as T;
}

export function timestamp(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
    ? value : invalid("timestamp");
}

export function address(value: unknown): string {
  const s = text(value, "Sui address", 66);
  return isValidSuiAddress(s) ? s.trim() : invalid("Sui address");
}

export function agent(value: unknown): AgentId {
  return oneOf(value, AGENT_IDS, "guardian");
}

function amount(value: unknown): string {
  const s = text(value, "amount", 20);
  if (!/^(0|[1-9]\d{0,19})$/.test(s) || BigInt(s) > 18_446_744_073_709_551_615n) invalid("base-unit amount");
  return s;
}

function delta(value: unknown): string {
  const s = text(value, "signed base-unit amount", 40);
  return /^(?:0|-?[1-9]\d{0,38})$/.test(s) ? s : invalid("signed base-unit amount");
}

function asset(value: unknown): string {
  const symbol = text(value, "asset", 32);
  return /^[A-Z][A-Z0-9_]*$/.test(symbol) ? symbol : invalid("asset symbol");
}

function amounts(value: unknown): Record<string, string> {
  const entries = Object.entries(object(value, "limits"));
  if (entries.length > 64) invalid("limits");
  return Object.fromEntries(entries.map(([symbol, n]) => [asset(symbol), amount(n)]));
}

export function policy(value: unknown): VaultPolicy {
  const v = object(value, "policy");
  const grants = array(v.agents, (entry) => {
    const grant = object(entry, "agent grant");
    return {
      agentId: agent(grant.agentId), enabled: bool(grant.enabled), revoked: bool(grant.revoked),
      expiresAt: optional(grant.expiresAt, timestamp),
      maxPerTx: optional(grant.maxPerTx, amounts),
      allowedAssets: optional(grant.allowedAssets, (a) => array(a, asset)),
      allowedRecipients: optional(grant.allowedRecipients, (a) => array(a, address)),
    };
  }, AGENT_IDS.length);
  if (new Set(grants.map((g) => g.agentId)).size !== grants.length) invalid("duplicate guardian grant");
  return {
    vaultId: text(v.vaultId, "vault id"), owner: address(v.owner), updatedAt: timestamp(v.updatedAt),
    paused: bool(v.paused), requireSimulation: bool(v.requireSimulation), agents: grants,
    allowedAssets: array(v.allowedAssets, asset), allowedRecipients: array(v.allowedRecipients, address),
    allowedPackages: array(v.allowedPackages, address), maxPerTx: amounts(v.maxPerTx),
    dailyMax: amounts(v.dailyMax), humanApprovalAbove: amounts(v.humanApprovalAbove),
  };
}

function command(value: unknown): IntentCommand {
  const c = object(value, "command");
  if (c.kind === "transfer") {
    return { kind: c.kind, to: address(c.to), amount: amount(c.amount), asset: asset(c.asset) };
  }
  if (c.kind !== "moveCall") invalid("command kind");
  return {
    kind: c.kind, packageId: address(c.packageId), module: text(c.module, "module"),
    function: text(c.function, "function"),
  };
}

const strings = (values: unknown) => array(values, (s) => text(s, "message", 4096, true), 64);

function simulation(value: unknown): SimulationResult {
  const s = object(value, "simulation");
  // Preserve useful dry-run data, never opaque SDK payloads.
  const extras = {
    gasSummary: optional(s.gasSummary, (v) => {
      const gas = object(v, "gas summary");
      return { computation: amount(gas.computation), storage: amount(gas.storage), rebate: amount(gas.rebate) };
    }),
    balanceChanges: optional(s.balanceChanges, (list) => array(list, (v) => {
      const b = object(v, "balance change");
      return {
        coinType: text(b.coinType, "coin type", 512), amount: delta(b.amount),
        owner: optional(b.owner, address),
      };
    })),
  };
  return {
    status: oneOf(s.status, ["success", "failed", "unsupported"], "simulation status"),
    messages: strings(s.messages), gasUsed: optional(s.gasUsed, delta),
    effects: optional(s.effects, (value) => {
      const pairs = Object.entries(object(value, "effects"));
      if (pairs.length > 64) invalid("effects");
      return Object.fromEntries(pairs.map(([symbol, value]) => {
        const effect = object(value, "asset effect");
        return [asset(symbol), { in: optional(effect.in, amount), out: optional(effect.out, amount) }];
      }));
    }),
    ...extras,
  };
}

export function proposal(value: unknown): Proposal {
  const p = object(value, "proposal");
  const intent = object(p.intent, "intent");
  const declared = object(p.declared, "declared intent");
  return {
    id: text(p.id, "proposal id"), vaultId: text(p.vaultId, "vault id"), agentId: agent(p.agentId),
    createdAt: timestamp(p.createdAt), nonce: text(p.nonce, "nonce", 256),
    intent: {
      action: oneOf(intent.action, ["transfer", "swap", "custom"], "action"),
      commands: array(intent.commands, command, 64), gasBudget: optional(intent.gasBudget, amount),
      summary: optional(intent.summary, (s) => text(s, "intent summary", 4096, true)),
    },
    declared: {
      action: optional(declared.action, (v) => text(v, "declared action", 64)),
      recipient: optional(declared.recipient, address),
      amount: optional(declared.amount, amount), asset: optional(declared.asset, asset),
    },
    simulation: optional(p.simulation, simulation), advisoryClaims: optional(p.advisoryClaims, strings),
  };
}

export function spend(value: unknown): SpendRecord {
  const s = object(value, "spend record");
  return { asset: asset(s.asset), amount: amount(s.amount), at: timestamp(s.at), proposalId: text(s.proposalId, "proposal id") };
}

export function replay(value: unknown): ReplayRecord {
  const r = object(value, "replay record");
  return {
    nonce: text(r.nonce, "nonce", 256), fingerprint: text(r.fingerprint, "fingerprint"),
    proposalId: text(r.proposalId, "proposal id"), at: timestamp(r.at),
  };
}

const verdicts = ["ALLOWED", "BLOCKED", "NEEDS_HUMAN_APPROVAL", "SIMULATION_FAILED", "INSUFFICIENT_INFORMATION"] as const;
const rules = [
  "EMERGENCY_PAUSE", "AGENT_STATUS", "INFO_COMPLETENESS", "DATA_INTEGRITY",
  "ASSET_ALLOWLIST", "RECIPIENT_ALLOWLIST", "PER_TX_LIMIT", "DAILY_LIMIT",
  "PACKAGE_ALLOWLIST", "AGENT_SCOPE", "REPLAY_PROTECTION", "SIMULATION", "HUMAN_APPROVAL",
] as const satisfies readonly RuleId[];

function ruleId(value: unknown) {
  return oneOf(value, rules, "rule id");
}

function rule(value: unknown): RuleResult {
  const r = object(value, "rule");
  return {
    id: ruleId(r.id), title: text(r.title, "rule title", 180), detail: text(r.detail, "rule detail", 16384),
    severity: oneOf(r.severity, ["critical", "high", "medium", "info"], "severity"),
    status: oneOf(r.status, ["pass", "fail", "warn", "skip"], "rule status"),
    onFail: oneOf(r.onFail, verdicts, "rule decision"),
    evidence: optional(r.evidence, (v) => {
      const e = object(v, "rule evidence");
      const details: Record<string, unknown> = {};
      for (const key of ["problems", "disallowedAssets", "badRecipients", "badPackages", "scopeProblems", "replayHits", "messages"]) {
        if (e[key] !== undefined) details[key] = strings(e[key]);
      }
      if (e.agentId !== undefined) details.agentId = agent(e.agentId);
      if (e.mismatches !== undefined) details.mismatches = array(e.mismatches, (value) => {
        const m = object(value, "intent mismatch");
        return { field: text(m.field, "field"), declared: text(m.declared, "declared", 8192), actual: text(m.actual, "actual", 8192) };
      });
      return details;
    }),
  };
}

function decision(value: unknown): PolicyDecision {
  const d = object(value, "decision");
  if (typeof d.riskScore !== "number" || !Number.isInteger(d.riskScore) || d.riskScore < 0 || d.riskScore > 100) invalid("risk score");
  const result: PolicyDecision = {
    decision: oneOf(d.decision, verdicts, "verdict"), riskScore: d.riskScore, evaluatedAt: timestamp(d.evaluatedAt),
    fingerprint: text(d.fingerprint, "fingerprint"), requiresHumanApproval: bool(d.requiresHumanApproval),
    failedRuleIds: array(d.failedRuleIds, ruleId, rules.length), passedRuleIds: array(d.passedRuleIds, ruleId, rules.length),
    ruleResults: array(d.ruleResults, rule, rules.length), failures: array(d.failures, rule, rules.length),
    ignoredClaims: strings(d.ignoredClaims),
  };
  const statuses = new Map(result.ruleResults.map((r) => [r.id, r.status]));
  const passed = result.ruleResults.filter((r) => r.status === "pass").map((r) => r.id);
  const failed = result.ruleResults.filter((r) =>
    r.status === "fail" || (r.id === "HUMAN_APPROVAL" && r.status === "warn")).map((r) => r.id);
  const sameIds = (a: RuleId[], b: RuleId[]) =>
    a.length === b.length && new Set(a).size === a.length && a.every((id) => b.includes(id));
  if (statuses.size !== rules.length || !sameIds(result.passedRuleIds, passed) ||
      !sameIds(result.failedRuleIds, failed) || !sameIds(result.failures.map((r) => r.id), failed) ||
      result.failures.some((r) => statuses.get(r.id) !== r.status) ||
      (result.decision === "ALLOWED") !== (failed.length === 0)) {
    invalid("rule summary");
  }
  return result;
}

/** Structural consistency only. A submitted decision never substitutes for a fresh evaluation. */
export function review(body: Record<string, unknown>) {
  const intent = proposal(body.proposal);
  const verdict = decision(body.decision);
  if (verdict.fingerprint !== intentFingerprint(intent)) {
    throw new ApiError(400, "Decision and proposal do not describe the same intent.");
  }
  return { proposal: intent, decision: verdict };
}
