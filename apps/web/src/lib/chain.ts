import { useCallback, useEffect, useState } from "react";
import { Transaction } from "@mysten/sui/transactions";
import { useCurrentAccount, useDAppKit, useWalletConnection } from "@mysten/dapp-kit-react";
import { CITADEL_PACKAGE_ID, DEMO_VAULT_ID, dAppKit } from "./sui";

const GRAPHQL_TESTNET = "https://graphql.testnet.sui.io/graphql";
const SUI_CLOCK = "0x6";

export interface ChainBalance {
  coinType: string;
  symbol: string;
  amount: string;
  decimals: number;
}

function symbolFor(coinType: string): { symbol: string; decimals: number } {
  if (coinType.endsWith("::sui::SUI")) return { symbol: "SUI", decimals: 9 };
  if (coinType.includes("USDC")) return { symbol: "USDC", decimals: 6 };
  return { symbol: coinType.split("::").pop() ?? "COIN", decimals: 9 };
}

export function useChainBalances(address: string | null) {
  const [balances, setBalances] = useState<ChainBalance[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!address) {
      setBalances([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const client = dAppKit.getClient("testnet");
      const res = await client.listBalances({ owner: address });
      const list = (res.balances ?? [])
        .filter((b) => BigInt(b.balance ?? "0") > 0n)
        .map((b) => {
          const meta = symbolFor(b.coinType);
          return { coinType: b.coinType, symbol: meta.symbol, decimals: meta.decimals, amount: b.balance };
        });
      setBalances(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load balances");
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { balances, loading, error, refresh };
}

export interface VaultChainState {
  exists: boolean;
  owner: string;
  paused: boolean;
  balance: string;
  perTxLimit: string;
  dailyLimit: string;
  spentToday: string;
  nonce: string;
}

export function useVaultState(vaultId: string = DEMO_VAULT_ID) {
  const [state, setState] = useState<VaultChainState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const client = dAppKit.getClient("testnet");
      const res = await client.getObject({ objectId: vaultId, include: { json: true } });
      const json = (res as { object?: { json?: Record<string, unknown> } }).object?.json;
      if (!json) {
        setState(null);
        return;
      }
      setState({
        exists: true,
        owner: String(json.owner ?? ""),
        paused: Boolean(json.paused),
        balance: String(json.balance ?? "0"),
        perTxLimit: String(json.per_tx_limit ?? "0"),
        dailyLimit: String(json.daily_limit ?? "0"),
        spentToday: String(json.spent_today ?? "0"),
        nonce: String(json.nonce_counter ?? "0"),
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to read vault");
    }
  }, [vaultId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { state, error, refresh };
}

export interface CitadelOnChainEvent {
  timestamp: string;
  digest: string;
  eventName: string;
  data: Record<string, unknown>;
}

/** Query real historical events emitted by citadel::citadel via Sui Testnet GraphQL. */
export async function fetchCitadelEvents(first = 20): Promise<CitadelOnChainEvent[]> {
  const query = `{
    events(first: ${first}, filter: { module: "${CITADEL_PACKAGE_ID}::citadel" }) {
      nodes {
        timestamp
        transaction { digest }
        contents {
          type { repr }
          json
        }
      }
    }
  }`;
  const res = await fetch(GRAPHQL_TESTNET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Sui GraphQL HTTP ${res.status}`);
  const body = (await res.json()) as {
    data?: {
      events?: {
        nodes?: {
          timestamp?: string;
          transaction?: { digest?: string };
          contents?: { type?: { repr?: string }; json?: Record<string, unknown> };
        }[];
      };
    };
  };
  return (body.data?.events?.nodes ?? []).map((n) => ({
    timestamp: n.timestamp ?? "",
    digest: n.transaction?.digest ?? "",
    eventName: n.contents?.type?.repr?.split("::").pop() ?? "Event",
    data: n.contents?.json ?? {},
  }));
}

export interface SimDetail {
  status: "success" | "failed" | "unsupported";
  messages: string[];
  gasUsed?: string;
  gasSummary?: { computation: string; storage: string; rebate: string };
  balanceChanges?: { coinType: string; amount: string; owner?: string }[];
}

/** Dry-run a SUI transfer from the connected address to a recipient with full gas/balance readout. */
export async function simulateSuiTransfer(params: {
  sender: string;
  recipient: string;
  amount: string;
}): Promise<SimDetail> {
  try {
    const client = dAppKit.getClient("testnet");
    const tx = new Transaction();
    tx.setSender(params.sender);
    const [coin] = tx.splitCoins(tx.gas, [params.amount]);
    tx.transferObjects([coin], params.recipient);
    const sim = await client.simulateTransaction({
      transaction: tx,
      include: { effects: true, balanceChanges: true },
    });
    const ok = sim.$kind === "Transaction";
    const txn = sim.Transaction ?? sim.FailedTransaction;
    const status = txn?.status;
    const gas = txn?.effects?.gasUsed as
      | { computationCost?: string; storageCost?: string; storageRebate?: string }
      | undefined;
    const gasTotal = gas
      ? (BigInt(gas.computationCost ?? "0") + BigInt(gas.storageCost ?? "0") - BigInt(gas.storageRebate ?? "0")).toString()
      : undefined;
    const balanceChanges = (
      (txn?.balanceChanges ?? []) as { coinType?: string; amount?: string; address?: string }[]
    ).map((b) => ({
      coinType: String(b.coinType ?? ""),
      amount: String(b.amount ?? "0"),
      owner: b.address,
    }));

    if (ok && status?.success !== false) {
      return {
        status: "success",
        messages: ["Dry run succeeded on Sui Testnet."],
        gasUsed: gasTotal,
        gasSummary: gas
          ? {
              computation: String(gas.computationCost ?? "0"),
              storage: String(gas.storageCost ?? "0"),
              rebate: String(gas.storageRebate ?? "0"),
            }
          : undefined,
        balanceChanges,
      };
    }
    return {
      status: "failed",
      messages: [status?.error?.message ?? (status?.error ? JSON.stringify(status.error) : "Dry run failed.")],
      gasUsed: gasTotal,
    };
  } catch (e) {
    return { status: "unsupported", messages: [e instanceof Error ? e.message : "Simulation endpoint unavailable"] };
  }
}

export interface TxResult {
  digest: string;
  status: "success" | "failed";
  error?: string;
}

async function signMoveTx(tx: Transaction): Promise<TxResult> {
  const result = await dAppKit.signAndExecuteTransaction({ transaction: tx });
  const txn = result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
  const digest = txn?.digest ?? "";
  const success = result.$kind === "Transaction" && txn?.status?.success !== false;
  return {
    digest,
    status: success ? "success" : "failed",
    error: success ? undefined : txn?.status?.error?.message,
  };
}

/** Execute a plain SUI transfer through the connected wallet (user signs). */
export async function executeSuiTransfer(params: {
  sender: string;
  recipient: string;
  amount: string;
}): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(params.sender);
  const [coin] = tx.splitCoins(tx.gas, [params.amount]);
  tx.transferObjects([coin], params.recipient);
  return signMoveTx(tx);
}

// ── Real On-Chain Move Vault Operations (citadel::citadel) ───────────────────

export async function createVaultOnChain(owner: string): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(owner);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::create_vault`,
    arguments: [tx.pure.address(owner), tx.object(SUI_CLOCK)],
  });
  return signMoveTx(tx);
}

export async function depositToVault(sender: string, vaultId: string, amountMist: string): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(sender);
  const [coin] = tx.splitCoins(tx.gas, [amountMist]);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::deposit`,
    arguments: [tx.object(vaultId), coin],
  });
  return signMoveTx(tx);
}

export async function setVaultPaused(sender: string, vaultId: string, paused: boolean): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::set_paused`,
    arguments: [tx.object(vaultId), tx.pure.bool(paused)],
  });
  return signMoveTx(tx);
}

export async function setVaultLimits(
  sender: string,
  vaultId: string,
  perTxMist: string,
  dailyMist: string,
): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::set_limits`,
    arguments: [tx.object(vaultId), tx.pure.u64(perTxMist), tx.pure.u64(dailyMist)],
  });
  return signMoveTx(tx);
}

export async function grantAgentOnChain(
  sender: string,
  vaultId: string,
  agentAddress: string,
  perTxMist: string,
  dailyMist: string,
): Promise<TxResult> {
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
  return signMoveTx(tx);
}

export async function toggleAgentOnChain(
  sender: string,
  vaultId: string,
  agentAddress: string,
  enabled: boolean,
): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::toggle_agent`,
    arguments: [tx.object(vaultId), tx.pure.address(agentAddress), tx.pure.bool(enabled)],
  });
  return signMoveTx(tx);
}

export async function revokeAgentOnChain(sender: string, vaultId: string, agentAddress: string): Promise<TxResult> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${CITADEL_PACKAGE_ID}::citadel::revoke_agent`,
    arguments: [tx.object(vaultId), tx.pure.address(agentAddress)],
  });
  return signMoveTx(tx);
}

export function explorerTxUrl(digest: string): string {
  return `https://suiscan.xyz/testnet/tx/${digest}`;
}
export function explorerObjectUrl(id: string): string {
  return `https://suiscan.xyz/testnet/object/${id}`;
}

export { CITADEL_PACKAGE_ID, DEMO_VAULT_ID, useCurrentAccount, useDAppKit, useWalletConnection };
