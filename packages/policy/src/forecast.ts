import { evaluatePolicy, isExecutable } from "./engine.ts";
import { intentFingerprint, isValidSuiAddress, normalizeSuiAddress } from "./canonical.ts";
import { parseAmount, toBaseUnits } from "./amounts.ts";
import type { AgentId, PolicyContext, PolicyDecision, Proposal, ReplayRecord } from "./types.ts";

export const DAY = 86_400_000;
export const MAX_REQUESTS = 8;
export const MAX_DRAFT_AMOUNT = 32;
export const MAX_DRAFT_RECIPIENT = 66;

export interface TransferDraft {
  agent: AgentId;
  /** Decimal text, entered in SUI. */
  amount: string;
  recipient: string;
}

type ProjectionContext = Pick<PolicyContext, "policy" | "spendHistory" | "replayLog" | "now">;
export type ForecastInput = ProjectionContext & TransferDraft;
export interface PlanInput extends ProjectionContext {
  requests: readonly TransferDraft[];
}

export class DraftError extends Error {
  readonly index: number;
  readonly field: "recipient" | "amount";
  constructor(index: number, field: "recipient" | "amount", message: string) {
    super(message);
    this.index = index;
    this.field = field;
  }
}

export function normalizeDraft(draft: TransferDraft, index = 0) {
  // Check the original text before trimming or conversion. A pasted suffix
  // must never disappear and turn an invalid draft into a different payment.
  if (typeof draft.amount !== "string" || draft.amount.length > MAX_DRAFT_AMOUNT) {
    throw new DraftError(index, "amount", "Use at most 32 characters for the SUI amount.");
  }
  if (typeof draft.recipient !== "string" || draft.recipient.length > MAX_DRAFT_RECIPIENT) {
    throw new DraftError(index, "recipient", "Check the full recipient. Use 0x followed by at most 64 hexadecimal digits.");
  }
  const amount = toBaseUnits(draft.amount, "SUI");
  if (!amount || amount === "0") {
    throw new DraftError(index, "amount", "Enter a positive SUI amount with up to nine decimal places, within the u64 limit.");
  }
  if (!isValidSuiAddress(draft.recipient)) {
    throw new DraftError(index, "recipient", "Use 0x followed by 1 to 64 hexadecimal digits.");
  }
  return { agent: draft.agent, amount, recipient: normalizeSuiAddress(draft.recipient) };
}

export function createSuiProposal(
  draft: TransferDraft,
  meta: Pick<Proposal, "id" | "nonce" | "createdAt" | "vaultId">,
  index = 0,
): Proposal {
  const { agent, amount, recipient } = normalizeDraft(draft, index);
  return {
    ...meta,
    agentId: agent,
    declared: { action: "transfer", recipient, asset: "SUI", amount },
    intent: { action: "transfer", commands: [{ kind: "transfer", asset: "SUI", amount, to: recipient }] },
  };
}

export interface ProjectedRequest {
  /** Remaining allowance just before and just after this request, in MIST. */
  before: bigint;
  after: bigint;
  amount: bigint;
  counted: boolean;
  decision: PolicyDecision;
}

export interface ProjectionFrame {
  at: number;
  /** Already spent in the rolling window, before this hypothetical plan. */
  spent: bigint;
  left: bigint;
  /** Allowance released by previous spends expiring at this instant. */
  released: bigint;
  remaining: bigint;
  projected: bigint;
  rows: ProjectedRequest[];
  fits: boolean;
}

const positive = (n: bigint) => n < 0n ? 0n : n;

/**
 * Rehearse all requests at a single instant, in priority order. Every frame is
 * independent. A fitting request is assumed approved in that frame only. No
 * fake simulation, execution, reservation or mutation of the ledger occurs.
 */
