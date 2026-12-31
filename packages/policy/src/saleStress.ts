import type { SaleAllocation, SaleAnalysis } from "./executionCapacity.ts";
import { attributeProviders, type ProviderDepth } from "./saleProviders.ts";
import { BPS, ceil, floor, LOT, min, MINIMUM, ppm, VALUE } from "./saleMath.ts";
import { traceFills, type FillTrace } from "./saleTrace.ts";

export interface BookRow { price: bigint; size: bigint }
export interface FilledRow extends BookRow { used: bigint }
export interface StressSettings {
  depthCutBps: number;
  providerExitBps: number;
  moveBps: number;
  partialFillBps: number;
  slippageBps: number;
}

/** Walk the received price order once. A resting quantity can be below the
 * 1 SUI minimum. The minimum applies to the incoming order, before any halt. */
export function walk(rows: BookRow[], request: bigint, halt = request) {
  const belowMinimum = request > 0n && request < MINIMUM;
  let need = belowMinimum ? 0n : min(request, halt);
  let filled = 0n, value = 0n, visible = 0n, best = 0n;
  const levels: FilledRow[] = rows.map(({price, size}) => {
    const used = min(need, size);
    if (!best && size) best = price;
    need -= used;
    filled += used;
    visible += size;
    value += used * price;
    return { price, size, used };
  });
  return { levels, filled, value, visible, best, unfilled: request - filled, belowMinimum };
}

export type ScenarioId = "normal" | "selected" | "depth" | "provider" | "attributed" | "move" | "partial" | "breach" | "slippage" | "buyer" | "joint";

export interface SaleScenario {
  id: ScenarioId;
  levels: FilledRow[];
  trace: FillTrace;
  outside: bigint;
  visible: bigint;
  bookFilled: bigint;
  unfilled: bigint;
  belowMinimum: boolean;
  moveBps: number;
  bookGross: bigint;
  exchangeFee: bigint;
  outsideValue: bigint;
  bookAverage: bigint | null;
  effectivePrice: bigint | null;
  impactPpm: bigint | null;
  slippagePpm: bigint | null;
  exceedsSlippage: boolean | null;
  lossPpm: bigint | null;
  net: bigint | null;
  margin: bigint | null;
  passes: boolean;
}

/** Amounts by price, without inferring how many owners contributed. */
function concentration(rows: BookRow[], retain: bigint, hurdle: bigint) {
  let visible = 0n, eligible = 0n;
  const sorted = rows.filter(row => row.size > 0n).sort((a, b) =>
    a.size === b.size ? 0 : a.size > b.size ? -1 : 1);
  for (const row of sorted) {
    visible += row.size;
    if (row.price * retain >= hurdle) eligible += row.size;
  }
  const three = sorted.slice(0, 3).reduce((sum, row) => sum + row.size, 0n);
  return {
    count: sorted.length, visible, eligible,
    largest: sorted[0] ?? null, largestSharePpm: ppm(sorted[0]?.size ?? 0n, visible),
    three, threeSharePpm: ppm(three, visible),
  };
}

/** Removing a given aggregate from the highest or lowest prices bounds
 * every distribution of that loss. Neither bound identifies a market maker. */
function withdraw(rows: BookRow[], removed: bigint, bestFirst: boolean) {
  const input = bestFirst ? rows : rows.slice().reverse();
  const result = input.map(({price, size}) => {
    const taken = min(removed, size);
    removed -= taken;
    return { price, size: size - taken };
  });
  return bestFirst ? result : result.reverse();
}

