import {
  formatAmount, isValidSuiAddress, MAX_U64, normalizeSuiAddress,
  type IntentCommand, type Proposal, type RuleResult, type RuleStatus,
} from "../../../../packages/policy/src/index.ts";
import type { EvidenceRecord } from "./ledger.ts";
import { NETWORK_SHORT } from "./networkConfig.ts";

/** Archive IDs are the only selection keys. Never silently substitute a
 * different record when an entry ages out or a restored ID is ambiguous. */
export function comparisonOptions(current: EvidenceRecord, records: readonly EvidenceRecord[]) {
  const counts = new Map<string, number>();
  for (const { id } of records) counts.set(id, (counts.get(id) ?? 0) + 1);
  if (counts.get(current.id) !== 1) return [];
  return records.filter(r => r.id !== current.id && counts.get(r.id) === 1);
}

export interface ComparisonRow {
  label: string;
  a?: string;
  b?: string;
  changed: boolean;
  address?: boolean;
}

function field(label: string, a?: string, b?: string): ComparisonRow {
  return { label, a, b, changed: a !== b };
}

function address(label: string, a?: string, b?: string): ComparisonRow {
  const full = (s?: string) => s && isValidSuiAddress(s) ? normalizeSuiAddress(s) : s;
  return { ...field(label, full(a), full(b)), address: true };
}

/** Mark every differing run, including internal changes in addresses that
 * would have identical truncated labels. Missing or invalid IDs stay literal. */
export function addressRuns(value: string, other?: string) {
  if (!other || !isValidSuiAddress(value) || !isValidSuiAddress(other) || value.length !== other.length) {
    return [{ text: value, changed: false }];
  }
  const runs: { text: string; changed: boolean }[] = [];
  for (let i = 0; i < value.length; i++) {
    const changed = value[i] !== other[i];
    const last = runs.at(-1);
    if (last && last.changed === changed) last.text += value[i];
    else runs.push({ text: value[i]!, changed });
  }
  return runs;
}

const validAmount = (s: string) => /^\d{1,20}$/.test(s) && BigInt(s) <= MAX_U64;

function payment(leg?: { asset?: string; amount?: string }) {
  if (!leg) return undefined;
  const { asset, amount } = leg;
  if (!amount) return asset ? "Amount not recorded · " + asset : undefined;
  if (!validAmount(amount)) return "Invalid amount · " + amount + (asset ? " " + asset : "");
  if (!asset) return amount + " base units · asset not recorded";
  return formatAmount(amount, asset) + " " + asset;
}

/** A swap ceiling, unknown denomination or invalid request must never
 * imply an observed transfer, an exchange rate or a net wallet change. */
function requestDifference(x: Proposal, y: Proposal) {
  const a = x.declared, b = y.declared;
  if (a.action !== "transfer" || b.action !== "transfer" || !a.asset || a.asset !== b.asset ||
      !a.amount || !b.amount || !validAmount(a.amount) || !validAmount(b.amount)) return;
  const diff = BigInt(b.amount) - BigInt(a.amount);
  if (diff === 0n) return;
  return "B requests " + formatAmount(String(diff > 0n ? diff : -diff), a.asset) + " " + a.asset +
    (diff > 0n ? " more than A." : " less than A.");
}

function commandRows(index: number, a?: IntentCommand, b?: IntentCommand): ComparisonRow[] {
  const n = "Command " + (index + 1);
  const transferA = a?.kind === "transfer" ? a : undefined;
  const transferB = b?.kind === "transfer" ? b : undefined;
  const callA = a?.kind === "moveCall" ? a : undefined;
  const callB = b?.kind === "moveCall" ? b : undefined;
  const rows: ComparisonRow[] = [];
  if (transferA || transferB) rows.push(
    field(n + " · transfer", payment(transferA), payment(transferB)),
    address(n + " · recipient", transferA?.to, transferB?.to),
  );
  if (callA || callB) rows.push(
    address(n + " · package", callA?.packageId, callB?.packageId),
    field(n + " · Move call", callA && callA.module + "::" + callA.function, callB && callB.module + "::" + callB.function),
  );
  return rows;
}

function requested(proposal: Proposal) {
  const amount = payment(proposal.declared);
  return amount && proposal.declared.action === "swap" ? "Up to " + amount : amount;
}

export function dryRunSource(record: EvidenceRecord) {
  const simulation = record.proposal.simulation;
  if (!simulation) return "No dry run recorded";
  const source = record.kind === "attack" ? "Illustrative example" :
    record.kind === "tribunal" ? "Source unrecorded" : "Saved " + NETWORK_SHORT + " simulation";
  const status = { success: "passed", failed: "failed", unsupported: "unavailable" };
  return source + " · " + status[simulation.status];
}

const status: Record<RuleStatus, string> = { pass: "Passed", fail: "Failed", warn: "Notice", skip: "Skipped" };

