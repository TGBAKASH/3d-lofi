import { useQuery } from "@tanstack/react-query";
import { Transaction } from "@mysten/sui/transactions";
import { compareBcsBytes } from "@mysten/sui/bcs";
import { inspectPtb, PTB_INCLUDE, type PtbReport } from "../../../../packages/policy/src/ptb.ts";
import { CHAIN_GENESIS, mist } from "../../../../packages/policy/src/rulebook.ts";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { normalizeSuiAddress } from "../../../../packages/policy/src/index.ts";
import { ACTIVE_GRAPHQL, ACTIVE_NETWORK, CITADEL_PACKAGE_ID, DEFAULT_VAULT_ID, NETWORK_LABEL, dAppKit } from "./sui";
import { decodeVault, nativeSui, readEvents } from "./networkData";
import { GRANT_PAGE_SIZE, readGrantList } from "./vaultGrants";
import type { TransferParams } from "./review";
import {
  checkSimulation, checkTestnetReceipt, type SimulationReport, type ReceiptRead, type ReceiptTarget,
} from "./transferReceipt";

export type { CitadelOnChainEvent } from "./networkData";
const SUI_CLOCK = "0x6";
const signalWithTimeout = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(10_000)]);

export function useChainBalances(address: string | null) {
  const q = useQuery({
    queryKey: ["sui-balances", address],
    enabled: Boolean(address), retry: false, staleTime: 30_000, gcTime: 0, networkMode: "always",
    queryFn: async ({ signal }) => {
      const client = dAppKit.getClient(ACTIVE_NETWORK);
      const timeout = signalWithTimeout(signal);
      const balances = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const result = await client.listBalances({ owner: address!, cursor, signal: timeout });
        for (const item of result.balances) {
          if (BigInt(item.balance) <= 0n) continue;
          const isSui = nativeSui(item.coinType);
          balances.push({
            coinType: item.coinType, amount: item.balance,
            symbol: isSui ? "SUI" : item.coinType.split("::").at(-1) ?? "Coin", isSui,
          });
        }
        if (!result.hasNextPage) return balances;
        if (!result.cursor || result.cursor === cursor) break;
        cursor = result.cursor;
      }
      throw new Error("Incomplete balance list");
    },
  });
  return {
    balances: address && !q.isError ? q.data ?? [] : [],
    loading: q.isFetching, refresh: q.refetch, checkedAt: q.dataUpdatedAt,
    error: q.isError ? "Wallet balances unavailable. Check your connection and retry." : null,
  };
}

export function useVaultState(vaultId: string = DEFAULT_VAULT_ID) {
  const q = useQuery({
    queryKey: ["citadel-vault", CITADEL_PACKAGE_ID, vaultId], retry: false, staleTime: 30_000, networkMode: "always",
    queryFn: async ({ signal }) => {
      const { object } = await dAppKit.getClient(ACTIVE_NETWORK).getObject({
        objectId: vaultId, include: { content: true }, signal: signalWithTimeout(signal),
      });
      return decodeVault(object, CITADEL_PACKAGE_ID, vaultId);
    },
  });
  return {
    state: q.isError ? null : q.data ?? null, loading: q.isFetching,
    error: q.isError ? "Could not verify this vault on " + NETWORK_LABEL + ". Check the object ID or retry." : null,
    refresh: q.refetch, checkedAt: q.dataUpdatedAt,
  };
}

/** Only a user request loads grants. Keep them out of the browser ledger. */
export function useVaultGrants(vaultId: string) {
  const q = useQuery({
    queryKey: ["citadel-grants", CITADEL_PACKAGE_ID, vaultId],
    enabled: false, retry: false, gcTime: 0, networkMode: "always",
    queryFn: async ({ signal }) => {
      const client = dAppKit.getClient(ACTIVE_NETWORK);
      const timeout = signalWithTimeout(signal);
      return readGrantList(vaultId, CITADEL_PACKAGE_ID, cursor => client.listDynamicFields({
        parentId: vaultId, cursor, limit: GRANT_PAGE_SIZE, include: { value: true }, signal: timeout,
      }));
    },
  });
  return {
    list: q.isError ? null : q.data ?? null, loading: q.isFetching,
    error: q.isError ? "Could not verify the full grant list. Check your connection and try again." : null,
    refresh: q.refetch, checkedAt: q.dataUpdatedAt,
  };
}

