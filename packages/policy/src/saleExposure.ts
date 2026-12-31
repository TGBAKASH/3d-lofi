import { MAX_U64, formatAmount } from "./amounts.ts";

export type Freshness = "missing" | "stale" | "future" | "current";

/** Milliseconds from the caller's trusted clock. A sample can be slightly
 * ahead of that clock. This is an age check, never a proof of provenance. */
export function freshness(observedAt: number | undefined, now: number): Freshness {
  const time = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8.64e15;
  if (!time(now) || (observedAt !== undefined && !time(observedAt))) throw new Error("Invalid observation time.");
  if (observedAt === undefined) return "missing";
  return observedAt < now - 90_000 ? "stale" : observedAt > now + 15_000 ? "future" : "current";
}

/** SUI transfers have no exchange leg. Never attach a sale price, AMM depth
 * or USD value to the principal. All amounts here are integer MIST. */
export interface TransferExposureInput {
  amount: string;
  gasBudget?: string;
  estimatedGas?: string; // Net of storage rebate, including negative fees.
  balance?: string;
  observedAt?: number;
  now: number;
  largeAt?: string;
  remaining?: string; // Principal-only spend limit.
}

function mist(value: string, positive = false, signed = false) {
  if (typeof value !== "string" || value.length > (signed ? 21 : 20) ||
      !(signed ? /^(?:0|-?[1-9]\d*)$/ : /^(?:0|[1-9]\d*)$/).test(value)) {
    throw new Error("Expected a canonical MIST amount.");
  }
  const amount = BigInt(value);
  if (amount > MAX_U64 || amount < -MAX_U64 || (positive && !amount)) throw new Error("MIST amount out of range.");
  return amount;
}

export function transferExposure(input: TransferExposureInput) {
  const amount = mist(input.amount, true);
  const budget = input.gasBudget === undefined ? null : mist(input.gasBudget, true);
  const estimatedGas = input.estimatedGas === undefined ? null : mist(input.estimatedGas, false, true);
  const balance = input.balance === undefined ? null : mist(input.balance);
  const time = freshness(input.observedAt, input.now);
  const balanceFreshness: Freshness = balance === null ? "missing" : time;
  const large = input.largeAt === undefined ? null : amount >= mist(input.largeAt);
  const exceedsRemaining = input.remaining === undefined ? null : amount > mist(input.remaining);
  const maximum = budget === null ? null : amount + budget;
  const estimate = estimatedGas === null ? null : amount + estimatedGas;
  const findings: string[] = [];
  const sui = (n: bigint) => formatAmount(n.toString(), "SUI") + " SUI";
  if (large) findings.push("The payment reaches the large-transfer threshold.");
  if (exceedsRemaining) findings.push("The principal exceeds the remaining spending limit.");
  if (maximum === null) findings.push("The gas budget is missing. Maximum debit is unknown.");
  else findings.push("The principal and full gas budget total " + sui(maximum) + ".");
  if (estimatedGas !== null && estimatedGas < 0n) {
    findings.push("The estimate includes a net storage credit of " + sui(-estimatedGas) + ". Do not count it as available funds.");
  }
  if (budget !== null && estimatedGas !== null && estimatedGas > budget) {
    findings.push("Estimated gas exceeds the transaction budget.");
  }
  const current = balanceFreshness === "current" ? balance : null;
  const after = current !== null && maximum !== null ? current - maximum : null;
  // Round concentration up to one basis point, keeping all monetary values
  // exact. Avoid a misleading percentage for a zero or vanishing balance.
  const ratio = current ? (amount * 10_000n + current - 1n) / current : null;
  const shareBps = ratio !== null && ratio <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(ratio) : null;
  if (current === null) {
    const reason = balanceFreshness === "stale" ? "stale" : balanceFreshness === "future" ? "dated ahead of this clock" : "missing";
    findings.push("A current balance could not be verified. Balance evidence is " + reason + ".");
  } else if (after !== null && after < 0n) {
    findings.push("The balance is " + sui(-after) + " short of the maximum debit.");
  } else if (current < amount) {
    findings.push("The principal exceeds the observed balance.");
  } else if (amount * 2n >= current) {
    findings.push("The payment uses at least half the observed balance before gas.");
  }
  return {
    advisory: true as const, amount: input.amount, maximumDebit: maximum?.toString() ?? null,
    estimatedDebit: estimate?.toString() ?? null, balanceFreshness, balanceAfterMax: after?.toString() ?? null,
    shareBps, large, exceedsRemaining, findings,
  };
}

export type TransferExposure = ReturnType<typeof transferExposure>;
