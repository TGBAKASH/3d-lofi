import {
  isValidSuiAddress, MAX_U64, normalizeSuiAddress, parseAmount, toBaseUnits,
} from "../../../../packages/policy/src/index.ts";
import { recentCheck, vaultWindow, type Vault } from "./vaultActions.ts";
import { NETWORK_SHORT } from "./networkConfig.ts";
import type { GrantList, VaultGrant } from "./vaultGrants.ts";

type Observation = { checkedAt: number; loading: boolean; error: string | null };
export type VaultObservations = {
  vaultId: string;
  vault: Observation & { state: Vault | null };
  grants: Observation & { list: GrantList | null };
};

export type LimitName = "balance" | "perTransfer" | "shared" | "agent";
export type CapacityLimit = { name: LimitName; stored: bigint; reset: bigint };
type Unavailable = { status: "unknown"; message: string };
export type PaymentCapacity = {
  status: "measured";
  paused: boolean;
  agent: VaultGrant | null;
  resetAt: number;
  elapsed: boolean;
  balance: bigint;
  allowance: bigint;
  periodLimit: bigint;
  limits: CapacityLimit[];
  /** Maximum single payment in MIST, including pause and grant status. */
  stored: bigint;
  reset: bigint;
};

function isU64(value: string) {
  if (typeof value !== "string" || value.length > 20) return false;
  const amount = parseAmount(value);
  return amount !== null && amount <= MAX_U64;
}

const unavailable = (message: string): Unavailable => ({ status: "unknown", message });

/** Compare two conditional amounts instead of trusting the browser clock to
 * advance the on-chain counter. The caller supplies existing reads only. A
 * failed or missing grant read must never default an agent to the owner path.
 */
export function paymentCapacity(
  { vaultId, vault, grants }: VaultObservations, executor: string | null, now: number,
): PaymentCapacity | Unavailable {
  const state = vault.state;
  if (vault.loading) return unavailable("Waiting for the " + NETWORK_SHORT + " vault read.");
  if (vault.error || !state || !isValidSuiAddress(vaultId) || !isValidSuiAddress(state.id) ||
      normalizeSuiAddress(state.id) !== normalizeSuiAddress(vaultId)) {
    return unavailable("Refresh the selected vault to check its balance and limits.");
  }
  if (!Number.isSafeInteger(now) || now < vault.checkedAt || now > 8.64e15) {
    return unavailable("Check this device’s clock, then refresh the vault.");
  }
  if (!recentCheck(vault.checkedAt, now)) return unavailable("Refresh the vault. This estimate needs a read under a minute old.");
  if (![state.balance, state.dailyLimit, state.perTxLimit, state.spentToday, state.dayStart].every(isU64) ||
      typeof state.paused !== "boolean") return unavailable("The vault values are incomplete. Refresh the vault.");
  const period = vaultWindow(state, now);
  if (!period || period.start > vault.checkedAt) {
    return unavailable("The period start conflicts with the vault read. Check the device clock and refresh.");
  }

  let agent: VaultGrant | null = null;
  if (executor !== null) {
    if (grants.loading) return unavailable("Waiting for the selected vault’s grants.");
    if (grants.error || !grants.list || grants.list.vaultId !== normalizeSuiAddress(vaultId) ||
        !recentCheck(grants.checkedAt, now)) {
      return unavailable("Refresh the grants for this vault. Agent estimates need a separate read under a minute old.");
    }
    const matches = grants.list.grants.filter(g => g.agent === executor);
    if (!isValidSuiAddress(executor) || matches.length !== 1) {
      return unavailable("This agent is missing from the latest verified list. Select another path or refresh grants.");
    }
    agent = matches[0]!;
    if (typeof agent.enabled !== "boolean" || ![agent.perTxCap, agent.dailyCap, agent.grantedAt].every(isU64) ||
        BigInt(agent.grantedAt) > BigInt(grants.checkedAt)) {
      return unavailable("The grant values or time are inconsistent. Check the device clock and refresh grants.");
    }
  }

  const balance = BigInt(state.balance), periodLimit = BigInt(state.dailyLimit);
  const perTransfer = BigInt(state.perTxLimit), spent = BigInt(state.spentToday);
  // The owner can reduce a limit below the existing counter. No unsigned
  // subtraction or spent + amount sum is needed to test the remaining room.
  const allowance = spent < periodLimit ? periodLimit - spent : 0n;
  const limits: CapacityLimit[] = [
    { name: "balance", stored: balance, reset: balance },
    { name: "perTransfer", stored: perTransfer, reset: perTransfer },
    { name: "shared", stored: allowance, reset: periodLimit },
  ];
  if (agent) {
    const cap = BigInt(agent.perTxCap);
    // Upper bound from legacy grant fields only. No claim of authority or
    // current grant headroom without revision, expiry and spending metadata.
    limits.push({ name: "agent", stored: cap, reset: cap });
  }
  const ceiling = (when: "stored" | "reset") => state.paused || agent?.enabled === false ? 0n :
    limits.reduce((n, row) => row[when] < n ? row[when] : n, MAX_U64);
  return {
    status: "measured", paused: state.paused, agent, elapsed: period.eligible, resetAt: period.resetAt,
    balance, allowance, periodLimit, limits, stored: ceiling("stored"), reset: ceiling("reset"),
  };
}

/** Compare one positive u64 payment. A null remainder means the modeled
 * payment would fail in that period and cannot consume hypothetical funds. */
export function compareVaultPayment(capacity: PaymentCapacity, input: string) {
  // A browser maxlength can truncate a paste into a different, valid amount.
  // Preserve the user's field and reject excessive input before conversion.
  if (input.length > 40) return null;
  const raw = toBaseUnits(input, "SUI");
  if (raw === null || raw === "0") return null;
  const amount = BigInt(raw);
  const stored = amount <= capacity.stored;
  const reset = amount <= capacity.reset;
  return {
    amount, stored, reset,
    balanceAfter: reset ? capacity.balance - amount : null,
    storedAfter: stored ? capacity.allowance - amount : null,
    resetAfter: reset ? capacity.periodLimit - amount : null,
    gaps: capacity.limits.filter(l => amount > l.stored).map(l => ({
      name: l.name, shortBy: amount - l.stored,
    })),
  };
}
