import { DAY, MAX_U64, normalizeSuiAddress, parseAmount } from "../../../../packages/policy/src/index.ts";
import type { decodeVault } from "./networkData.ts";
import type { GrantList, VaultGrant } from "./vaultGrants.ts";
import { sampleAddress } from "./addresses.ts";
import { NETWORK_LABEL, NETWORK_SHORT } from "./networkConfig.ts";
import { checkedAddress, parseCeilings, parseSui, sui } from "./vaultPolicy.ts";

export type Vault = ReturnType<typeof decodeVault>;
export const FRESH_MS = 60_000;
export const REVIEW_MS = 120_000;

export function vaultWindow(vault: Pick<Vault, "dayStart" | "spentToday">, now: number) {
  const start = Number(vault.dayStart);
  if (!Number.isSafeInteger(start) || start < 0 || start > 8.64e15 - DAY || start > now) return null;
  const resetAt = start + DAY;
  return { start, resetAt, eligible: now >= resetAt, storedSpend: vault.spentToday };
}

export function recentCheck(at: number, now: number) {
  return Number.isSafeInteger(at) && at > 0 && at <= now && now - at < FRESH_MS;
}

export function observedAge(at: number, now: number) {
  if (!at || !Number.isSafeInteger(at) || at > now) return "Age unavailable";
  const seconds = Math.floor((now - at) / 1000);
  if (seconds < 10) return "Just checked";
  if (seconds < 60) return "Checked " + seconds + "s ago";
  if (seconds < 3600) return "Checked " + Math.floor(seconds / 60) + "m ago";
  return "Checked " + Math.floor(seconds / 3600) + "h ago";
}

export const actionLabels = {
  create: "Create a vault", deposit: "Deposit SUI", pause: "Pause vault", resume: "Resume vault",
  limits: "Change vault limits", grant: "Grant spending access", disable: "Disable agent",
  enable: "Enable agent", revoke: "Revoke agent",
} as const;
export type ActionKind = keyof typeof actionLabels;
export const isAgentAction = (kind: ActionKind) =>
  kind === "grant" || kind === "enable" || kind === "disable" || kind === "revoke";
type Action =
  | { kind: "create" }
  | { kind: "deposit"; amount: string }
  | { kind: "pause" | "resume" }
  | { kind: "limits"; max: string; day: string }
  | { kind: "grant"; agent: string; max: string; day: string }
  | { kind: "enable" | "disable" | "revoke"; agent: string };

export interface ActionInput {
  kind: ActionKind;
  amount: string;
  agent: string;
  perTx: string;
  daily: string;
}

export interface ActionContext {
  sender: string | null;
  account: string | null;
  packageId: string;
  vaultId: string;
  vault: Vault | null;
  vaultCheckedAt: number;
  grantList: GrantList | null;
  grantsCheckedAt: number;
  walletSui: string | null;
  walletCheckedAt: number;
  exampleAddress: string;
}

export type ActionReview = {
  sender: string;
  packageId: string;
  at: number;
  vault: Vault | null;
  previousGrant: VaultGrant | null;
  action: Action;
};

export function isOwner(vault: Vault | null, wallet: string | null) {
  return !!wallet && !!vault && normalizeSuiAddress(wallet) === normalizeSuiAddress(vault.owner);
}

export function unavailable(kind: ActionKind, ctx: ActionContext, now: number) {
  if (!ctx.sender) return "Connect a " + NETWORK_SHORT + " wallet to prepare a vault action.";
  if (!ctx.account || normalizeSuiAddress(ctx.account) !== normalizeSuiAddress(ctx.sender)) {
    return "Choose the connected account on " + NETWORK_LABEL + ".";
  }
  if (!recentCheck(ctx.walletCheckedAt, now) || ctx.walletSui === null || parseAmount(ctx.walletSui) === null) {
    return "Refresh your wallet balance before preparing an action.";
  }
  if (BigInt(ctx.walletSui) <= 0n) return "The wallet needs " + NETWORK_SHORT + " SUI for network fees.";
  if (kind === "create") return "";
  const { vault, vaultId } = ctx;
  if (!vault || normalizeSuiAddress(vault.id) !== normalizeSuiAddress(vaultId) || !recentCheck(ctx.vaultCheckedAt, now)) {
    return "Refresh and verify the selected vault before continuing.";
  }
  // The published deposit entry point accepts funds from non-owners too.
  if (kind !== "deposit" && !isOwner(vault, ctx.sender)) return "Only the selected vault’s owner can make this change.";
  if (kind === "pause" && vault.paused) return "This vault is already paused.";
  if (kind === "resume" && !vault.paused) return "This vault is already active.";
  if (isAgentAction(kind) && (!ctx.grantList || ctx.grantList.vaultId !== normalizeSuiAddress(vaultId) ||
      !recentCheck(ctx.grantsCheckedAt, now))) return "Read the current grants for this vault before changing agent access.";
  return "";
}

