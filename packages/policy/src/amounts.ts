import { ASSETS, type AssetId } from "./types.ts";

const BASE_UNIT = /^\d+$/;
export const MAX_U64 = (1n << 64n) - 1n;

export function parseAmount(value: string): bigint | null {
  if (typeof value !== "string" || !BASE_UNIT.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

export function maxAmount(a: string, b: string): string {
  const x = parseAmount(a);
  const y = parseAmount(b);
  if (x === null) return b;
  if (y === null) return a;
  return (x >= y ? x : y).toString();
}

export function minAmount(a: string, b: string): string {
  const x = parseAmount(a);
  const y = parseAmount(b);
  if (x === null) return b;
  if (y === null) return a;
  return (x <= y ? x : y).toString();
}

export function addAmounts(a: string, b: string): string {
  const x = parseAmount(a) ?? 0n;
  const y = parseAmount(b) ?? 0n;
  return (x + y).toString();
}

export function amountToFloat(value: string, decimals: number): number {
  const parsed = parseAmount(value);
  if (parsed === null) return 0;
  return Number(parsed) / 10 ** decimals;
}

export function decimalsFor(asset: AssetId): number {
  return ASSETS[asset]?.decimals ?? 9;
}

export function formatAmount(value: string, asset: AssetId): string {
  // Chain balance changes are signed. Transfer amounts and limits remain unsigned.
  const parsed = parseAmount(value.startsWith("-") ? value.slice(1) : value);
  if (parsed === null) return value;
  if (!Object.hasOwn(ASSETS, asset)) return `${value} base units`;
  const decimals = decimalsFor(asset);
  const scale = 10n ** BigInt(decimals);
  const whole = parsed / scale;
  const frac = (parsed % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const text = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return parsed !== 0n && value.startsWith("-") ? `-${text}` : text;
}

/** Convert a decimal input to one Move u64. Aggregates can still exceed u64. */
export function toBaseUnits(input: string, asset: AssetId): string | null {
  if (!Object.hasOwn(ASSETS, asset)) return null;
  const decimals = decimalsFor(asset);
  const trimmed = input.trim();
  if (!/^\d*(\.\d*)?$/.test(trimmed) || trimmed === "" || trimmed === ".") return null;
  const [whole = "0", frac = ""] = trimmed.split(".");
  if (frac.length > decimals) return null;
  const padded = frac.padEnd(decimals, "0");
  const combined = `${whole}${padded}`.replace(/^0+(?=\d)/, "");
  return combined.length <= 20 && BigInt(combined) <= MAX_U64 ? combined : null;
}
