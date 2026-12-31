import { integer, uint, YEAR_SECONDS } from "./money.ts";
import type { Batch, Source, Token } from "./model.ts";

// DeepBook Margin uses u64 raw token amounts and rates scaled by 10^9.
// Keep every intermediate floor in the same order as the Move functions.
const SCALE = 1_000_000_000n;
const MAX = (1n << 64n) - 1n;
const YEAR = BigInt(YEAR_SECONDS) * 1_000n;
const min = (a: bigint, b: bigint) => a < b ? a : b;
const u64 = (v: unknown) => BigInt(uint(v));
const mul = (a: bigint, b: bigint) => u64(a * b / SCALE);
const div = (a: bigint, b: bigint) => u64(a * SCALE / b);
function fraction(v: unknown) {
  const n = u64(v);
  if (n > SCALE) throw Error("Fraction exceeds one");
  return n;
}

export interface MarginCurve {
  base: string;
  slope: string;
  optimal: string;
  excess: string;
  spread: string;
}
export interface MarginState {
  supply: string;
  borrow: string;
  supplyShares: string;
  borrowShares: string;
  updatedAt: number;
  cash: string;
  supplyCap: string;
  maxUtilization: string;
  minBorrow: string;
  curve: MarginCurve;
  limiter: { enabled: boolean; available: string; capacity: string; refillPerMs: string; updatedAt: number };
}

export function marginRate(curve: MarginCurve, utilization: string) {
  const u = fraction(utilization), k = fraction(curve.optimal);
  const base = u64(curve.base), slope = u64(curve.slope), excess = u64(curve.excess);
  const borrow = u64(base + mul(min(k,u), slope) + mul(u > k ? u-k : 0n, excess));
  return { borrowApr: String(borrow), supplyApr: String(mul(mul(borrow,u), SCALE-fraction(curve.spread))) };
}

export function marginMetrics(state: MarginState, at: number) {
  integer(at, 1, Number.MAX_SAFE_INTEGER);
  const elapsed = BigInt(at-integer(state.updatedAt,1,at));
  const s = u64(state.supply), b = u64(state.borrow);
  const ss = u64(state.supplyShares), bs = u64(state.borrowShares);
  const cash = u64(state.cash), max = fraction(state.maxUtilization);
  const k = fraction(state.curve.optimal), spread = fraction(state.curve.spread);
  u64(state.supplyCap);
  u64(state.minBorrow);
  if (max < k || (b > 0n && bs === 0n)) throw Error("Inconsistent margin state");
  const utilization = b === 0n ? 0n : b >= s ? SCALE : div(b,s);
  const rates = marginRate(state.curve,String(utilization));
  const rate = u64(rates.borrowApr);
  // At a loss, debt can exceed supply. The interest curve caps utilization,
  // but the supplier rate is based on the full debt and uses a different floor.
  const supplyApr = b < s ? rates.supplyApr : s === 0n ? "0" :
    String(min(MAX,mul(rate,SCALE-spread)*b/s));
  const interest = mul(mul(b,rate),div(elapsed,YEAR));
  const fee = mul(interest,spread);
  const currentSupply = u64(s+interest)-fee, currentBorrow = u64(b+interest);
  const l = state.limiter;
  if (typeof l.enabled !== "boolean") throw Error("Missing withdrawal limiter");
  const refillMs = BigInt(at-integer(l.updatedAt,1,at));
  const capacity = u64(l.capacity), available = u64(l.available), refill = u64(l.refillPerMs);
  if (available > capacity) throw Error("Invalid withdrawal bucket");
  const bucket = l.enabled ? min(capacity,available+refill*refillMs) : MAX;
  return {
    utilization:String(utilization), borrowApr:rates.borrowApr, supplyApr,
    interest:String(interest), protocolFee:String(fee),
    accruedSupply:String(currentSupply), accruedBorrow:String(currentBorrow),
    supplyRatio:String(ss===0n ? SCALE : div(currentSupply,ss)),
    borrowRatio:String(bs===0n ? SCALE : div(currentBorrow,bs)),
    withdrawalLimit:l.enabled ? String(bucket) : undefined,
    withdrawalRoom:String(min(bucket,cash)), aboveOptimal:utilization>k,
    aboveMaximum:utilization>=max && b>0n, impaired:b>s,
  };
}

export interface MarginPool extends MarginState {
  network: "mainnet";
  protocol: "deepbook";
  id: string;
  asset: Token;
  table: string;
  entries: string;
  clock: number;
  source: Source;
  metrics: ReturnType<typeof marginMetrics>;
}
export interface MarginSupply {
  cap: string;
  pool: MarginPool;
  shares: string;
  amount: string;
  storedAmount: string;
  withdrawalRoom: string;
}
export interface MarginPortfolio extends Batch<MarginSupply> {
  owner: string;
  network: "mainnet";
  source: Source;
  caps: number;
}

export function supplierValue(pool: MarginPool, cap: string, shares: string): MarginSupply {
  const n = u64(shares), total = u64(pool.supplyShares);
  if (n === 0n || n > total) throw Error("Supply shares out of range");
  const amount = mul(n,u64(pool.metrics.supplyRatio));
  return { cap, pool, shares, amount:String(amount),
    storedAmount:String(mul(n,div(u64(pool.supply),total))),
    withdrawalRoom:String(min(amount,u64(pool.metrics.withdrawalRoom))) };
}

export function debtValue(pool: MarginPool, shares: string) {
  const n = u64(shares);
  if (n > u64(pool.borrowShares)) throw Error("Borrow shares out of range");
  return uint((n*u64(pool.metrics.borrowRatio)+SCALE-1n)/SCALE);
}