function actionDetails(input: ActionInput, ctx: ActionContext): Action {
  const { kind } = input;
  if (kind === "create" || kind === "pause" || kind === "resume") return { kind };
  const vault = ctx.vault!;
  if (kind === "deposit") {
    const amount = parseSui(input.amount, "The deposit");
    if (BigInt(amount) >= BigInt(ctx.walletSui!)) throw new Error("Leave some " + NETWORK_SHORT + " SUI in your wallet for gas.");
    if (BigInt(amount) + BigInt(vault.balance) > MAX_U64) throw new Error("This deposit would exceed the vault’s balance limit.");
    return { kind, amount };
  }
  if (kind === "limits") {
    const limits = parseCeilings(input.perTx, input.daily);
    if (limits.max === vault.perTxLimit && limits.day === vault.dailyLimit) throw new Error("These limits already match the vault.");
    return { kind, ...limits };
  }
  const agent = checkedAddress(input.agent);
  if (agent === normalizeSuiAddress(ctx.sender!)) throw new Error("Use a distinct non-owner address for the agent.");
  if (sampleAddress(agent) || agent === normalizeSuiAddress(ctx.exampleAddress) || agent === normalizeSuiAddress(vault.id)) {
    throw new Error("Enter the agent’s own address. A sample recipient or vault ID cannot identify an agent.");
  }
  if (kind === "grant") {
    const limits = parseCeilings(input.perTx, input.daily);
    if (BigInt(limits.max) > BigInt(vault.perTxLimit)) throw new Error("The agent cap cannot exceed the current vault limit.");
    return { kind, agent, ...limits };
  }
  return { kind, agent };
}

export function prepareAction(input: ActionInput, ctx: ActionContext, now: number): ActionReview {
  const reason = unavailable(input.kind, ctx, now);
  if (reason) throw new Error(reason);
  const sender = checkedAddress(ctx.sender!);
  const packageId = checkedAddress(ctx.packageId);
  if (input.kind !== "create") checkedAddress(ctx.vaultId);
  const action = actionDetails(input, ctx);
  let previousGrant: VaultGrant | null = null;
  if ("agent" in action) {
    const existing = ctx.grantList!.grants.find(g => g.agent === action.agent);
    if (action.kind === "grant" && existing) throw new Error("This address already has a grant on the selected vault.");
    if (action.kind !== "grant" && !existing) throw new Error("This address has no grant on the selected vault.");
    if (action.kind === "enable" && existing?.enabled) throw new Error("This grant is already enabled.");
    if (action.kind === "disable" && !existing?.enabled) throw new Error("This grant is already disabled.");
    previousGrant = existing ? { ...existing } : null;
  }
  return { sender, packageId, at: now, vault: action.kind === "create" ? null : { ...ctx.vault! }, previousGrant, action };
}

/** Re-derive the exact action after refreshing the observed vault and account.
 * A changed object or an expired review must return to the user for review. */
export function assertCurrent(
  review: ActionReview, input: ActionInput, ctx: ActionContext, acknowledged: boolean, now: number,
) {
  if (!acknowledged) throw new Error("Review and confirm the action first.");
  if (!Number.isSafeInteger(review.at) || review.at > now || now - review.at >= REVIEW_MS) {
    throw new Error("This review expired. Prepare it again.");
  }
  if (review.action.kind !== input.kind) throw new Error("The selected action changed. Prepare a new review.");
  const current = prepareAction(input, ctx, now);
  if (current.sender !== review.sender || current.packageId !== review.packageId ||
      JSON.stringify(current.action) !== JSON.stringify(review.action) ||
      JSON.stringify(current.previousGrant) !== JSON.stringify(review.previousGrant) ||
      JSON.stringify(current.vault) !== JSON.stringify(review.vault)) {
    throw new Error("The vault, grant, action or account changed. Check the latest values and review again.");
  }
}

export function describeAction(review: ActionReview) {
  const { action, vault } = review;
  switch (action.kind) {
    case "create": return {
      method: "create_vault", effect: "Creates a new shared vault owned by the connected account. No funds are deposited.",
    };
    case "deposit": return {
      method: "deposit",
      effect: "Moves " + sui(action.amount) + " SUI from your wallet to this vault. " +
        (isOwner(vault, review.sender) ? "The vault’s rules apply to withdrawals." :
          "You do not own this vault. Depositing gives you no withdrawal rights."),
    };
    case "pause": return {
      method: "set_paused", effect: "Pauses vault spending and new proposals. Deposits and local transfers are separate.",
    };
    case "resume": return {
      method: "set_paused", effect: "Resumes vault spending. Existing agents may immediately use their permissions.",
    };
    case "limits": return {
      method: "set_limits", effect: "Replaces the vault’s shared limits. The local policy and existing agent caps stay unchanged.",
    };
    case "grant": return {
      method: "grant_agent",
      effect: "Requests a grant for this address. The local design permits proposals with owner execution only. The published package may grant independent execution.",
    };
    case "enable": return {
      method: "toggle_agent", effect: "Enables the recorded grant. Its actual scope and expiry depend on the published package.",
    };
    case "disable": return {
      method: "toggle_agent", effect: "Disables the agent’s spending access. The owner can enable it again.",
    };
    case "revoke": return {
      method: "revoke_agent", effect: "Removes the grant. A new grant is required to restore spending access.",
    };
  }
}
