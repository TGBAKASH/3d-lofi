import { MAX_U64 } from "./amounts.ts";
import { compareBidLosses, valueAfterLoss, type SaleOutcome } from "./depthResilience.ts";
export type { BidLoss, DepthResilience, SaleOutcome } from "./depthResilience.ts";

/** Read-only sale rehearsal. Base quantities are MIST, prices are USDC/SUI
 * in trillionths, net cash and limits are µUSDC. No exchange or wallet calls. */
export interface Bid { price: string; size: string }
export interface ExecutionMandate {
  quantity: string;
  /** Desk increment for negotiated quantities and capacity comparisons. */
  lotSize: string;
  referencePrice: string;
  maximumLossBps: number;
  exchangeFeeBps: number;
  fixedCostUSDC: string;
  /** The negotiated quote must already be net of its variable costs. */
  outsidePrice: string;
  outsideCapacity: string;
}
export interface StressScenario {
  removeBestLevel?: boolean;
  depthHaircutBps?: number;
  withdrawnSUI?: string;
}

export interface VenueRules { sizeStep: string; minimum: string }
export const DEEPBOOK_SUI_USDC: VenueRules = { sizeStep: "0.1", minimum: "1" };
const BPS = 10_000n;
const DEN = 10n ** 19n; // 1e9 MIST × 1e12 price × 1e4 bps / 1e6 µUSDC
const min = (x: bigint, y: bigint) => x < y ? x : y;
const max = (x: bigint, y: bigint) => x > y ? x : y;
function down(a: bigint, b: bigint) {
  return a / b - (a % b < 0n ? 1n : 0n);
}
const up = (a: bigint, b: bigint) => -down(-a, b);
export function saleDecimal(value: string, places: 6 | 9 | 12, label: string, zero = false) {
  if (typeof value !== "string" || value.length > 40 || !/^(?:\d+|\d*\.\d+)$/.test(value.trim())) {
    throw new Error(label + " must be a decimal number.");
  }
  const [integer, fraction = ""] = value.trim().split(".");
  if (fraction.length > places) throw new Error(label + " accepts up to " + places + " decimal places.");
  const n = BigInt(integer! + fraction.padEnd(places, "0"));
  if (!zero && n === 0n) throw new Error(label + " must be positive.");
  if (n > (places === 12 ? 10n ** 24n : MAX_U64)) throw new Error(label + " exceeds the supported range.");
  return n;
}
export function saleUnits(n: bigint, places: 6 | 9 | 12) {
  const digits = (n < 0n ? -n : n).toString().padStart(places + 1, "0");
  const tail = digits.slice(-places).replace(/0+$/, "");
  return (n < 0n ? "-" : "") + digits.slice(0, -places) + (tail ? "." + tail : "");
}
function bps(n: number, name: string, allowFull = false) {
  const maximum = allowFull ? 10000 : 9999;
  if (!Number.isInteger(n) || n < 0 || n > maximum) throw new Error(name + " must be 0–" + maximum + " whole basis points.");
  return BigInt(n);
}

export interface DepthLevel {
  price: bigint;
  /** Visible quantity before and after all selected withdrawals. */
  original: bigint;
  size: bigint;
  /** Cumulative surviving fill and quantity × price before fees. */
  end: bigint;
  value: bigint;
}
export type AllocationBand = { from: bigint; to: bigint };
export type SaleAllocation = {
  outside: bigint; exchange: bigint; filled: bigint; unfilled: bigint; complete: boolean;
  /** Never report a partial fill's proceeds against a full-ticket mandate. */
  net: bigint | null; margin: bigint | null; passes: boolean;
  reason: "passes" | "shortfall" | "depth" | "minimum";
  grossExchange: bigint; exchangeFee: bigint; outsideValue: bigint;
  /** Rounding residual for reconciling separately printed components (0–2 µUSDC). */
  rounding: bigint | null;
  requiredQuote: bigint | null;
  fills: { index: number; price: bigint; size: bigint }[];
};

