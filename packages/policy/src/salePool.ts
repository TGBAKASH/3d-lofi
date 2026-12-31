import { saleDecimal, type SaleAnalysis } from "./executionCapacity.ts";
import { MAX_U64 } from "./amounts.ts";
import { BPS, ceil, floor, min, MINIMUM, ppm, VALUE, whole } from "./saleMath.ts";
import { walk } from "./saleStress.ts";
import { poolStress } from "./salePoolStress.ts";

export interface PoolAssumptions {
  reserveSUI: string;
  reserveUSDC: string;
  feeBps: number;
  /** Fixed cost in addition to the common sale reserve, if the pool is used. */
  extraCostUSDC: string;
  /** Fraction of the ticket routed through the pool, rounded down to the desk step. */
  shareBps: number;
  /** Anonymous shares reported by the operator. No lookup or owner inference. */
  topSharesBps?: number[];
  observedAt?: number;
}

export interface PoolSale {
  poolAmount: bigint;
  bookAmount: bigint;
  exitBps: number;
  reason: "complete" | "withdrawn" | "capacity" | "dust" | "minimum" | "depth";
  unfilled: bigint;
  poolOutput: bigint | null;
  feeEffect: bigint | null;
  poolAverage: bigint | null;
  bookNet: bigint | null;
  exchangeFee: bigint;
  curveImpactPpm: bigint | null;
  effectivePrice: bigint | null;
  requiredReserve: bigint | null;
  net: bigint | null;
  margin: bigint | null;
  passes: boolean;
}

interface PoolCandidate { control: bigint; net: bigint }

export interface PoolBand {
  aboveBps: number;
  toBps: number;
  complete: number;
  passing: number;
  bestBps: number | null;
  lowMargin: bigint | null;
  highMargin: bigint | null;
}

function profile(): PoolBand[] {
  return Array.from({length:20}, (_, index) => ({
    aboveBps: index*500, toBps: (index+1)*500,
    complete: 0, passing: 0, bestBps: null, lowMargin: null, highMargin: null,
  }));
}

/** A constant-product pool is a distinct, manually supplied source. Never
 * infer reserves from a level-2 book or apply this formula to concentrated
 * liquidity. No maker quote is shared or applied to this route. */
