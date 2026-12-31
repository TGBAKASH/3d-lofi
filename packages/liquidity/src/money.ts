import { Decimal } from "decimal.js";
import type { Holding, Token } from "./model.ts";

// Local constructor. No global configuration changes to SDK arithmetic.
export const D = Decimal.clone({ precision: 86, rounding: Decimal.ROUND_HALF_EVEN, toExpNeg: -100, toExpPos: 120 });
export type Dec = Decimal;
export type Numeric = Decimal.Value;
export const Q64 = 1n << 64n;
export const YEAR_SECONDS = 31_536_000;
export const DAY = 86_400_000;
export function uint(v: unknown, bits = 64): string {
  const s = typeof v === "number" && Number.isSafeInteger(v) || typeof v === "bigint" ? String(v) : v;
  if (typeof s !== "string" || s.length > 78 || !/^(0|[1-9]\d*)$/.test(s) || BigInt(s) >= 1n << BigInt(bits))
    throw Error("Invalid unsigned amount");
  return s;
}
export function integer(v: unknown, min: number, max: number): number {
  const n = typeof v === "string" && /^-?\d{1,16}$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) throw Error("Invalid integer");
  return n;
}
export function decimal(v: unknown, signed = false): Decimal {
  if (typeof v === "number" && Number.isSafeInteger(v)) v = String(v);
  if (typeof v !== "string" || v.length > 120 || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d{1,2})?$/.test(v))
    throw Error("Enter a decimal amount");
  const n = new D(v);
  if ((!signed && n.isNegative()) || n.e > 78 || n.e < -90 || n.sd() > 86) throw Error("Amount outside supported bounds");
  return n;
}
export function positive(v: unknown) {
  const n = decimal(v);
  if (n.isZero()) throw Error("Amount must be positive");
  return n;
}
export function optional(v: unknown) {
  if (v == null || v === "") return undefined;
  try { return decimal(v).toFixed(); } catch { return undefined; }
}
export function scale(decimals: number) { return new D(10).pow(integer(decimals, 0, 38)); }
export function units(raw: string | bigint, decimals: number) {
  return new D(uint(raw, 256)).div(scale(decimals)).toFixed();
}
export function rawAmount(value: string, decimals: number): string {
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw Error("Use plain decimal units");
  const raw = decimal(value).mul(scale(decimals));
  if (!raw.isInteger()) throw Error("More decimal places than the asset supports");
  return uint(raw.toFixed());
}
export function holding(token: Token, raw: string | bigint): Holding {
  const qty = units(raw, token.decimals);
  return { token, raw: String(raw), units: qty, usd: token.usd ? new D(qty).mul(token.usd).toFixed() : qty === "0" ? "0" : undefined };
}
export function totalUsd(items: Holding[]): string | undefined {
  if (!items.length || items.some(i => i.usd === undefined)) return;
  return items.reduce((n, h) => n.plus(h.usd!), new D(0)).toFixed();
}
export function sum(values: readonly Numeric[]): Decimal { return values.reduce<Decimal>((total, n) => total.plus(n), new D(0)); }
export function percent(part: Numeric, whole: Numeric): string | undefined {
  const total = new D(whole);
  return total.isPositive() && !total.isZero() ? new D(part).mul(100).div(total).toFixed() : undefined;
}
export function address(v: unknown, short = false) {
  if (typeof v !== "string" || !(short ? /^(?:0x)?[0-9a-fA-F]{1,64}$/ : /^0x[0-9a-fA-F]{64}$/).test(v)) throw Error("Invalid Sui address");
  const id = "0x" + v.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  if (BigInt(id) === 0n) throw Error("Zero address");
  return id;
}
export function coinType(v: unknown) {
  if (typeof v !== "string" || v.length > 318) throw Error("Invalid coin type");
  const parts = v.split("::");
  if (parts.length !== 3 || !parts.slice(1).every(s => /^[a-zA-Z_][a-zA-Z0-9_]{0,119}$/.test(s))) throw Error("Unsupported coin type");
  return [address(parts[0], true), ...parts.slice(1)].join("::");
}
export function signedTick(input: unknown) {
  return integer(Number(BigInt.asIntN(32, BigInt(uint(input, 32)))), -443636, 443636);
}
export const SUI = coinType("0x2::sui::SUI");
export const USDC = coinType("0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC");
export const pairName = (pool: {a: Token; b: Token}) => pool.a.symbol + " / " + pool.b.symbol;
export function short(id: string) { return id.length > 17 ? id.slice(0, 8) + "…" + id.slice(-6) : id; }
