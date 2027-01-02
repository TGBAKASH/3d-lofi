import {
  detectMismatches, evaluatePolicy, formatAmount, isExecutable, isValidSuiAddress, MAX_U64,
  normalizeSuiAddress, parseAmount, type PolicyContext, type PolicyDecision, type Proposal,
  type SimulationResult, type TransferDraft, type TransferLeg,
} from "../../../../packages/policy/src/index.ts";
import { sampleAddress } from "./addresses.ts";
import { ACTIVE_CHAIN_ID, NETWORK_LABEL, NETWORK_SHORT } from "./networkConfig.ts";
import { matchesTransfer, type ReviewedTransfer } from "./transferReceipt.ts";

export type ReviewContext = Pick<PolicyContext, "policy" | "spendHistory" | "replayLog">;
export type TransferParams = { sender: string; recipient: string; amount: string };
export interface SimDetail extends SimulationResult {
  gasSummary?: { computation: string; storage: string; rebate: string };
  balanceChanges?: { coinType: string; amount: string; owner?: string }[];
}
export interface TestnetCheck {
  binding: string;
  at: number;
  detail: SimDetail;
  /** Kept in memory for this view only, never written to the archive. */
  transaction?: ReviewedTransfer;
  expired?: boolean;
}

export const REVIEW_LIFETIME_MS = 120_000;

export function simulationExpired(check: TestnetCheck, now: number) {
  return !!check.expired || !Number.isSafeInteger(now) || !Number.isSafeInteger(check.at) ||
    check.at < 0 || check.at > now || now - check.at >= REVIEW_LIFETIME_MS;
}

export function historyAhead(ctx: Pick<ReviewContext, "spendHistory" | "replayLog">, now: number) {
  return ctx.spendHistory.some(entry => entry.at > now) || ctx.replayLog.some(entry => entry.at > now);
}

/** Exclude the archive and UI state. Saving a note is not a policy change. */
export function reviewContextKey(ctx: ReviewContext) {
  return JSON.stringify([ctx.policy, ctx.spendHistory, ctx.replayLog]);
}

export function currentReview(ctx: ReviewContext, review: {
  proposal: Proposal; decision: PolicyDecision; contextKey: string;
}, now: number) {
  if (historyAhead(ctx, now) || review.contextKey !== reviewContextKey(ctx)) return false;
  // Grant expiry or a transfer aging out can change a result even if no one
  // edited the stored history. Do not compare the evaluation timestamp.
  const current = localReview(ctx, review.proposal, now);
  return current.decision === review.decision.decision &&
    JSON.stringify(current.ruleResults) === JSON.stringify(review.decision.ruleResults);
}

export function localReview(ctx: ReviewContext, proposal: Proposal, now: number): PolicyDecision {
  // A local check can explain the rules without pretending to have simulated.
  // Discard any previously supplied simulation, even when revisiting evidence.
  return evaluatePolicy({
    ...ctx,
    proposal: { ...proposal, simulation: undefined },
    policy: { ...ctx.policy, requireSimulation: false },
    now,
  });
}

export function singleSuiTransfer(proposal: Proposal): TransferLeg | null {
  const { intent, declared } = proposal;
  const [leg] = intent.commands;
  if (intent.action !== "transfer" || intent.commands.length !== 1 || leg?.kind !== "transfer" ||
      leg.asset !== "SUI" || declared.action !== "transfer" || declared.asset !== "SUI" ||
      !declared.recipient || !isValidSuiAddress(declared.recipient) || !isValidSuiAddress(leg.to) ||
      !declared.amount || detectMismatches(proposal).length !== 0) return null;
  const amount = parseAmount(leg.amount);
  if (amount === null || amount < 1n || amount > MAX_U64 || parseAmount(declared.amount) !== amount) return null;
  return { ...leg, to: normalizeSuiAddress(leg.to), amount: String(amount) };
}

