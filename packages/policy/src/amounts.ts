import { ASSETS, type AssetId } from "./types.ts";

const BASE_UNIT = /^\d+$/;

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
  const decimals = decimalsFor(asset);
  const parsed = parseAmount(value);
  if (parsed === null) return value;
  const negative = parsed < 0n;
  const abs = negative ? -parsed : parsed;
  const whole = abs / 10n ** BigInt(decimals);
  const frac = (abs % 10n ** BigInt(decimals)).toString().padStart(decimals, "0").replace(/0+$/, "");
  const text = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return negative ? `-${text}` : text;
}

/** Parses a decimal user input ("0.5") into base units without float error. */
export function toBaseUnits(input: string, asset: AssetId): string | null {
  const decimals = decimalsFor(asset);
  const trimmed = input.trim();
  if (!/^\d*(\.\d*)?$/.test(trimmed) || trimmed === "" || trimmed === ".") return null;
  const [whole = "0", frac = ""] = trimmed.split(".");
  if (frac.length > decimals) return null;
  const padded = frac.padEnd(decimals, "0");
  const combined = `${whole}${padded}`.replace(/^0+(?=\d)/, "");
  return combined === "" ? "0" : combined;
}