function byRule(rules: RuleResult[]) {
  const result = new Map<string, RuleResult[]>();
  for (const rule of rules) {
    const found = result.get(rule.id);
    if (found) found.push(rule);
    else result.set(rule.id, [rule]);
  }
  return result;
}

function ruleText(rules?: RuleResult[]) {
  if (!rules) return undefined;
  return rules.map(r => status[r.status] + (r.detail ? "\n" + r.detail : "")).join("\n");
}

function compareRules(a: RuleResult[], b: RuleResult[]) {
  const left = byRule(a);
  const right = byRule(b);
  return Array.from(new Set([...left.keys(), ...right.keys()]), id => {
    const x = left.get(id), y = right.get(id);
    const title = x?.[0]?.title || y?.[0]?.title || id;
    const change = !x || !y ? "One record only" : x.length > 1 || y.length > 1 ? "Repeated check" :
      x[0]!.status !== y[0]!.status ? "Status changed" :
      x[0]!.detail !== y[0]!.detail ? "Explanation changed" : undefined;
    return { ...field(title, ruleText(x), ruleText(y)), changed: !!change, change, id };
  });
}

/** Compare only the saved values. A locally reviewed instruction may retain
 * neither its original wording nor the policy and history used to check it.
 * Intent fingerprints omit the declaration, guardian and command order. */
export function compareReviews(a: EvidenceRecord, b: EvidenceRecord) {
  const x = a.proposal, y = b.proposal;
  const recipient = address("Requested recipient", x.declared.recipient, y.declared.recipient);
  const request = [
    field("Guardian", x.agentId, y.agentId),
    field("Requested action", x.declared.action, y.declared.action),
    field("Requested amount", requested(x), requested(y)),
    recipient,
    field("Local vault ID", x.vaultId, y.vaultId),
  ];
  const commands = [field("Proposed action", x.intent.action, y.intent.action)];
  const count = Math.max(x.intent.commands.length, y.intent.commands.length);
  for (let i = 0; i < count; i++) {
    commands.push(...commandRows(i, x.intent.commands[i], y.intent.commands[i]));
  }
  if (x.intent.gasBudget !== undefined || y.intent.gasBudget !== undefined) {
    commands.push(field("Gas budget (MIST)", x.intent.gasBudget, y.intent.gasBudget));
  }
  const rules = compareRules(a.decision.ruleResults, b.decision.ruleResults);
  const checks = [field("Dry run", dryRunSource(a), dryRunSource(b))];
  const l = x.simulation, r = y.simulation;
  if (l?.gasUsed !== undefined || r?.gasUsed !== undefined) {
    checks.push(field("Estimated net fee (MIST)", l?.gasUsed, r?.gasUsed));
  }
  if (l?.messages.length || r?.messages.length) {
    checks.push(field("Saved simulation notes", l?.messages.join("\n"), r?.messages.join("\n")));
  }
  if (a.txDigest || b.txDigest) checks.push(field("Recorded digest", a.txDigest, b.txDigest));
  if (a.expectedDigest || b.expectedDigest) checks.push(field("Expected digest", a.expectedDigest, b.expectedDigest));
  if (a.nodeRead || b.nodeRead) checks.push(
    field("Saved " + NETWORK_SHORT + " result", a.nodeRead?.status, b.nodeRead?.status),
    field("Checkpoint", a.nodeRead?.checkpoint, b.nodeRead?.checkpoint),
    field("Observed net fee (MIST)", a.nodeRead?.fee, b.nodeRead?.fee),
    field(NETWORK_SHORT + " time", a.nodeRead && new Date(a.nodeRead.timestampMs).toISOString(),
      b.nodeRead && new Date(b.nodeRead.timestampMs).toISOString()),
  );
  const verdictChanged = a.decision.decision !== b.decision.decision;
  const declaredChanged = request.some(row => row.changed);
  const commandsChanged = commands.some(row => row.changed);
  const requestChanged = declaredChanged || commandsChanged;
  const changedRules = rules.filter(rule => rule.changed);
  const summary = [
    requestDifference(x, y),
    recipient.changed && (recipient.a && recipient.b ? "Requested recipients differ." : "One requested recipient is missing."),
    x.agentId !== y.agentId && "Different guardians.",
    commandsChanged && !declaredChanged && "Only the proposed commands differ within the request.",
    declaredChanged && !commandsChanged && "The request details differ. The proposed commands match.",
  ].filter(Boolean);
  return {
    request, commands, checks, rules, changedRules, requestChanged, verdictChanged,
    summary: summary.join(" ") || (requestChanged ? "Request details differ." : "No differences in the recorded request fields."),
    anyChange: requestChanged || verdictChanged || changedRules.length > 0 || checks.some(row => row.changed),
  };
}
