import { bcs } from "@mysten/sui/bcs";
import { isValidTransactionDigest, normalizeStructTag } from "@mysten/sui/utils";
import { isValidSuiAddress, MAX_U64, normalizeSuiAddress } from "../../../../packages/policy/src/index.ts";
import type { SimDetail, TransferParams } from "./review.ts";
import { isRecord } from "./ledger.ts";
import { NETWORK_SHORT } from "./networkConfig.ts";

// Layout of the public citadel::citadel::Vault, in Move field order.
// UID, ID and Balance<SUI> each wrap one BCS value.
export const vaultStruct = bcs.struct("Vault", {
  id: bcs.Address, owner: bcs.Address, paused: bcs.bool(),
  perTxLimit: bcs.u64(), dailyLimit: bcs.u64(), spentToday: bcs.u64(),
  dayStart: bcs.u64(), nonce: bcs.u64(), balance: bcs.u64(),
});

export function decodeVault(data: { type: string; objectId: string; content: Uint8Array }, packageId: string, id: string) {
  if (!isValidSuiAddress(id) || !isValidSuiAddress(packageId) ||
      normalizeSuiAddress(data.objectId) !== normalizeSuiAddress(id) ||
      normalizeStructTag(data.type) !== normalizeStructTag(`${packageId}::citadel::Vault`)) {
    throw new Error("This object is not a vault from the configured Citadel package.");
  }
  const vault = vaultStruct.parse(data.content);
  if (normalizeSuiAddress(vault.id) !== normalizeSuiAddress(id) ||
      vaultStruct.serialize(vault).toBytes().byteLength !== data.content.byteLength) {
    throw new Error("The vault layout does not match the selected object.");
  }
  return vault;
}

export interface CitadelOnChainEvent {
  timestamp: string;
  digest: string;
  eventName: string;
  data: Record<string, unknown>;
}

export function readEvents(body: unknown, packageId: string): CitadelOnChainEvent[] {
  if (!isRecord(body) || (body.errors && (!Array.isArray(body.errors) || body.errors.length > 0)) ||
      !isRecord(body.data) || !isRecord(body.data.events) || !Array.isArray(body.data.events.nodes)) {
    throw new Error("The " + NETWORK_SHORT + " indexer did not return a complete event list.");
  }
  return body.data.events.nodes.map((event: unknown) => {
    if (!isRecord(event) || !isRecord(event.transaction) || !isRecord(event.contents) || !isRecord(event.contents.type) ||
        typeof event.contents.type.repr !== "string" || !event.contents.type.repr.startsWith(packageId + "::citadel::") ||
        typeof event.timestamp !== "string" || !Number.isFinite(Date.parse(event.timestamp)) ||
        typeof event.transaction.digest !== "string" || !isValidTransactionDigest(event.transaction.digest) ||
        !isRecord(event.contents.json)) throw new Error("The " + NETWORK_SHORT + " indexer sent an incomplete event.");
    return {
      timestamp: event.timestamp, digest: event.transaction.digest,
      eventName: event.contents.type.repr.split("::").at(-1)!, data: event.contents.json,
    };
  });
}

export function nativeSui(coinType: string) {
  return /^0x0*2::sui::SUI$/.test(coinType);
}

export type Gas = { computationCost: string; storageCost: string; storageRebate: string };
export type Change = { coinType: string; amount: string; address: string };

/** The non-refundable portion is already excluded from the rebate. Net gas
 * can be zero or a credit. Missing fields must never become a zero estimate. */
export function netGas(gas: Gas | undefined) {
  if (!gas || ![gas.computationCost, gas.storageCost, gas.storageRebate].every(n =>
    typeof n === "string" && /^\d{1,20}$/.test(n) && BigInt(n) <= MAX_U64)) return undefined;
  return BigInt(gas.computationCost) + BigInt(gas.storageCost) - BigInt(gas.storageRebate);
}

/** Aggregate only complete native SUI rows. A missing list must never be
 * interpreted as a zero fee or a failed payment with no balance change. */
export function suiChanges(changes?: Change[]) {
  if (!Array.isArray(changes) || !changes.length) return;
  const totals = new Map<string, bigint>();
  for (const b of changes) {
    if (!b || typeof b.amount !== "string" || !/^-?\d{1,39}$/.test(b.amount) ||
        !isValidSuiAddress(b.address) || typeof b.coinType !== "string" || !nativeSui(b.coinType)) return;
    const owner = normalizeSuiAddress(b.address);
    totals.set(owner, (totals.get(owner) ?? 0n) + BigInt(b.amount));
  }
  return totals;
}

export function describeSimulation(
  params: TransferParams,
  result: { success: boolean; gasPaymentMocked: boolean; gas?: Gas; changes?: Change[] },
): SimDetail {
  const { gas, changes } = result;
  if (!result.success) return { status: "failed", messages: ["The " + NETWORK_SHORT + " node rejected this transfer. Review the account and available SUI."] };
  if (result.gasPaymentMocked === true) return { status: "unsupported", messages: ["The node used substitute gas. Check that the wallet has " + NETWORK_SHORT + " SUI and try again."] };
  const gasUsed = netGas(gas);
  const totals = suiChanges(changes);
  if (result.gasPaymentMocked !== false || !gas || gasUsed === undefined || !totals) {
    return { status: "unsupported", messages: ["The node did not return complete SUI effects. Simulate again."] };
  }
  const sender = normalizeSuiAddress(params.sender), recipient = normalizeSuiAddress(params.recipient);
  if (totals.size !== 2 || sender === recipient || totals.get(recipient) !== BigInt(params.amount) ||
      totals.get(sender) !== -BigInt(params.amount) - gasUsed) {
    return { status: "failed", messages: ["The simulated balance changes differ from this transfer and its network fee."] };
  }
  return {
    status: "success", messages: ["The " + NETWORK_SHORT + " node confirmed the expected balance changes in a dry run."],
    gasUsed: String(gasUsed),
    gasSummary: { computation: gas.computationCost, storage: gas.storageCost, rebate: gas.storageRebate },
    balanceChanges: [sender, recipient].map(owner => ({
      coinType: "0x2::sui::SUI", amount: String(totals.get(owner)), owner,
    })),
  };
}