export async function fetchCitadelEvents(signal: AbortSignal) {
  const query = `{
    events(last: 25, filter: { module: "${CITADEL_PACKAGE_ID}::citadel" }) {
      nodes { timestamp transaction { digest } contents { type { repr } json } }
    }
  }`;
  const res = await fetch(ACTIVE_GRAPHQL, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }), signal: signalWithTimeout(signal),
  });
  if (!res.ok) throw new Error(NETWORK_LABEL + " event query failed.");
  return readEvents(await res.json(), CITADEL_PACKAGE_ID).sort((a,b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

/** One explicit lookup. Never poll, broadcast, connect a wallet or upload a
 * review to check its status. Only the digest is sent to the Testnet node. */
export async function readTransferReceipt(target: ReceiptTarget, signal: AbortSignal): Promise<ReceiptRead> {
  if (target.digest.length > 44 || !isValidTransactionDigest(target.digest)) {
    return { status: "unknown", reason: "different" };
  }
  try {
    const result = await dAppKit.getClient(ACTIVE_NETWORK).getTransaction({
      digest: target.digest, include: { effects: true, balanceChanges: true, bcs: true },
      signal: signalWithTimeout(signal),
    });
    signal.throwIfAborted();
    return checkTestnetReceipt(target, result);
  } catch (error) {
    const missing = error instanceof Error && "reason" in error && error.reason === "notFound";
    return { status: "unknown", reason: missing ? "missing" : "unavailable" };
  }
}

/** Resolve gas once, then simulate the complete transaction. A checked result
 * must echo the same bytes, sender and digest as the requested payment. */
export async function prepareSuiTransfer(params: TransferParams, signal: AbortSignal):
  Promise<SimulationReport> {
  try {
    const client = dAppKit.getClient(ACTIVE_NETWORK);
    const tx = new Transaction();
    tx.setSender(params.sender);
    const [coin] = tx.splitCoins(tx.gas, [params.amount]);
    tx.transferObjects([coin], params.recipient);
    const transaction = await tx.build({ client });
    signal.throwIfAborted();
    const sim = await client.simulateTransaction({
      transaction, signal, checksEnabled: true, doGasSelection: false,
      include: { effects: true, balanceChanges: true, bcs: true },
    });
    return checkSimulation(params, transaction, sim);
  } catch {
    return { detail: { status: "unsupported", messages: [
      "Could not prepare a " + NETWORK_LABEL + " transfer. Check the connection and available SUI for the amount and gas.",
    ] } };
  }
}

export interface VaultSimulation {
  report: PtbReport;
  status: "success" | "failed";
  changedObjects: number;
  fee: string;
  at: number;
}

/** Privileged Move calls have no signed route. Require a canonical echo and
 * matching sender, call and effects digest even for a read-only dry run.
 * A provider report is never treated as a verified payment or a receipt. */
async function simulateVault(tx: Transaction, method: string): Promise<VaultSimulation> {
  const client = dAppKit.getClient(ACTIVE_NETWORK);
  const signal = AbortSignal.timeout(15_000);
  const sender = tx.getData().sender;
  const { response: anchor } = await client.ledgerService.getServiceInfo({}, { abort: signal });
  const time = Number(anchor.timestamp?.seconds) * 1000 + Math.floor(Number(anchor.timestamp?.nanos)/1e6);
  if (!sender || anchor.chain !== ACTIVE_NETWORK || anchor.chainId !== CHAIN_GENESIS[ACTIVE_NETWORK] ||
      !mist(String(anchor.epoch), true) || !Number.isSafeInteger(time) || time > Date.now()+15_000 || time < Date.now()-90_000)
    throw new Error(NETWORK_LABEL + " checkpoint unavailable.");
  tx.setExpiration({ Epoch: String(anchor.epoch) });
  const bytes = await tx.build({ client });
  signal.throwIfAborted();
  const report = inspectPtb(bytes);
  const call = report.moveCalls[0];
  if (!report.decoded || !report.digest || report.sender !== normalizeSuiAddress(sender) || report.gasOwner !== report.sender ||
      report.expiration?.maxEpoch !== String(anchor.epoch) || !report.gasPayments.length ||
      !call || report.moveCalls.length !== 1 || call.packageId !== normalizeSuiAddress(CITADEL_PACKAGE_ID) ||
      call.module !== "citadel" || call.function !== method ||
      report.commands.map(c=>c.kind).join(",") !== (method === "deposit" ? "SplitCoins,MoveCall" : "MoveCall"))
    throw new Error("The resolved vault command differs.");
  const sim = await client.simulateTransaction({transaction:bytes, include:PTB_INCLUDE, signal,
    doGasSelection:false, checksEnabled:true});
  const success = sim.$kind === "Transaction";
  const row = success ? sim.Transaction : sim.FailedTransaction;
  if (!row || sim.gasPaymentMocked !== false || row.sender !== report.sender || !(row.bcs instanceof Uint8Array) ||
      compareBcsBytes(row.bcs,bytes) || row.digest !== undefined && row.digest !== report.digest ||
      row.effects?.transactionDigest !== report.digest || row.status?.success !== success ||
      row.effects.status?.success !== success || !Array.isArray(row.effects.changedObjects))
    throw new Error("Incomplete simulation evidence.");
  const g=row.effects.gasUsed;
  if (!g || ![g.computationCost,g.storageCost,g.storageRebate,g.nonRefundableStorageFee].every(n=>mist(n,true)))
    throw new Error("No complete gas report.");
  const fee=String(BigInt(g.computationCost)+BigInt(g.storageCost)-BigInt(g.storageRebate));
  return { report, status:success?"success":"failed", changedObjects:row.effects.changedObjects.length, fee, at:Date.now() };
}

export async function previewVaultCreation(owner: string): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(owner);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::create_vault`,
    arguments: [tx.pure.address(owner), tx.object(SUI_CLOCK)],
  });
  return simulateVault(tx, "create_vault");
}

export async function previewVaultDeposit(sender: string, vaultId: string, amountMist: string): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(sender);
  const [coin] = tx.splitCoins(tx.gas, [amountMist]);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::deposit`,
    arguments: [tx.object(vaultId), coin],
  });
  return simulateVault(tx, "deposit");
}

