import type { AllocationBand, DepthLevel, SaleAllocation } from "./executionCapacity.ts";

export type SaleOutcome = Pick<SaleAllocation, "unfilled" | "net" | "margin" | "passes" | "reason">;

export interface BidLoss {
  /** Zero-based index into the original price-sorted, coalesced ledger. */
  index: number;
  price: bigint;
  /** Quantity left after all existing shocks. Losing a price removes all of it. */
  size: bigint;
  /** Quantity this split would have used at this price before the extra loss. */
  used: bigint;
  after: SaleOutcome;
  /** Smallest extra cut here that breaks a passing split, with its adjacent lot. */
  boundary: { removed: bigint; before: SaleOutcome; after: SaleOutcome } | null;
}

export interface DepthResilience {
  step: bigint;
  levels: BidLoss[];
  passing: number;
  /** Smallest single-price loss that flips this split. Ties use the higher bid. */
  firstFailure: BidLoss | null;
  /** Most SUI left unfilled, then lowest net for complete fills. Ties use the higher bid. */
  worst: BidLoss | null;
  /** One fixed outside size must work in the baseline and every separate scenario. */
  bands: AllocationBand[];
}

/**
 * Gross book value for a known fillable quantity. If the order reaches the
 * affected price, filling q after the loss is the original first q + removed
 * units, less the missing units at that price. Binary search the cumulative
 * book so each probe is logarithmic even for very deep price levels.
 */
export function valueAfterLoss(levels: DepthLevel[], level: DepthLevel, q: bigint, removed: bigint) {
  if (!q) return 0n;
  const lost = q > level.end - level.size ? removed : 0n;
  const need = q + lost;
  let lo = 0, hi = levels.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (levels[mid]!.end < need) lo = mid + 1;
    else hi = mid;
  }
  const last = levels[lo]!;
  return last.value - (last.end - need) * last.price - lost * level.price;
}

/** Existing bands already exclude invalid increments and venue-minimum gaps.
 * As outside size increases along one band, book proceeds lose the cheapest
 * filled lots first. Total raw proceeds are concave and the fillable interval
 * can only shrink at its low end. A passing size therefore anchors two exact
 * binary searches. The optimal continuous split can fall between two steps.
 */
function restrictBand(
  band: AllocationBand, increment: bigint, peak: bigint, passes: (x: bigint) => boolean,
): AllocationBand[] {
  const { from, to } = band;
  const left = passes(from);
  if (from === to) return left ? [band] : [];
  const right = passes(to);
  if (left && right) return [band];
  let anchor = left ? from : to;
  if (!left && !right) {
    if (peak <= from || peak >= to) return [];
    anchor = peak / increment * increment;
    if (!passes(anchor)) {
      anchor += increment;
      if (!passes(anchor)) return [];
    }
  }
  function edge(failed: bigint) {
    let passed = anchor;
    while (failed - passed > increment || passed - failed > increment) {
      const mid = (failed + passed) / (2n * increment) * increment;
      if (passes(mid)) passed = mid;
      else failed = mid;
    }
    return passed;
  }
  return [{ from: left ? from : edge(from), to: right ? to : edge(to) }];
}

/** Each price is removed once in isolation. No repricing or reallocation
 * between cases. Exceptional price levels are tested on the venue's lot grid,
 * which can be much finer than the step allowed for changing the outside size.
 */
export function compareBidLosses(
  book: DepthLevel[], step: bigint, selected: SaleAllocation, original: AllocationBand[],
  increment: bigint, peakOutside: (removed: DepthLevel) => bigint,
  assess: (outside: bigint, level: DepthLevel, removed: bigint) => SaleOutcome,
): DepthResilience {
  const levels: BidLoss[] = [];
  let passing = 0, bands = original;
  let firstFailure: BidLoss | null = null, worst: BidLoss | null = null;
  const used = new Map(selected.fills.map(row => [row.index, row.size]));
  for (const [index, level] of book.entries()) {
    const { size, price } = level;
    if (size === 0n) continue;
    const at = (n: bigint) => assess(selected.outside, level, n);
    const after = at(size);
    const loss: BidLoss = { index, price, size, used: used.get(index) ?? 0n, after, boundary: null };
    levels.push(loss);
    if (after.passes) passing++;
    else if (selected.passes) {
      // Fewer bids at a fixed split can only lower proceeds or leave a gap.
      // Keep a known pass on the left and a known failure on the right.
      let lo = 0n, hi = size / step;
      while (hi - lo > 1n) {
        const mid = (lo + hi) / 2n;
        if (at(mid * step).passes) lo = mid;
        else hi = mid;
      }
      const removed = hi * step;
      loss.boundary = { removed, before: at(lo * step), after: at(removed) };
      if (!firstFailure || removed < firstFailure.boundary!.removed) firstFailure = loss;
    }
    if (!worst || after.unfilled > worst.after.unfilled ||
        (after.net !== null && worst.after.net !== null && after.net < worst.after.net)) worst = loss;

    bands = bands.flatMap(b => restrictBand(b, increment, peakOutside(level), x => assess(x, level, size).passes));
  }
  // No bids is an absence of test cases, even when an outside-only sale works.
  return { step, levels, passing, firstFailure, worst, bands: levels.length ? bands : [] };
}
