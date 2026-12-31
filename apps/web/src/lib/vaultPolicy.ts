import {
  formatAmount, isValidSuiAddress, normalizeSuiAddress, toBaseUnits,
  type AgentGrant, type AgentId, type VaultPolicy,
} from "../../../../packages/policy/src/index.ts";

export const sui = (n: string | bigint) => formatAmount(String(n), "SUI");
export type Limits = { perTx: string; daily: string; approval: string };

export function localLimits(policy: VaultPolicy): Limits {
  return {
    perTx: sui(policy.maxPerTx.SUI ?? "0"), daily: sui(policy.dailyMax.SUI ?? "0"),
    approval: sui(policy.humanApprovalAbove.SUI ?? "0"),
  };
}

/** Enter decimal SUI once, then compare and store integer MIST only. */
export function parseSui(value: string, label: string, allowZero = false): string {
  const amount = toBaseUnits(value, "SUI");
  if (amount === null || (!allowZero && amount === "0")) {
    throw new Error(label + " must be " + (allowZero ? "zero or " : "") +
      "a positive amount up to 18,446,744,073.709551615 SUI, with at most nine decimal places.");
  }
  return amount;
}

export function parseCeilings(perTx: string, daily: string) {
  const max = parseSui(perTx, "The per-transfer limit");
  const day = parseSui(daily, "The 24-hour limit");
  if (BigInt(max) > BigInt(day)) throw new Error("The per-transfer limit cannot exceed the 24-hour limit.");
  return { max, day };
}

type SuiRulePatch = {
  [K in "maxPerTx" | "dailyMax" | "humanApprovalAbove"]: VaultPolicy[K] & { SUI: string };
};

export function limitChanges(policy: VaultPolicy, edits: Limits): SuiRulePatch {
  const { max, day } = parseCeilings(edits.perTx, edits.daily);
  const approval = parseSui(edits.approval, "The approval threshold", true);
  if (BigInt(approval) > BigInt(max)) throw new Error("Set the approval threshold at or below the per-transfer limit.");
  return {
    maxPerTx: { ...policy.maxPerTx, SUI: max },
    dailyMax: { ...policy.dailyMax, SUI: day },
    humanApprovalAbove: { ...policy.humanApprovalAbove, SUI: approval },
  };
}

export function checkedAddress(value: string): string {
  if (!isValidSuiAddress(value)) throw new Error("Use 0x followed by 1 to 64 hexadecimal digits.");
  const address = normalizeSuiAddress(value);
  if (address === normalizeSuiAddress("0x0")) throw new Error("Choose an address other than the zero address.");
  return address;
}

export function recipientList(values: string[]) {
  return [...new Set(values.map(normalizeSuiAddress))];
}

export function addRecipient(policy: VaultPolicy, input: string) {
  const address = checkedAddress(input);
  const addresses = recipientList(policy.allowedRecipients);
  if (addresses.includes(address)) throw new Error("That address is already approved in this browser.");
  if (address === normalizeSuiAddress(policy.owner)) throw new Error("This address belongs to the local policy owner.");
  if (addresses.length >= 128) throw new Error("Remove an address before adding another. This list holds 128 recipients.");
  return [...addresses, address];
}

export function guardianStatus(grant: AgentGrant | undefined, now: number) {
  if (!grant) return "No grant";
  if (grant.revoked) return "Revoked";
  if (grant.expiresAt !== undefined && grant.expiresAt <= now) return "Expired";
  return grant.enabled ? "Enabled" : "Disabled";
}

export type GuardianEdit = { kind: "enable" | "disable" | "restore" | "revoke" } | { kind: "limit"; amount: string };

/** Retain restrictive asset, recipient and expiry fields through every local edit. */
export function editGuardian(policy: VaultPolicy, id: AgentId, change: GuardianEdit, now: number) {
  const grants = policy.agents.filter(g => g.agentId === id);
  if (grants.length > 1) throw new Error("This guardian has conflicting saved permissions.");
  const grant = grants[0];
  if (!grant) {
    if (change.kind !== "enable") throw new Error("Enable this guardian before changing its settings.");
    return [...policy.agents, { agentId: id, enabled: true, revoked: false }];
  }
  if (change.kind === "enable" && guardianStatus(grant, now) !== "Disabled") {
    throw new Error("Only a disabled, unexpired guardian can be enabled.");
  }
  const next = { ...grant };
  switch (change.kind) {
    case "enable": next.enabled = true; break;
    case "disable": next.enabled = false; break;
    case "revoke": next.enabled = false; next.revoked = true; break;
    case "restore": next.enabled = false; next.revoked = false; break;
    case "limit": {
      const limits = { ...next.maxPerTx };
      if (change.amount.trim()) {
        const cap = parseSui(change.amount, "The guardian limit");
        if (BigInt(cap) > BigInt(policy.maxPerTx.SUI ?? 0)) {
          throw new Error("A guardian limit cannot exceed the local per-transfer limit.");
        }
        limits.SUI = cap;
      } else delete limits.SUI;
      next.maxPerTx = Object.keys(limits).length ? limits : undefined;
      break;
    }
  }
  return policy.agents.map(g => g.agentId === id ? next : g);
}