export async function previewVaultPause(sender: string, vaultId: string, paused: boolean): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::set_paused`,
    arguments: [tx.object(vaultId), tx.pure.bool(paused)],
  });
  return simulateVault(tx, "set_paused");
}

export async function previewVaultLimits(
  sender: string,
  vaultId: string,
  perTxMist: string,
  dailyMist: string,
): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::set_limits`,
    arguments: [tx.object(vaultId), tx.pure.u64(perTxMist), tx.pure.u64(dailyMist)],
  });
  return simulateVault(tx, "set_limits");
}

export async function previewAgentGrant(
  sender: string,
  vaultId: string,
  agentAddress: string,
  perTxMist: string,
  dailyMist: string,
): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::grant_agent`,
    arguments: [
      tx.object(vaultId),
      tx.pure.address(agentAddress),
      tx.pure.u64(perTxMist),
      tx.pure.u64(dailyMist),
      tx.object(SUI_CLOCK),
    ],
  });
  return simulateVault(tx, "grant_agent");
}

export async function previewAgentToggle(
  sender: string,
  vaultId: string,
  agentAddress: string,
  enabled: boolean,
): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::toggle_agent`,
    arguments: [tx.object(vaultId), tx.pure.address(agentAddress), tx.pure.bool(enabled)],
  });
  return simulateVault(tx, "toggle_agent");
}

export async function previewAgentRevocation(sender: string, vaultId: string, agentAddress: string): Promise<VaultSimulation> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::revoke_agent`,
    arguments: [tx.object(vaultId), tx.pure.address(agentAddress)],
  });
  return simulateVault(tx, "revoke_agent");
}

export function explorerTxUrl(digest: string): string {
  return `https://suiscan.xyz/${ACTIVE_NETWORK}/tx/${digest}`;
}
export function explorerObjectUrl(id: string): string {
  return `https://suiscan.xyz/${ACTIVE_NETWORK}/object/${id}`;
}
