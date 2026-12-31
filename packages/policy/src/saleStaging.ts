import type { SaleAnalysis } from "./executionCapacity.ts";
import { BPS, ceil, LOT, MINIMUM, VALUE } from "./saleMath.ts";
import { walk } from "./saleStress.ts";

export interface Stage {
  amount: bigint;
  available: bigint;
  filled: bigint;
  gross: bigint;
  fee: bigint;
  net: bigint | null;
}
export interface StagedSale {
  refillBps: number;
  rows: Stage[];
  unfilled: bigint;
  reserve: bigint;
  net: bigint | null;
  margin: bigint | null;
  passes: boolean;
}

/** Compare with the entire ticket on the selected book alone. Split into
 * whole allocation steps. No buyer, AMM, predicted time or hidden depth. */
export function stageSale(a: SaleAnalysis, feeBps: bigint, count: number, refillBps: number, moveBps: number) {
  const steps = a.quantity / a.increment, n = BigInt(count);
  const amount = steps / n * a.increment;
  const extra = Number(steps % n);
  if (amount < MINIMUM) return null;
  const sizes = Array.from({ length: count }, (_, i) => amount + (i < extra ? a.increment : 0n));
  const original = a.levels.map(({price, size}) => ({price, size}));
  const reserve = a.fixed * n;
  const observations = new Map<string, StagedSale>();
  function assess(refill: number, decline: number): StagedSale {
    const key = refill + "/" + decline;
    const previous = observations.get(key);
    if (previous) return previous;
    let book = original;
    let net = 0n, unfilled = 0n;
    const rows: Stage[] = sizes.map((size, index) => {
      const fill = walk(book, size);
      // The adverse path starts at today's prices and reaches the selected
      // decline at the last stage. Keep intermediate marks as exact fractions.
      const scale = (n - 1n) * BPS;
      const raw = fill.value * (scale - BigInt(decline * index));
      const gross = raw / (VALUE * scale);
      const fee = ceil(raw * feeBps, VALUE * BPS * scale);
      const proceeds = raw * (BPS - feeBps) / (VALUE * BPS * scale) - a.fixed;
      unfilled += fill.unfilled;
      net += proceeds;
      // Replace a fraction of the missing quantity, not a fraction of
      // original depth. A fresh lot is never used twice in the no-refill path.
      book = fill.levels.map(({price, size, used}, i) => {
        const left = size - used;
        const missing = original[i]!.size - left;
        return { price, size: left + missing * BigInt(refill) / (BPS * LOT) * LOT };
      });
      return { amount: size, available: fill.visible, filled: fill.filled, gross, fee, net: fill.unfilled ? null : proceeds };
    });
    const result = {
      refillBps: refill, rows, unfilled, reserve, net: unfilled ? null : net, margin: unfilled ? null : net - a.target,
      passes: unfilled === 0n && net >= a.target,
    };
    observations.set(key, result);
    return result;
  }
  // With fixed tranche sizes, more starting bids cannot lower the number
  // left at any price after selling best-first. Replacing a larger fraction
  // of the missing bids preserves this ordering, even with whole-lot floors.
  function compare(decline: number) {
    const none = assess(0, decline), full = assess(10_000, decline), current = assess(refillBps, decline);
    let firstPassing: StagedSale | null = null;
    if (full.passes) {
      let lo = 0, hi = 10_000;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (assess(mid, decline).passes) hi = mid;
        else lo = mid + 1;
      }
      firstPassing = assess(lo, decline);
    }
    const previous = firstPassing?.refillBps ? assess(firstPassing.refillBps - 1, decline) : null;
    return { current, none, full, firstPassing, previous };
  }
  return { ...compare(0), adverse: compare(moveBps) };
}