function normalizeBook(rows: Bid[], unit: bigint) {
  if (!Array.isArray(rows) || rows.length > 200) throw new Error("Use at most 200 bid levels.");
  const sizes = new Map<bigint, bigint>();
  for (const [i, row] of rows.entries()) {
    const price = saleDecimal(row?.price, 12, "Price on row " + (i + 1));
    const size = saleDecimal(row?.size, 9, "Size on row " + (i + 1));
    if (size % unit) throw new Error("Bid sizes must be multiples of " + saleUnits(unit, 9) + " SUI.");
    sizes.set(price, (sizes.get(price) ?? 0n) + size);
  }
  return [...sizes].sort(([a], [b]) => a === b ? 0 : a > b ? -1 : 1);
}

function stressBook(source: [bigint, bigint][], step: bigint, remove: boolean, withdrawn: bigint, haircut: bigint) {
  let end = 0n, value = 0n, remaining = withdrawn;
  return source.map(([price, original], index) => {
    // Coalesce by price first. Then remove the entire top, withdraw from
    // the front, and apply the percentage cut to each remaining price.
    const available = remove && !index ? 0n : original;
    const taken = min(remaining, available);
    remaining -= taken;
    const size = (available - taken) * (BPS - haircut) / (BPS * step) * step;
    end += size;
    value += size * price;
    return { price, original, size, end, value };
  });
}

// Sum floor((a*i+b)/m) for 0 <= i < n, including negative slopes. This
// lets the capacity comparison respect both rounding directions without
// scanning billions of MIST-sized tickets near the proceeds boundary.
function sumFloors(n: bigint, m: bigint, a: bigint, b: bigint) {
  let total = 0n;
  while (true) {
    const qa = down(a, m), qb = down(b, m);
    total += qa * n * (n - 1n) / 2n + qb * n;
    a -= qa * m; b -= qb * m;
    const upper = a * n + b;
    if (upper < m) return total;
    [n, m, a, b] = [upper / m, a, m, upper % m];
  }
}

/** Intersect an integer interval with intercept + slope * k >= 0. */
function clip(lo: bigint, hi: bigint, intercept: bigint, slope: bigint) {
  if (slope > 0n) lo = max(lo, up(-intercept, slope));
  else if (slope < 0n) hi = min(hi, down(intercept, -slope));
  else if (intercept < 0n) return null;
  return lo > hi ? null : { lo, hi };
}

function bookCapacity(levels: DepthLevel[], increment: bigint, minimum: bigint, retain: bigint, hurdle: bigint, fixed: bigint) {
  let best = 0n;
  for (const level of levels) {
    if (!level.size) continue;
    const start = level.end - level.size;
    const intercept = (level.value - level.end * level.price) * retain - fixed * DEN;
    const slope = increment * level.price * retain;
    const threshold = increment * hurdle;
    // Only search tickets with unrounded proceeds >= target. Within that
    // interval floor(net) - ceil(target) + 1 is nonnegative and is positive
    // exactly on a passing ticket. A suffix sum is therefore an existence test.
    const range = clip(up(max(start, minimum), increment), min(level.end, MAX_U64) / increment,
      intercept, slope - threshold);
    if (!range) continue;
    const passes = (k: bigint) => down(intercept + slope * k, DEN) >= up(threshold * k, DEN);
    if (passes(range.hi)) { best = max(best, range.hi * increment); continue; }
    const suffix = (k: bigint) => {
      const n = range.hi - k + 1n;
      return n + sumFloors(n, DEN, slope, intercept + slope * k) + sumFloors(n, DEN, -threshold, -threshold * k);
    };
    if (suffix(range.lo) === 0n) continue;
    let left = range.lo, right = range.hi;
    while (left < right) {
      const mid = (left + right + 1n) / 2n;
      if (suffix(mid) > 0n) left = mid;
      else right = mid - 1n;
    }
    best = max(best, left * increment);
  }
  return best;
}

