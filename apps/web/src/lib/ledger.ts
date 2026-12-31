import { isValidTransactionDigest } from "@mysten/sui/utils";
import {
  AGENT_IDS, DAY, isValidSuiAddress, MAX_U64, parseAmount, type AgentId, type DecisionKind,
  type PolicyDecision, type Proposal, type ReplayRecord, type SpendRecord, type VaultPolicy,
} from "../../../../packages/policy/src/index.ts";

export interface EvidenceRecord {
  id: string;
  kind: "proposal" | "attack" | "execution" | "tribunal" | "handoff";
  createdAt: number;
  title: string;
  summary: string;
  proposal: Proposal;
  decision: PolicyDecision;
  txDigest?: string;
  /** A reviewed digest can exist even when no transaction was submitted. */
  expectedDigest?: string;
  walletFailed?: boolean;
  /** A saved observation is historical context, never fresh proof. */
  nodeRead?: {
    status: "success" | "failed";
    checkpoint: string;
    timestampMs: number;
    checkedAt: number;
    fee: string;
  };
  onChainVault?: string;
  explorerUrl?: string;
  walrusBlobId?: string;
  walrusUrl?: string;
}

export interface AttackResult {
  scenarioId: string;
  /** May be absent on old results or refer to a record aged out of the archive. */
  evidenceId?: string;
  name: string;
  detected: boolean;
  failedRuleIds: string[];
  decision: DecisionKind;
  at: number;
}

export interface Ledger {
  vaultId: string;
  policy: VaultPolicy;
  spendHistory: SpendRecord[];
  replayLog: (ReplayRecord & { txDigest?: string })[];
  evidence: EvidenceRecord[];
  attackResults: AttackResult[];
}

/** Keep the balance breakdown and the sending account in the current tab only. */
export function evidenceProposal(proposal: Proposal): Proposal {
  const { id, vaultId, agentId, createdAt, intent, declared, nonce, advisoryClaims, simulation } = proposal;
  const saved: Proposal = {
    id, vaultId, agentId, createdAt, nonce, declared: { ...declared },
    intent: { ...intent, commands: intent.commands.map(command => ({ ...command })) },
  };
  if (advisoryClaims) saved.advisoryClaims = [...advisoryClaims];
  if (simulation) {
    const { status, messages, gasUsed } = simulation;
    saved.simulation = { status, messages: [...messages], ...(gasUsed === undefined ? {} : { gasUsed }) };
  }
  return saved;
}

export const LEDGER_KEY = "lofi-citadel-v1";
export const RECENT_RECORDS = 120;

export function unresolvedRequest(record: EvidenceRecord) {
  return record.kind === "handoff" && !record.walletFailed && !record.nodeRead;
}

/** Keep the only lookup reference for uncertain payments even if many
 * local examples or reviews have been run since the wallet prompt. */