export function stressSale(
  a: SaleAnalysis, route: SaleAllocation, feeBps: bigint, toleranceBps: bigint, settings: StressSettings,
  providers?: ProviderDepth,
) {
  const retain = BPS - feeBps;
  const hurdle = a.reference * (BPS - toleranceBps);
  const original = a.levels.map(row => ({ price: row.price, size: row.original }));
  const current = a.levels.map(({price, size}) => ({price, size}));
  const notional = a.reference * a.quantity;
  const rawOutside = route.outside * a.quote * BPS;
  const selectedFill = walk(current, route.exchange);
  const selectedValue = selectedFill.value * retain;
  const bookLimit = a.reference * (BPS - BigInt(settings.slippageBps));

  // Keep the exact scaled price through the uniform move. No intermediate
  // per-level rounding, and no assigning a full-sale value to an incomplete leg.
  function price(id: ScenarioId, rows: BookRow[], moveBps = 0, halt?: bigint, outside = route.outside): SaleScenario {
    const fill = walk(rows, a.quantity - outside, halt);
    const bookValue = fill.value * (BPS - BigInt(moveBps));
    const outsideValue = outside * a.quote;
    const net = fill.unfilled ? null :
      (bookValue * retain + outsideValue * BPS * BPS) / (VALUE * BPS * BPS) - a.fixed;
    const margin = net === null ? null : net - a.target;
    const top = fill.filled * fill.best;
    const benchmark = fill.filled * a.reference * BPS;
    return {
      id, levels: fill.levels, trace: traceFills(fill.levels, a.reference, bookLimit, moveBps),
      outside, visible: fill.visible, bookFilled: fill.filled,
      unfilled: fill.unfilled, belowMinimum: fill.belowMinimum, moveBps,
      bookGross: bookValue / (VALUE * BPS),
      exchangeFee: ceil(bookValue * feeBps, VALUE * BPS * BPS),
      outsideValue: outsideValue / VALUE,
      bookAverage: fill.filled ? bookValue / (fill.filled * BPS) : null,
      effectivePrice: net === null ? null : floor(net * VALUE, a.quantity),
      impactPpm: ppm(top - fill.value, top), // Price walk only. A uniform move cancels.
      slippagePpm: ppm(benchmark - bookValue, benchmark),
      exceedsSlippage: fill.filled ? bookValue < fill.filled * bookLimit : null,
      lossPpm: net === null ? null : ppm(notional - net * VALUE, notional),
      net, margin, passes: margin !== null && margin >= 0n,
    };
  }

  const normal = price("normal", original);
  const selected = price("selected", current);
  if (selected.net !== route.net || selected.unfilled !== route.unfilled ||
      selected.bookGross !== route.grossExchange || selected.exchangeFee !== route.exchangeFee ||
      selected.outsideValue !== route.outsideValue || selected.margin !== route.margin) {
    throw new Error("The risk estimate does not reconcile with the selected sale.");
  }
  const thin = current.map(({price, size}) => ({
    price, size: size * (BPS - BigInt(settings.depthCutBps)) / (BPS * LOT) * LOT,
  }));
  const removed = ceil(a.visible * BigInt(settings.providerExitBps), BPS * LOT) * LOT;
  const front = withdraw(current, removed, true), back = withdraw(current, removed, false);
  const halt = route.exchange * BigInt(settings.partialFillBps) / (BPS * LOT) * LOT;
  const depth = price("depth", thin);
  const provider = price("provider", front);
  const providerBack = price("provider", back);
  const attribution = providers === undefined ? null : attributeProviders(a, providers);
  const attributed = attribution && price("attributed",attribution.rows);
  const move = price("move", current, settings.moveBps);
  const partial = price("partial", current, 0, halt);
  const joint = price("joint", front, settings.moveBps);

  // For a complete sale, floor(raw proceeds) >= target is equivalent to
  // raw proceeds >= target. Solve directly for a uniform drop in whole bp.
  // A 100% drop cannot describe a positive bid, so stop at 9,999 bp.
  const cushion = selectedValue + rawOutside - (a.target + a.fixed) * VALUE * BPS;
  const lastPassingMove = !route.passes || !selectedValue ? null :
    Number(min(9_999n, cushion * BPS / selectedValue));
  const firstBreach = route.unfilled ? null : !route.passes ? 0 :
    lastPassingMove !== null && lastPassingMove < 9_999 ? lastPassingMove + 1 : null;
  const breach = firstBreach === null ? null : price("breach", current, firstBreach);
  const prior = firstBreach ? price("breach", current, firstBreach - 1) : null;
  // The book's gross execution price has a separate threshold. Favorable
  // outside terms can conceal poor matching, even if total proceeds pass.
  const headroom = selectedFill.value * BPS - selectedFill.filled * bookLimit;
  const crossing = !selectedFill.value ? null : headroom < 0n ? 0 :
    Number(headroom / selectedFill.value) + 1;
  const firstSlippageBreach = crossing !== null && crossing <= 9999 ? crossing : null;
  const slippage = firstSlippageBreach === null ? null : price("slippage", current, firstSlippageBreach);
  const priorSlippage = firstSlippageBreach ? price("slippage", current, firstSlippageBreach - 1) : null;
  const buyer = route.outside > 0n ? price("buyer", current, 0, undefined, 0n) : null;
  const scenarios = [normal, selected, depth, provider, attributed, move, partial, breach, slippage, buyer, joint]
    .filter((s): s is SaleScenario => !!s);
  return {
    selected, scenarios, removed, providerBack, attribution, halt, firstBreach, prior, lastPassingMove, firstSlippageBreach, priorSlippage,
    concentration: concentration(current, retain, hurdle),
    originalConcentration: concentration(original, retain, hurdle),
    depthUsePpm: ppm(route.exchange, a.visible),
    stressDelta: selected.net === null || normal.net === null ? null : selected.net - normal.net,
  };
}