export function analyzeExecution(
  bids: Bid[], mandate: ExecutionMandate, stress: StressScenario = {}, venue: VenueRules = DEEPBOOK_SUI_USDC,
) {
  const step = saleDecimal(venue.sizeStep, 9, "Venue lot");
  const minimum = saleDecimal(venue.minimum, 9, "Venue minimum");
  const quantity = saleDecimal(mandate.quantity, 9, "Sale size");
  const increment = saleDecimal(mandate.lotSize, 9, "Allocation step");
  const cap = saleDecimal(mandate.outsideCapacity, 9, "Outside capacity", true);
  const reference = saleDecimal(mandate.referencePrice, 12, "Reference price");
  const limit = bps(mandate.maximumLossBps, "Loss tolerance");
  const feeBps = bps(mandate.exchangeFeeBps, "Exchange fee");
  const fixed = saleDecimal(mandate.fixedCostUSDC, 6, "Cost reserve", true);
  const quote = saleDecimal(mandate.outsidePrice, 12, "Outside price");
  const haircut = bps(stress.depthHaircutBps ?? 0, "Depth cut", true);
  const withdrawal = saleDecimal(stress.withdrawnSUI ?? "0", 9, "Withdrawn depth", true);
  if (stress.removeBestLevel !== undefined && typeof stress.removeBestLevel !== "boolean") throw new Error("Invalid top-level shock.");
  if (increment % step || minimum % step || withdrawal % step) throw new Error("Use multiples of the " + venue.sizeStep + " SUI venue lot.");
  if (quantity % increment) throw new Error("Sale size must be a whole number of allocation steps.");
  const source = normalizeBook(bids, step);
  const levelsAt = (cut: bigint) => stressBook(source, step, !!stress.removeBestLevel, withdrawal, cut);
  const levels = levelsAt(haircut);
  const maxOutside = min(cap, quantity) / increment * increment;
  const retain = BPS - feeBps;
  const hurdle = reference * (BPS - limit);
  const target = up(quantity * hurdle, DEN);
  const required = (target + fixed) * DEN;
  const visible = levels.at(-1)?.end ?? 0n;

  function outcome(outside: bigint, unfilled: bigint, value: bigint, below: boolean): SaleOutcome {
    const net = unfilled ? null : (value * retain + outside * quote * BPS) / DEN - fixed;
    const margin = net === null ? null : net - target;
    const passes = margin !== null && margin >= 0n;
    return {
      unfilled, net, margin, passes,
      reason: below ? "minimum" : unfilled ? "depth" : passes ? "passes" : "shortfall",
    };
  }

  function assess(outside: bigint, book = levels): SaleAllocation {
    if (outside < 0n || outside > maxOutside || outside % increment) throw new Error("Outside allocation is off step or above the available cap.");
    const exchange = quantity - outside;
    const below = exchange > 0n && exchange < minimum;
    let remaining = exchange, value = 0n;
    const fills: SaleAllocation["fills"] = [];
    if (!below) for (const [index, level] of book.entries()) {
      if (!remaining) break;
      const size = min(remaining, level.size);
      if (size > 0n) {
        value += level.price * size;
        remaining -= size;
        fills.push({ index, size, price: level.price });
      }
    }
    const outsideRaw = outside * quote * BPS;
    const exchangeRaw = value * retain;
    const result = outcome(outside, remaining, value, below);
    const { net } = result;
    const requiredQuote = outside === 0n || remaining ? null : max(0n, up(required - exchangeRaw, outside * BPS));
    const grossExchange = value * BPS / DEN;
    const exchangeFee = up(value * feeBps, DEN);
    const outsideValue = outsideRaw / DEN;
    return {
      outside, exchange, filled: quantity - remaining, complete: !remaining,
      ...result, requiredQuote, fills, grossExchange, exchangeFee, outsideValue,
      rounding: net === null ? null : net - (grossExchange - exchangeFee + outsideValue - fixed),
    };
  }

  // Visit book buckets from low to high price so the outside allocation
  // grows. Within a bucket, raw proceeds are affine in the allocation step.
  // A cut probe needs only each segment's maximum, not its negotiation prices,
  // chart points or full passing intervals.
  function* segments(book: DepthLevel[]) {
    function segment(low: bigint, high: bigint, intercept: bigint, rate: bigint) {
      const slope = increment * (quote * BPS - rate);
      // A flat segment favors the smaller outside size, including zero.
      const peak = slope > 0n ? high : low;
      return { low, high, intercept, rate, slope, peak, value: intercept + slope * peak };
    }
    const last = maxOutside / increment;
    for (let i = book.length - 1; i >= 0; i--) {
      const level = book[i]!;
      if (!level.size) continue;
      const start = max(minimum, level.end - level.size);
      const low = max(0n, up(quantity - level.end, increment));
      if (low > last) break;
      const high = min(last, down(quantity - start, increment));
      if (low <= high) yield segment(low, high,
        (level.value + (quantity - level.end) * level.price) * retain, level.price * retain);
    }
    if (maxOutside === quantity) yield segment(last, last, 0n, 0n);
  }

  function solve(book: DepthLevel[]) {
    const bands: AllocationBand[] = [];
    let best: { x: bigint; value: bigint } | undefined;
    let minimumPrice: { outside: bigint; price: bigint } | undefined;
    const knots = new Set<bigint>([0n, maxOutside]);
    const extend = (from: bigint, to: bigint) => {
      const last = bands.at(-1);
      if (last && last.to + increment >= from) last.to = max(last.to, to);
      else bands.push({ from, to });
    };
    for (const { low, high, intercept, rate, slope, peak, value } of segments(book)) {
      knots.add(low * increment); knots.add(high * increment);
      const range = clip(low, high, intercept - required, slope);
      if (range) extend(range.lo * increment, range.hi * increment);
      const x = peak * increment;
      if (!best || value > best.value || (value === best.value && x < best.x)) best = { x, value };

      const first = max(low, 1n);
      if (first > high) continue;
      // Required price is (rate + (required - intercept) / outside) / BPS.
      // It is monotone before rounding, so one endpoint gives the minimum.
      // Rounding up to the price grid can put earlier sizes in the same tie.
      // Invert that exact grid price to find the first size that attains it.
      const endpoint = (required > intercept ? high : first) * increment;
      const price = max(0n, up(required - intercept + rate * endpoint, endpoint * BPS));
      const tie = clip(first, high, intercept - required, increment * (price * BPS - rate))!;
      const outside = tie.lo * increment;
      if (!minimumPrice || price < minimumPrice.price || (price === minimumPrice.price && outside < minimumPrice.outside)) {
        minimumPrice = { outside, price };
      }
    }
    return { bands, best, minimumPrice, knots: [...knots].sort((a, b) => a > b ? 1 : -1) };
  }

  const { bands, best, minimumPrice, knots } = solve(levels);
  function bidLosses(outside: bigint) {
    // The unconstrained maximum takes all surviving bids that beat the
    // buyer after fees, then sends the rest outside. The price test below
    // projects this location onto the permitted quantity grid.
    const beatsBuyer = (level: DepthLevel) => level.price * retain > quote * BPS;
    let better = 0n, largest = 0n;
    for (const row of levels) {
      if (beatsBuyer(row)) better += row.size;
      largest = max(largest, row.size);
    }
    // Before testing price impact, leave enough quantity to survive the
    // largest full removal. This avoids repeating the depth search per row.
    const least = up(quantity - (visible - largest), increment) * increment;
    const eligible = bands.filter(b => b.to >= least).map(b => ({ ...b, from: max(b.from, least) }));
    return compareBidLosses(levels, step, assess(outside), eligible, increment,
      lost => quantity - better + (beatsBuyer(lost) ? lost.size : 0n),
      (split, level, removed) => {
        const exchange = quantity - split;
        const below = exchange > 0n && exchange < minimum;
        const unfilled = below ? exchange : max(0n, exchange - (visible - removed));
        const value = unfilled ? 0n : valueAfterLoss(levels, level, exchange, removed);
        return outcome(split, unfilled, value, below);
      });
  }
  // At a fixed allocation, removing displayed bids can only reduce
  // proceeds. Search the whole basis-point grid, not sampled percentages.
  function lastPassingCut(allowOutside: boolean) {
    const survives = (cut: number) => {
      const book = levelsAt(BigInt(cut));
      if (!allowOutside) return assess(0n, book).passes;
      for (const part of segments(book)) if (part.value >= required) return true;
      return false;
    };
    if (!survives(0)) return null;
    let lo = 0, hi = 10_000;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (survives(mid)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  const lastExchangeCut = lastPassingCut(false);
  return {
    quantity, increment, maxOutside, reference, fixed, target, quote, levels, knots, bands,
    visible, bidLosses,
    capacity: bookCapacity(levels, increment, minimum, retain, hurdle, fixed),
    base: assess(0n, stressBook(source, step, false, 0n, 0n)),
    exchangeOnly: assess(0n), best: best ? assess(best.x) : null,
    minimumPassingAllocation: bands.length ? assess(bands[0]!.from) : null,
    minimumPrice: minimumPrice ?? null,
    lastExchangeCut, lastCombinedCut: maxOutside ? lastPassingCut(true) : lastExchangeCut,
    allocation: (outside: bigint) => assess(outside),
  };
}
export type SaleAnalysis = ReturnType<typeof analyzeExecution>;