export function projectTransfers(input: PlanInput) {
  const { policy, spendHistory, replayLog, requests, now } = input;
  if (requests.length === 0 || requests.length > MAX_REQUESTS) {
    throw new Error(`Use between 1 and ${MAX_REQUESTS} requests in a rehearsal.`);
  }
  const ceiling = parseAmount(policy.dailyMax.SUI ?? "0");
  if (ceiling === null) throw new Error("Check the daily SUI limit in Treasury.");
  const previewPolicy = { ...policy, requireSimulation: false };
  const active = (at: number) => at <= now && at > now - DAY;
  const boundaries = new Set<number>([now]);
  const releases = new Map<number, bigint>();
  let spent = 0n;
  for (const s of spendHistory) {
    if (s.asset !== "SUI" || !active(s.at)) continue;
    const value = parseAmount(s.amount);
    if (value === null) throw new Error("A recorded SUI spend has an invalid amount. Check the local history.");
    spent += value;
    const at = s.at + DAY;
    releases.set(at, (releases.get(at) ?? 0n) + value);
    boundaries.add(at);
  }

  const proposals = requests.map((draft, index) => {
    const expires = policy.agents.find(g => g.agentId === draft.agent)?.expiresAt;
    if (expires !== undefined && expires > now && expires <= now + DAY) boundaries.add(expires);
    const id = `preview-${now}-${index}`;
    return createSuiProposal(draft, { vaultId: policy.vaultId, id, nonce: id, createdAt: now }, index);
  });
  const fingerprints = new Set(proposals.map(intentFingerprint));
  const previous = replayLog.filter(r => active(r.at) &&
    (fingerprints.has(r.fingerprint) || proposals.some(p => p.nonce === r.nonce)));
  for (const r of previous) boundaries.add(r.at + DAY);

  const frames: ProjectionFrame[] = [];
  for (const at of [...boundaries].sort((a, b) => a - b)) {
    const released = releases.get(at) ?? 0n;
    spent -= released;
    let projected = 0n;
    const replays: ReplayRecord[] = [...previous];
    const rows: ProjectedRequest[] = [];
    for (const proposal of proposals) {
      // The daily rule only needs the sum of active SUI spends. Use one
      // aggregate per check so a long ledger doesn't need a full scan per row.
      const used = spent + projected;
      const decision = evaluatePolicy({
        policy: previewPolicy,
        proposal,
        now: at,
        spendHistory: used === 0n ? [] : [{ asset: "SUI", amount: String(used), at, proposalId: "rolling-total" }],
        replayLog: replays,
      });
      const counted = isExecutable(decision);
      const amount = BigInt(proposal.declared.amount!);
      if (counted) {
        projected += amount;
        replays.push({ proposalId: proposal.id, nonce: proposal.nonce, fingerprint: decision.fingerprint, at });
      }
      rows.push({
        amount,
        before: positive(ceiling - used),
        after: positive(ceiling - spent - projected),
        counted,
        decision,
      });
    }
    frames.push({
      at, spent, released, projected,
      left: positive(ceiling - spent),
      remaining: positive(ceiling - spent - projected),
      fits: rows.every(r => r.counted),
      rows,
    });
  }
  return { frames, current: frames[0]!, firstFit: frames.find(f => f.fits), ceiling };
}

export function frameAt(frames: readonly ProjectionFrame[], at: number) {
  if (!frames.length) throw new Error("No projection available.");
  return frames.reduce((last, f) => f.at <= at ? f : last, frames[0]!);
}

/** Single-transfer projection retained for existing consumers. */
export function forecast(input: ForecastInput) {
  const { frames } = projectTransfers({ ...input, requests: [input] });
  const changes = frames.map(f => {
    const { decision, failures } = f.rows[0]!.decision;
    return { at: f.at, spent: f.spent, left: f.left, decision, failures };
  }).filter((point, i, all) => {
    const prev = all[i - 1];
    // A zero allowance can hide a change in spend. A rule can still block
    // while citing a different prior payment after the first one expires.
    return !prev || point.spent !== prev.spent || point.left !== prev.left || point.decision !== prev.decision ||
      point.failures.length !== prev.failures.length ||
      point.failures.some((r, j) => r.id !== prev.failures[j]?.id || r.detail !== prev.failures[j]?.detail);
  });
  const { amount, recipient } = normalizeDraft(input);
  return { current: changes[0]!, changes, amount, recipient };
}
