import { bcs, compareBcsBytes } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { isValidSuiAddress, MAX_U64, normalizeSuiAddress } from "../../../../packages/policy/src/index.ts";
import { describeSimulation, netGas, suiChanges, type Change, type Gas } from "./networkData.ts";
import { NETWORK_SHORT } from "./networkConfig.ts";
import type { SimDetail, TransferParams } from "./review.ts";

/** Only these fields are needed from the gRPC and Wallet Standard responses.
 * dApp Kit can return a status even when the effects failed to decode. */
type Observation = {
  digest: string;
  sender: string;
  bcs: Uint8Array;
  status: { success: boolean };
  effects: { transactionDigest: string; status: { success: boolean }; gasUsed?: Gas } | null;
  balanceChanges?: Change[];
  timestampMs?: number | null;
  checkpoint?: string | null;
};

type Result =
  | { $kind: "Transaction"; Transaction: Observation }
  | { $kind: "FailedTransaction"; FailedTransaction: Observation };

export interface ReviewedTransfer extends Readonly<TransferParams> {
  readonly digest: string;
  readonly budget: string;
  readonly estimatedFee: string;
}

// A plain object loaded from evidence cannot be reused as a live check.
// The private copy is collectible as soon as the current review is discarded.
const verified = new WeakMap<ReviewedTransfer, Uint8Array>();

export function matchesTransfer(tx: ReviewedTransfer | undefined, params: TransferParams, fee?: string) {
  return !!tx && verified.has(tx) && tx.sender === params.sender && tx.recipient === params.recipient &&
    tx.amount === params.amount && tx.estimatedFee === fee;
}

export function reviewedBytes(tx: ReviewedTransfer) {
  const bytes = verified.get(tx);
  if (!bytes || TransactionDataBuilder.getDigestFromBytes(bytes) !== tx.digest) {
    throw new Error("Simulate this transfer again before wallet review.");
  }
  return bytes.slice();
}

export type SimulationReport = { detail: SimDetail; transaction?: ReviewedTransfer };
export type WalletReport =
  | { status: "success" | "failed"; sender: string; digest: string; fee?: string }
  | { status: "unresolved"; sender: string; expectedDigest: string };

/** Check the exact PTB produced by prepareSuiTransfer, including which output
 * is transferred. A balance delta alone cannot describe all the commands. */
function directPayment(params: TransferParams, bytes: Uint8Array) {
  if (!isValidSuiAddress(params.sender) || !isValidSuiAddress(params.recipient) ||
      !/^[1-9]\d{0,19}$/.test(params.amount)) return null;
  const sender = normalizeSuiAddress(params.sender), recipient = normalizeSuiAddress(params.recipient);
  try {
    const data = TransactionDataBuilder.fromBytes(bytes);
    const { gasData, inputs, commands } = data;
    const split = commands[0]?.SplitCoins, transfer = commands[1]?.TransferObjects;
    const source = transfer?.objects[0];
    const amount = split?.amounts[0];
    if (sender === recipient || data.sender !== sender || gasData.owner !== sender ||
        !gasData.budget || BigInt(gasData.budget) <= 0n ||
        inputs.length !== 2 || commands.length !== 2 ||
        inputs[0]?.Pure?.bytes !== bcs.U64.serialize(params.amount).toBase64() ||
        inputs[1]?.Pure?.bytes !== bcs.Address.serialize(recipient).toBase64() ||
        split?.coin.$kind !== "GasCoin" || split.amounts.length !== 1 ||
        amount?.$kind !== "Input" || amount.Input !== 0 ||
        transfer?.address.$kind !== "Input" || transfer.address.Input !== 1 || transfer.objects.length !== 1 ||
        source?.$kind !== "NestedResult" || source.NestedResult[0] !== 0 || source.NestedResult[1] !== 0 ||
        compareBcsBytes(data.build(), bytes) !== 0) return null;
    return {
      sender, recipient, amount: params.amount, budget: String(gasData.budget),
      digest: TransactionDataBuilder.getDigestFromBytes(bytes),
    };
  } catch { return null; }
}

function matchResponse(expected: { sender: string; digest: string }, bytes: Uint8Array, response: Result, dryRun = false) {
  const success = response.$kind === "Transaction";
  if (!success && response.$kind !== "FailedTransaction") return null;
  const row = success ? response.Transaction : response.FailedTransaction;
  if (!row || !isValidSuiAddress(row.sender) || normalizeSuiAddress(row.sender) !== expected.sender ||
      !(row.bcs instanceof Uint8Array) || compareBcsBytes(bytes, row.bcs) !== 0 ||
      (row.digest !== expected.digest && !(dryRun && row.digest === undefined)) || row.effects?.transactionDigest !== expected.digest ||
      row.status?.success !== success || row.effects.status?.success !== success) return null;
  return { success, gas: row.effects.gasUsed, changes: row.balanceChanges };
}