export function transferDraft(proposal: Proposal): TransferDraft | null {
  const leg = singleSuiTransfer(proposal);
  if (!leg) return null;
  return { agent: proposal.agentId, recipient: leg.to, amount: formatAmount(leg.amount, "SUI") };
}

/** Exact equality is intentional. An extra property may invalidate a check safely. */
export function reviewBinding(ctx: ReviewContext, proposal: Proposal, sender: string) {
  return JSON.stringify([
    ACTIVE_CHAIN_ID, normalizeSuiAddress(sender), proposal.id, proposal.nonce, proposal.agentId,
    proposal.vaultId, proposal.intent, proposal.declared, ctx.policy, ctx.spendHistory, ctx.replayLog,
  ]);
}

type ReviewState = {
  reason: string;
  params?: TransferParams;
  decision: PolicyDecision;
  proposal: Proposal;
  fresh: boolean;
  ready: boolean;
};

/** Local rehearsal prerequisite for forwarding a proposed payment. It must be
 * called at handoff with the current account, policy, ledger and wall clock. */
export function walletReadiness({
  ctx, proposal, sender, check, acknowledged, now,
}: {
  ctx: ReviewContext;
  proposal: Proposal;
  sender: string | null;
  check?: TestnetCheck | null;
  acknowledged: boolean;
  now: number;
}): ReviewState {
  const local = localReview(ctx, proposal, now);
  const pending: ReviewState = { decision: local, proposal, fresh: false, ready: false, reason: "" };
  if (historyAhead(ctx, now)) return { ...pending, reason: "Recorded activity is ahead of this device’s clock. Check the time before reviewing." };
  const leg = singleSuiTransfer(proposal);
  if (!leg) return { ...pending, reason: "Only a single matching SUI transfer can be sent to the wallet." };
  if (!isExecutable(local)) return { ...pending, reason: "Resolve the local policy checks before simulating." };
  if (!sender || !isValidSuiAddress(sender) || normalizeSuiAddress(sender) === normalizeSuiAddress("0x0")) {
    return { ...pending, reason: "Connect a " + NETWORK_LABEL + " wallet to simulate this transfer." };
  }
  if (leg.to === normalizeSuiAddress("0x0")) return { ...pending, reason: "Choose a recipient other than the zero address." };
  if (normalizeSuiAddress(sender) === leg.to) return { ...pending, reason: "Choose a recipient other than the sending account." };
  const params = { sender: normalizeSuiAddress(sender), recipient: leg.to, amount: leg.amount };
  if (!check) return { ...pending, params, reason: "Run a " + NETWORK_SHORT + " simulation before wallet review." };
  if (check.binding !== reviewBinding(ctx, proposal, sender)) {
    return { ...pending, params, reason: "The request, account or local rules changed. Simulate again." };
  }
  if (simulationExpired(check, now)) {
    return { ...pending, params, reason: "This simulation has expired. Simulate again." };
  }
  const reviewed = { ...proposal, simulation: check.detail };
  const decision = evaluatePolicy({
    ...ctx, policy: { ...ctx.policy, requireSimulation: true }, proposal: reviewed, now,
  });
  const assessed = { ...pending, params, fresh: true, decision, proposal: reviewed };
  if (!isExecutable(decision) || check.detail.status !== "success" ||
      !matchesTransfer(check.transaction, params, check.detail.gasUsed)) {
    return { ...assessed, reason: "A successful " + NETWORK_SHORT + " simulation is required." };
  }
  if (sampleAddress(leg.to)) return { ...assessed, reason: "This example stops after simulation. Use your own approved recipient for wallet review." };
  if (decision.requiresHumanApproval && !acknowledged) {
    return { ...assessed, reason: "Confirm the amount and recipient at or above the approval threshold." };
  }
  return { ...assessed, ready: true, reason: "Continue to the verified journal for a fresh policy check and simulation before any wallet request." };
}
