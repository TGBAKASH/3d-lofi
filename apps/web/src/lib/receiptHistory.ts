import { isValidTransactionDigest } from "@mysten/sui/utils";
import { intentFingerprint, isExecutable } from "../../../../packages/policy/src/index.ts";
import { sampleAddress } from "./addresses.ts";
import { recordSpend, retainEvidence, type EvidenceRecord, type Ledger } from "./ledger.ts";
import { singleSuiTransfer } from "./review.ts";
import { observedHere, type NodeReceipt, type ReceiptTarget, type WalletReport } from "./transferReceipt.ts";
import { NETWORK_LABEL, NETWORK_SHORT } from "./networkConfig.ts";

export function receiptTarget(record: EvidenceRecord): ReceiptTarget | undefined {
  const digest = record.kind === "execution" ? record.txDigest :
    record.kind === "handoff" ? record.expectedDigest : undefined;
  const payment = singleSuiTransfer(record.proposal);
  if (!payment || !digest || digest.length > 44 || !isValidTransactionDigest(digest)) return;
  return { digest, recipient: payment.to, amount: payment.amount };
}

function alreadyCounted(state: Ledger, digest: string) {
  return state.evidence.some(e => e.kind === "execution" && e.txDigest === digest) ||
    state.replayLog.some(r => r.txDigest === digest);
}

function replace(state: Ledger, item: EvidenceRecord, next: EvidenceRecord) {
  // Keep a newly settled result visible even if the original request was
  // older than the regular archive window.
  return { ...state, evidence: retainEvidence([next, ...state.evidence.filter(e => e !== item)]) };
}

/** Promote one wallet request without creating a second evidence row. The
 * same id keeps links intact. An older, rotated-out request can still receive
 * a successful wallet response, which must count even if storage is paused. */
export function applyWalletReport(state: Ledger, original: EvidenceRecord, result: WalletReport, now: number): Ledger {
  const digest = result.status === "unresolved" ? result.expectedDigest : result.digest;
  if (original.kind !== "handoff" || original.expectedDigest !== digest || alreadyCounted(state, digest)) return state;
  const matches = state.evidence.filter(e => e.id === original.id);
  const pending = matches[0];
  if (matches.length > 1 || (pending && (pending.kind !== "handoff" || pending.expectedDigest !== digest ||
      pending.nodeRead || pending.proposal.id !== original.proposal.id))) return state;
  if (result.status === "unresolved") return state;
  if (result.status === "failed") {
    if (!pending) return state;
    return replace(state, pending, {
      ...pending, title: "Wallet reported a failed transfer", walletFailed: true,
      summary: "The wallet reported failure for this digest. No payment was counted. Gas may still have been charged.",
    });
  }
  const { id, proposal, decision } = original;
  return recordSpend({ ...state, evidence: state.evidence.filter(e => e !== pending) }, {
    id, proposal, decision, kind: "execution", createdAt: now, txDigest: digest,
    title: "Wallet transfer · " + NETWORK_LABEL,
    summary: "The connected wallet returned successful " + NETWORK_SHORT + " effects.",
  });
}

/** This operation only records an observed result. It has no wallet or
 * transaction interface. Never move an existing spend to a different time. */
export function reconciliationIssue(state: Ledger, record: EvidenceRecord, read: NodeReceipt, now: number) {
  if (!observedHere(read) || !state.evidence.includes(record) ||
      state.evidence.filter(e => e.id === record.id).length !== 1) {
    return "The selected record changed. Reopen it and check " + NETWORK_SHORT + " again.";
  }
  if (record.kind !== "handoff" || record.nodeRead || alreadyCounted(state, read.digest)) {
    return "This result is already recorded. No change to spending is needed.";
  }
  const target = receiptTarget(record);
  if (!target || target.digest !== read.digest || target.recipient !== read.recipient || target.amount !== read.amount ||
      record.proposal.simulation?.status !== "success" || sampleAddress(target.recipient) ||
      !isExecutable(record.decision) || intentFingerprint(record.proposal) !== record.decision.fingerprint) {
    return "This result cannot be applied to the original review. Keep a private copy for comparison.";
  }
  if (!Number.isSafeInteger(now) || read.timestampMs > now || record.createdAt > now ||
      read.timestampMs < Math.max(record.decision.evaluatedAt, record.proposal.createdAt)) {
    return "The " + NETWORK_SHORT + " time and local review clock disagree. Check the device time before saving.";
  }
  if (record.walletFailed && read.status === "success") {
    return "The wallet and " + NETWORK_SHORT + " disagree. Check the digest in your wallet before making another payment.";
  }
}

export function reconcileReceipt(state: Ledger, record: EvidenceRecord, read: NodeReceipt, now: number): Ledger {
  if (reconciliationIssue(state, record, read, now)) return state;
  const { status, checkpoint, timestampMs, fee } = read;
  const nodeRead = { status, checkpoint, timestampMs, fee, checkedAt: now };
  if (status === "failed") return replace(state, record, {
    ...record, nodeRead, title: "Failed transfer · " + NETWORK_LABEL,
    summary: NETWORK_SHORT + " reported a failed transfer with a gas-only change. No payment was counted.",
  });
  // Delayed lookups must not extend the window for an old transaction.
  // Its activity time is the checkpoint time. checkedAt is when we saved it.
  const { id, proposal, decision } = record;
  return recordSpend({ ...state, evidence: state.evidence.filter(e => e !== record) }, {
    id, proposal, decision, nodeRead, txDigest: read.digest, kind: "execution", createdAt: timestampMs,
    title: "Recovered transfer · " + NETWORK_LABEL,
    summary: "The " + NETWORK_SHORT + " transaction matched this request. Local spending uses the " + NETWORK_SHORT + " time and excludes gas.",
  });
}