export function analyzePool(
  a: SaleAnalysis, bookFeeBps: bigint, input: PoolAssumptions, assumedExitBps: number, moveBps:number,
) {
  const x = saleDecimal(input.reserveSUI, 9, "SUI reserve");
  const y = saleDecimal(input.reserveUSDC, 6, "USDC reserve");
  const extraCost = saleDecimal(input.extraCostUSDC, 6, "Additional pool cost", true);
  const fee = BigInt(whole(input.feeBps, 0, 9999, "Pool fee in bp"));
  const share = BigInt(whole(input.shareBps, 1, 10_000, "Pool allocation in bp"));
  const shares = input.topSharesBps;
  let exitBps = assumedExitBps;
  if (shares !== undefined) {
    if (!Array.isArray(shares) || shares.length < 1 || shares.length > 10) throw new Error("Enter 1 to 10 provider shares.");
    exitBps = 0;
    for (const size of shares) exitBps += whole(size, 1, 10_000, "Each provider share in bp");
    if (exitBps > 10_000) throw new Error("Provider shares cannot exceed 10,000 bp together.");
  }
  const allocation = (bp: bigint) => a.quantity * bp / (BPS * a.increment) * a.increment;
  const poolAmount = allocation(share);
  const fixed = a.fixed + extraCost;

  // Apply the same proportional withdrawal to both reserves at exact ratio.
  // q_out = y' × q_in × (1 - fee) / (x' + q_in × (1 - fee)).
  // Round down at output only. No quote if either reserve is below one unit.
  const availableAt = (left: bigint) => x * left >= BPS && y * left >= BPS;
  // Model one Move Balance<SUI>. Use gross input so fee routing cannot
  // silently make a quote depend on spare capacity in an unknown account.
  const fits = (amount: bigint, left: bigint) => x * left + amount * BPS <= MAX_U64 * BPS;
  const amountOut = (amount: bigint, left: bigint, keep: bigint) =>
    y * left * amount * keep / (BPS * (x * left + amount * keep));

  function quote(amount: bigint, withdrawal: number): PoolSale {
    const bookAmount = a.quantity - amount;
    const fill = walk(a.levels, bookAmount);
    const left = BPS - BigInt(withdrawal);
    const available = availableAt(left);
    const capacity = fits(amount, left);
    const output = available && capacity ? amountOut(amount, left, BPS - fee) : 0n;
    const feeEffect = output ? amountOut(amount, left, BPS) - output : null;
    const curveImpactPpm = output ? ppm(amount * BPS, x * left + amount * BPS) : null;
    const bookNet = fill.unfilled ? null : fill.value * (BPS - bookFeeBps) / (VALUE * BPS);
    const exchangeFee = ceil(fill.value * bookFeeBps, VALUE * BPS);
    const unfilled = fill.unfilled + (output ? 0n : amount);
    const net = bookNet !== null && output ? bookNet + output - fixed : null;
    const margin = net === null ? null : net - a.target;
    const need = bookNet === null ? null : a.target + fixed - bookNet;
    const adjusted = amount * (BPS - fee);
    // At least one µUSDC must come back even if the book covers the floor.
    // This is a sensitivity to pricing and depth together at fixed SUI reserve.
    const requiredReserve = need === null || x * left < BPS || !capacity ? null :
      ceil((need > 0n ? need : 1n) * BPS * (x * left + adjusted), left * adjusted);
    return {
      poolAmount: amount, bookAmount, exitBps: withdrawal, unfilled, net, margin, passes: margin !== null && margin >= 0n,
      reason: !available ? "withdrawn" : !capacity ? "capacity" : !output ? "dust" :
        fill.belowMinimum ? "minimum" : fill.unfilled ? "depth" : "complete",
      poolOutput: output || null, feeEffect, curveImpactPpm, bookNet, exchangeFee, requiredReserve,
      poolAverage: output ? output * VALUE / amount : null,
      effectivePrice: net === null ? null : floor(net * VALUE, a.quantity),
    };
  }

  const full = quote(a.quantity, 0);
  const current = poolAmount ? quote(poolAmount, 0) : null;
  const stressed = poolAmount ? quote(poolAmount, exitBps) : null;
  const book=walk(a.levels,a.quantity-poolAmount);
  const shifts=current && stressed ? poolStress({
    x,y,fee,fixed,reference:a.reference,target:a.target,quantity:a.quantity,bookGross:book.value,
    bookFee:bookFeeBps,amount:poolAmount,missingBook:book.unfilled,belowMinimum:book.belowMinimum,
  },current,stressed,moveBps) : null;

  // Use the actual 1 bp control grid and both independent venue rounding
  // rules. Walk the book backwards once as pool allocations increase.
  // Never assume the first passing allocation begins a contiguous range.
  const search = [0, exitBps].map(withdrawal => ({
    withdrawal, left: BPS - BigInt(withdrawal), tested: 0, passing: 0,
    best: null as PoolCandidate | null, least: null as PoolCandidate | null, profile: profile(),
  }));
  let last = 0n, cursor = a.levels.length - 1;
  // With fewer than 10,000 steps, only visit the first bp reaching each step.
  const steps = a.quantity / a.increment;
  const count = min(steps, BPS);
  for (let i = 1n; i <= count; i++) {
    const control = steps < BPS ? ceil(i * BPS, steps) : i;
    const amount = allocation(control);
    const remainder = a.quantity - amount;
    if (amount === last) continue;
    last = amount;
    if (remainder > a.visible || remainder > 0n && remainder < MINIMUM) continue;
    while (cursor > 0 && a.levels[cursor - 1]!.end >= remainder) cursor--;
    const row = a.levels[cursor];
    const value = remainder && row ? row.value - (row.end - remainder) * row.price : 0n;
    const bookNet = value * (BPS - bookFeeBps) / (VALUE * BPS);
    for (const item of search) {
      if (!availableAt(item.left) || !fits(amount, item.left)) continue;
      const output = amountOut(amount, item.left, BPS - fee);
      if (!output) continue;
      const net = bookNet + output - fixed;
      const margin = net - a.target;
      // The chart groups by the actual stepped SUI share. The first bp
      // producing each size is the reproducible control, including ties.
      const band = item.profile[Number(ceil(amount * 20n, a.quantity)) - 1]!;
      band.complete++;
      if (band.highMargin === null || margin > band.highMargin) {
        band.bestBps = Number(control);
        band.highMargin = margin;
      }
      if (band.lowMargin === null || margin < band.lowMargin) band.lowMargin = margin;
      item.tested++;
      if (net >= a.target) {
        item.passing++;
        band.passing++;
        item.least ??= { control, net };
      }
      if (!item.best || net > item.best.net) item.best = { control, net };
    }
  }
  function summary({best, least, withdrawal, tested, passing, profile}: typeof search[number]) {
    const evaluate = (candidate: PoolCandidate | null) => {
      if (!candidate) return null;
      const sale = quote(allocation(candidate.control), withdrawal);
      if (candidate.net !== sale.net) throw new Error("Candidate does not reconcile with the pool quote.");
      return { shareBps: Number(candidate.control), sale };
    };
    return { tested, passing, profile, best: evaluate(best), least: evaluate(least) };
  }
  // More liquidity at the same ratio cannot reduce pool output. Search for
  // the first whole bp of proportional withdrawal that breaks this split.
  let boundary: { before: PoolSale; after: PoolSale } | null = null;
  if (current?.passes) {
    let lo = 0, hi = 10_000;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (quote(poolAmount, mid).passes) lo = mid;
      else hi = mid;
    }
    boundary = { before: quote(poolAmount, lo), after: quote(poolAmount, hi) };
  }

  // A lower bound on size only, independent of price and pool depth.
  const short = a.quantity > a.visible ? a.quantity - a.visible : 0n;
  let needed = ceil(short, a.increment) * a.increment;
  const minimumShare = ceil(needed * BPS, a.quantity);
  if (a.quantity - allocation(minimumShare) < MINIMUM) needed = a.quantity;
  return {
    x, y, extraCost, exitBps, providerCount: shares?.length ?? 0,
    spot: y * VALUE / x, spotVsReferencePpm: ppm(y * VALUE - a.reference * x, a.reference * x),
    minimumShareBps: needed === a.quantity ? 10_000 : Number(minimumShare),
    selectedBand: poolAmount ? Number(ceil(poolAmount * 20n, a.quantity))-1 : null,
    full, current, stressed, boundary, shifts, normalSearch: summary(search[0]!), stressedSearch: summary(search[1]!),
  };
}