export function checkSimulation(params: TransferParams, bytes: Uint8Array,
  response: Result & { gasPaymentMocked: boolean }): SimulationReport {
  const expected = directPayment(params, bytes);
  const observation = expected && matchResponse(expected, bytes, response, true);
  if (!expected || !observation) return { detail: {
    status: "unsupported", messages: ["Could not match the " + NETWORK_SHORT + " response to the exact transfer. No wallet prompt opened."],
  } };
  const detail = describeSimulation(params, { ...observation, gasPaymentMocked: response.gasPaymentMocked });
  if (detail.status !== "success" || detail.gasUsed === undefined) return { detail };
  if (BigInt(detail.gasUsed) > BigInt(expected.budget) ||
      BigInt(detail.gasSummary!.computation) > BigInt(expected.budget)) {
    return { detail: { status: "unsupported", messages: ["The simulated fees exceed the transaction’s gas budget."] } };
  }
  const transaction = Object.freeze({ ...expected, estimatedFee: detail.gasUsed });
  verified.set(transaction, new Uint8Array(bytes));
  return { detail, transaction };
}

/** The wallet has already been asked to submit. An exception, missing effects
 * or a different transaction is inconclusive. Never turn it into a retry. */
export function checkWalletResult(reviewed: ReviewedTransfer, response?: Result): WalletReport {
  const { sender, digest } = reviewed;
  const bytes = verified.get(reviewed);
  const observed = bytes && response && matchResponse(reviewed, bytes, response);
  if (!observed) return { status: "unresolved", sender, expectedDigest: digest };
  const fee = netGas(observed.gas);
  return { status: observed.success ? "success" : "failed", sender, digest, fee: fee?.toString() };
}

export interface ReceiptTarget {
  digest: string;
  recipient: string;
  amount: string;
}

export interface NodeReceipt extends Readonly<ReceiptTarget> {
  readonly status: "success" | "failed";
  readonly checkpoint: string;
  readonly timestampMs: number;
  readonly sender: string;
  readonly fee: string;
  readonly senderChange: string;
}

export type ReceiptProblem = "incomplete" | "different" | "balances" | "missing" | "unavailable";
export type ReceiptRead = NodeReceipt | { status: "unknown"; reason: ReceiptProblem };

// An exported or restored record can be compared with a fresh observation.
// It is never sufficient on its own to add an unaccounted payment.
const observations = new WeakSet<NodeReceipt>();
export function observedHere(receipt: NodeReceipt) {
  return observations.has(receipt);
}

/** Independent, read-only confirmation of the specific two-command payment.
 * The locally retained digest binds the sender, gas references and commands.
 * Recompute it from returned BCS, even when a successful status is present.
 * A failed direct payment is conclusive only with a gas-only sender change. */
export function checkTestnetReceipt(target: ReceiptTarget, result: Result): ReceiptRead {
  const incomplete = { status: "unknown", reason: "incomplete" } as const;
  const different = { status: "unknown", reason: "different" } as const;
  const row = result?.$kind === "Transaction" ? result.Transaction :
    result?.$kind === "FailedTransaction" ? result.FailedTransaction : null;
  if (!row?.effects || !row.status || !(row.bcs instanceof Uint8Array) ||
      !row.bcs.length || row.bcs.length > 128 * 1024 || !isValidSuiAddress(row.sender)) return incomplete;
  const { timestampMs, checkpoint } = row;
  if (typeof timestampMs !== "number" || !Number.isSafeInteger(timestampMs) || timestampMs <= 0 ||
      timestampMs > 8.64e15 || typeof checkpoint !== "string" ||
      !/^[1-9]\d{0,19}$/.test(checkpoint) || BigInt(checkpoint) > MAX_U64) return incomplete;
  const expected = directPayment({
    sender: row.sender, recipient: target.recipient, amount: target.amount,
  }, row.bcs);
  if (!expected || expected.digest !== target.digest) return different;
  const observed = matchResponse(expected, row.bcs, result);
  if (!observed) return different;
  const fee = netGas(observed.gas);
  const totals = suiChanges(observed.changes);
  if (fee === undefined || !observed.gas || !totals) return incomplete;
  const { sender, recipient, amount, digest, budget } = expected;
  const senderChange = -(observed.success ? BigInt(amount) : 0n) - fee;
  if (fee > BigInt(budget) || BigInt(observed.gas.computationCost) > BigInt(budget) ||
      totals.get(sender) !== senderChange || totals.size !== (observed.success ? 2 : 1) ||
      (observed.success && totals.get(recipient) !== BigInt(amount))) {
    return { status: "unknown", reason: "balances" };
  }
  const receipt: NodeReceipt = Object.freeze({
    status: observed.success ? "success" : "failed",
    sender, recipient, amount, digest, timestampMs, checkpoint,
    fee: fee.toString(), senderChange: senderChange.toString(),
  });
  observations.add(receipt);
  return receipt;
}