export function retainEvidence(records: EvidenceRecord[]) {
  return records.filter((item, index) => index < RECENT_RECORDS || unresolvedRequest(item));
}
const decisions: DecisionKind[] = ["BLOCKED", "ALLOWED", "NEEDS_HUMAN_APPROVAL", "SIMULATION_FAILED", "INSUFFICIENT_INFORMATION"];

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const string = (x: unknown): x is string => typeof x === "string";
const nonempty = (x: unknown): x is string => string(x) && x.trim().length > 0;
const digest = (x: unknown): x is string => string(x) && x.length >= 32 && x.length <= 44 && isValidTransactionDigest(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(string);
const optionalString = (x: unknown) => x === undefined || string(x);
const date = (x: unknown) => Number.isSafeInteger(x) && Number(x) >= 0 && Number(x) <= 8.64e15;
const address = (x: unknown) => string(x) && isValidSuiAddress(x);
const isAgent = (x: unknown) => AGENT_IDS.includes(x as AgentId);
const addresses = (x: unknown) => Array.isArray(x) && x.every(address);
const amount = (x: unknown) => string(x) && x.length <= 20 && (parseAmount(x) ?? MAX_U64 + 1n) <= MAX_U64;
const amounts = (x: unknown) => isRecord(x) && Object.values(x).every(amount);

function validPolicy(p: unknown): p is VaultPolicy {
  return isRecord(p) && nonempty(p.vaultId) && address(p.owner) && typeof p.paused === "boolean" &&
    typeof p.requireSimulation === "boolean" && date(p.updatedAt) && strings(p.allowedAssets) &&
    addresses(p.allowedRecipients) && addresses(p.allowedPackages) &&
    [p.maxPerTx, p.dailyMax, p.humanApprovalAbove].every(a => isRecord(a) && amount(a.SUI) && amounts(a)) &&
    Array.isArray(p.agents) && p.agents.every(g => isRecord(g) && isAgent(g.agentId) &&
      typeof g.enabled === "boolean" && typeof g.revoked === "boolean" &&
      (g.expiresAt === undefined || date(g.expiresAt)) && (g.maxPerTx === undefined || amounts(g.maxPerTx)) &&
      (g.allowedAssets === undefined || strings(g.allowedAssets)) &&
      (g.allowedRecipients === undefined || addresses(g.allowedRecipients))) &&
    new Set(p.agents.map(g => g.agentId)).size === p.agents.length;
}

function validSimulation(s: unknown) {
  if (s === undefined) return true;
  if (!isRecord(s) || !string(s.status) || !["success", "failed", "unsupported"].includes(s.status) ||
      !strings(s.messages) || (s.gasUsed !== undefined && (!string(s.gasUsed) || !/^-?\d+$/.test(s.gasUsed)))) return false;
  // Older dry runs included gas and balance details. Net fees and deltas can be negative.
  const gas = s.gasSummary;
  return (gas === undefined || (isRecord(gas) && [gas.computation, gas.storage, gas.rebate].every(string))) &&
    (s.balanceChanges === undefined || (Array.isArray(s.balanceChanges) && s.balanceChanges.every(b =>
      isRecord(b) && string(b.coinType) && string(b.amount) && optionalString(b.owner)))) &&
    (s.effects === undefined || (isRecord(s.effects) && Object.values(s.effects).every(e =>
      isRecord(e) && optionalString(e.in) && optionalString(e.out))));
}

function validProposal(p: unknown) {
  if (!isRecord(p) || !nonempty(p.id) || !nonempty(p.vaultId) || !isAgent(p.agentId) ||
      !date(p.createdAt) || !string(p.nonce) || !validSimulation(p.simulation) ||
      (p.advisoryClaims !== undefined && !strings(p.advisoryClaims))) return false;
  // Incomplete instructions and mismatched examples are still useful evidence.
  // Validate their shape without requiring an executable proposal.
  const intent = p.intent;
  return isRecord(p.declared) && Object.values(p.declared).every(optionalString) &&
    isRecord(intent) && string(intent.action) && ["transfer", "swap", "custom"].includes(intent.action) &&
    optionalString(intent.gasBudget) && optionalString(intent.summary) && Array.isArray(intent.commands) &&
    intent.commands.every(c => isRecord(c) && (c.kind === "transfer"
      ? string(c.to) && string(c.asset) && string(c.amount)
      : c.kind === "moveCall" && string(c.packageId) && string(c.module) && string(c.function)));
}

function validDecision(d: unknown) {
  return isRecord(d) && decisions.includes(d.decision as DecisionKind) && date(d.evaluatedAt) &&
    typeof d.requiresHumanApproval === "boolean" && typeof d.riskScore === "number" &&
    Number.isInteger(d.riskScore) && d.riskScore >= 0 && d.riskScore <= 100 &&
    nonempty(d.fingerprint) && strings(d.failedRuleIds) && strings(d.passedRuleIds) && strings(d.ignoredClaims) &&
    [d.ruleResults, d.failures].every(list => Array.isArray(list) && list.every(r =>
      isRecord(r) && nonempty(r.id) && string(r.title) && string(r.detail) &&
      string(r.status) && ["pass", "fail", "warn", "skip"].includes(r.status) &&
      string(r.severity) && ["critical", "high", "medium", "info"].includes(r.severity) &&
      decisions.includes(r.onFail as DecisionKind) && (r.evidence === undefined || isRecord(r.evidence))));
}

function validReceiptFields(entry: Record<string, unknown>) {
  if (entry.kind === "handoff") {
    if (!digest(entry.expectedDigest) || entry.txDigest !== undefined ||
        (entry.walletFailed !== undefined && entry.walletFailed !== true) ||
        entry.walrusBlobId !== undefined || entry.walrusUrl !== undefined) return false;
  } else if (entry.expectedDigest !== undefined || entry.walletFailed !== undefined) return false;
  const read = entry.nodeRead;
  if (read === undefined) return true;
  return isRecord(read) && ((entry.kind === "execution" && digest(entry.txDigest) && read.status === "success") ||
      (entry.kind === "handoff" && read.status === "failed")) &&
    string(read.checkpoint) && /^[1-9]\d{0,19}$/.test(read.checkpoint) && BigInt(read.checkpoint) <= MAX_U64 &&
    date(read.timestampMs) && date(read.checkedAt) && Number(read.timestampMs) > 0 &&
    Number(read.timestampMs) <= Number(read.checkedAt) &&
    string(read.fee) && /^-?\d{1,20}$/.test(read.fee) && BigInt(read.fee) >= -MAX_U64 && BigInt(read.fee) <= MAX_U64;
}

function validEvidence(entry: unknown): entry is EvidenceRecord {
  return isRecord(entry) && nonempty(entry.id) && date(entry.createdAt) && string(entry.title) &&
    string(entry.summary) && string(entry.kind) && ["proposal", "attack", "execution", "tribunal", "handoff"].includes(entry.kind) &&
    validReceiptFields(entry) &&
    [entry.txDigest, entry.onChainVault, entry.explorerUrl, entry.walrusBlobId, entry.walrusUrl].every(optionalString) &&
    validProposal(entry.proposal) && validDecision(entry.decision);
}

/** Accept the original Zustand envelope. Preserve unreadable data in place
 * and never silently switch a damaged policy or ledger to an empty history. */
export function readLedger(raw: string | null, initial: Ledger): Ledger {
  if (raw === null) return initial;
  const saved = JSON.parse(raw);
  const state = saved?.state;
  if (saved?.version !== 0 || !isRecord(state) || !address(state.vaultId) || !validPolicy(state.policy) ||
      !Array.isArray(state.spendHistory) || !state.spendHistory.every(s =>
        isRecord(s) && date(s.at) && amount(s.amount) && nonempty(s.asset) && nonempty(s.proposalId)) ||
      !Array.isArray(state.replayLog) || !state.replayLog.every(r =>
        isRecord(r) && date(r.at) && nonempty(r.fingerprint) && nonempty(r.nonce) && nonempty(r.proposalId) &&
        (r.txDigest === undefined || digest(r.txDigest))) ||
      !Array.isArray(state.evidence) || !state.evidence.every(validEvidence) ||
      !Array.isArray(state.attackResults) || !state.attackResults.every(a =>
        isRecord(a) && string(a.name) && nonempty(a.scenarioId) && date(a.at) &&
        (a.evidenceId === undefined || nonempty(a.evidenceId)) &&
        typeof a.detected === "boolean" && strings(a.failedRuleIds) && decisions.includes(a.decision as DecisionKind))) {
    throw new Error("The saved policy or history is unreadable.");
  }
  // Pick only data. No restored action, wallet connection or proposal may become active.
  return {
    vaultId: state.vaultId as string,
    policy: state.policy,
    spendHistory: state.spendHistory,
    replayLog: state.replayLog,
    evidence: state.evidence,
    attackResults: state.attackResults,
  };
}

export function ledgerSnapshot(state: Ledger): Ledger {
  const { vaultId, policy, spendHistory, replayLog, evidence, attackResults } = state;
  return { vaultId, policy, spendHistory, replayLog, evidence, attackResults };
}

export function recordSpend(state: Ledger, entry: EvidenceRecord): Ledger {
  const { decision, proposal, createdAt: at, txDigest } = entry;
  if (entry.kind !== "execution" || !digest(txDigest)) throw new Error("A confirmed transaction digest is required.");
  // The same callback may arrive twice. Distinct confirmed digests must both
  // count, even when a proposal or nonce is reused after the replay window.
  if (state.evidence.some(e => e.kind === "execution" && e.txDigest === txDigest) ||
      state.replayLog.some(e => e.txDigest === txDigest)) return state;
  if (!validEvidence(entry) || !nonempty(proposal.nonce)) throw new Error("Invalid execution record.");
  const recent = (r: SpendRecord | ReplayRecord) => r.at > at - DAY;
  const spend = proposal.intent.commands.filter(c => c.kind === "transfer")
    .map(c => ({ asset: c.asset, amount: c.amount, at, proposalId: proposal.id }));
  if (!spend.length || spend.some(s => !amount(s.amount) || !nonempty(s.asset))) throw new Error("Invalid execution spend.");
  return {
    ...ledgerSnapshot(state),
    evidence: retainEvidence([{ ...entry, proposal: evidenceProposal(proposal) }, ...state.evidence]),
    // Keep all activity in the rolling window, independently of archive retention.
    replayLog: [...state.replayLog.filter(recent), { fingerprint: decision.fingerprint, nonce: proposal.nonce, proposalId: proposal.id, at, txDigest }],
    spendHistory: [...state.spendHistory.filter(recent), ...spend],
  };
}
