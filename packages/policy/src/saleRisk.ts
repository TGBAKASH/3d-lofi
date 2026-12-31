import {
  analyzeExecution, saleDecimal, type Bid, type ExecutionMandate, type StressScenario,
} from "./executionCapacity.ts";
import { freshness, type Freshness } from "./saleExposure.ts";
import { analyzePool, type PoolAssumptions } from "./salePool.ts";
import { BPS, ceil, ppm, VALUE, whole } from "./saleMath.ts";
import { stressSale, type StressSettings } from "./saleStress.ts";
import { stageSale } from "./saleStaging.ts";
import type { ProviderDepth } from "./saleProviders.ts";

export { transferExposure, type TransferExposure, type TransferExposureInput } from "./saleExposure.ts";
export type { PoolAssumptions, PoolSale, PoolBand } from "./salePool.ts";
export type { PoolShift } from "./salePoolStress.ts";
export type { SaleScenario, ScenarioId } from "./saleStress.ts";
export type { StagedSale } from "./saleStaging.ts";
export type { ProviderDepth, ProviderOrder } from "./saleProviders.ts";
export type { FillStop, FillTrace } from "./saleTrace.ts";

/** Editable sensitivities only. None of these describes observed ownership,
 * actual future liquidity, an execution probability or a source of funds. */
export const SALE_STRESS_DEFAULTS = Object.freeze({
  depthCutBps: 5000, providerExitBps: 2500, moveBps: 200, partialFillBps: 5000, stages: 4, refillBps: 0,
});

export interface SaleAssumptions extends Partial<StressSettings> {
  stages?: number;
  refillBps?: number;
  inventorySUI?: string;
  pool?: PoolAssumptions;
  providers?: ProviderDepth;
}

export type SaleSource = { kind: "example" | "manual" } | {
  kind: "snapshot";
  observedAt: number;
  fetchedAt: number;
  bestAsk: string;
  midpoint: string;
  comparison?: { price: string; observedAt: number };
};

export interface SaleRiskInput {
  bids: Bid[];
  mandate: ExecutionMandate;
  stress?: StressScenario;
  allocationSUI: string;
  assumptions?: SaleAssumptions;
  source?: SaleSource;
  imported?: boolean;
  now: number;
}

interface ClockInputs {
  source?: SaleSource;
  imported?: boolean;
  hasBids: boolean;
  poolObservedAt?: number;
  providersObservedAt?: number;
}

/**
 * A market sample can expire without an input edit. The UI can refresh this
 * small observation independently from the full numerical stress analysis.
 * Even a recent timestamp in a replay is not trusted market evidence.
 */
export function saleEvidence(input: ClockInputs, now: number) {
  const { source } = input;
  if (input.imported !== undefined && typeof input.imported !== "boolean") throw new Error("Invalid case origin.");
  if (source !== undefined && (!source || !["example", "manual", "snapshot"].includes(source.kind))) {
    throw new Error("Unrecognized market source.");
  }
  const snapshot = source?.kind === "snapshot" ? source : undefined;
  const observed = freshness(snapshot?.observedAt, now);
  const fetched = freshness(snapshot?.fetchedAt, now);
  const comparison = freshness(snapshot?.comparison?.observedAt, now);
  const pool = freshness(input.poolObservedAt, now);
  const providers = freshness(input.providersObservedAt, now);
  if (snapshot) {
    if (freshness(snapshot.observedAt, snapshot.fetchedAt) !== "current") {
      throw new Error("The book was outside the time window when retrieved.");
    }
    if (snapshot.comparison && freshness(snapshot.comparison.observedAt, snapshot.fetchedAt) !== "current") {
      throw new Error("The comparison was outside the time window when retrieved.");
    }
  }
  const age: Freshness = !input.hasBids || observed === "missing" || fetched === "missing" ? "missing" :
    observed === "future" || fetched === "future" ? "future" :
      observed === "stale" || fetched === "stale" ? "stale" : "current";
  const origin = !input.hasBids ? "empty" : input.imported ? "file" : source?.kind ?? "unverified";
  const currentBook = origin === "snapshot" && age === "current";
  return {
    origin, age, observed, fetched, comparison, pool, providers, currentBook,
    currentComparison: currentBook && comparison === "current",
  } as const;
}

function snapshotDetails(input: SaleRiskInput, reference: bigint) {
  const { source, bids } = input;
  if (source?.kind !== "snapshot") return null;
  if (!bids.length || bids.length > 50) throw new Error("A market snapshot needs 1 to 50 bid prices.");
  const bestAsk = saleDecimal(source.bestAsk, 12, "Best ask");
  const midpoint = saleDecimal(source.midpoint, 12, "Midpoint");
  const bid = saleDecimal(bids[0]!.price, 12, "Best bid");
  if (bid >= bestAsk || bestAsk + bid !== midpoint * 2n) throw new Error("Bid, ask and midpoint do not agree.");
  let previous = bestAsk;
  for (const row of bids) {
    const price = saleDecimal(row.price, 12, "Bid");
    if (price >= previous) throw new Error("Snapshot bids must be strictly descending.");
    previous = price;
  }
  const trade = source.comparison === undefined ? null : saleDecimal(source.comparison.price, 12, "Comparison price");
  const tooFar = (price:bigint) => {
    const gap = price >= midpoint ? price-midpoint : midpoint-price;
    return gap * BPS > midpoint * BigInt(input.mandate.maximumLossBps);
  };
  return {
    bestAsk, bid, midpoint, trade, spreadPpm: ppm(bestAsk - bid, midpoint),
    tradeVsMidpointPpm: trade === null ? null : ppm(trade - midpoint, midpoint),
    referenceVsMidpointPpm: ppm(reference - midpoint, midpoint),
    tradeBeyondTolerance: trade === null ? null : tooFar(trade),
    referenceBeyondTolerance: tooFar(reference),
    matches: reference === midpoint ? "midpoint" : trade === reference ? "comparison" : "custom",
  } as const;
}

/** Read-only execution study. All monetary results are bigints in MIST,
 * millionths of USDC, or trillionths of USDC/SUI. A numerical floor test is
 * independent of the age or provenance of a price. No execution authority. */
export function analyzeSaleRisk(input: SaleRiskInput) {
  const { bids, mandate, stress, allocationSUI, assumptions = {} } = input;
  if (!assumptions || typeof assumptions !== "object" || Array.isArray(assumptions)) {
    throw new Error("Invalid sale assumptions.");
  }
  const {
    depthCutBps = SALE_STRESS_DEFAULTS.depthCutBps,
    providerExitBps = SALE_STRESS_DEFAULTS.providerExitBps,
    moveBps = SALE_STRESS_DEFAULTS.moveBps,
    partialFillBps = SALE_STRESS_DEFAULTS.partialFillBps,
    slippageBps = mandate.maximumLossBps, stages = SALE_STRESS_DEFAULTS.stages,
    refillBps = SALE_STRESS_DEFAULTS.refillBps,
    pool, inventorySUI, providers,
  } = assumptions;
  if (pool !== undefined && (!pool || typeof pool !== "object" || Array.isArray(pool))) throw new Error("Invalid pool.");
  const settings = {
    depthCutBps: whole(depthCutBps, 1, 10_000, "Depth loss in bp"),
    providerExitBps: whole(providerExitBps, 1, 10_000, "Provider exit in bp"),
    moveBps: whole(moveBps, 1, 9999, "Adverse move in bp"),
    partialFillBps: whole(partialFillBps, 1, 9999, "Fill cap in bp"),
    slippageBps: whole(slippageBps, 0, 9999, "Book slippage limit in bp"),
    stages: whole(stages, 2, 12, "Stage count"),
    refillBps: whole(refillBps, 0, 10_000, "Refill in bp"),
  };
  const a = analyzeExecution(bids, mandate, stress);
  const route = a.allocation(saleDecimal(allocationSUI, 9, "Outside allocation", true));
  const fee = BigInt(mandate.exchangeFeeBps);
  const book = stressSale(a, route, fee, BigInt(mandate.maximumLossBps), settings, providers);
  const evidence = saleEvidence({
    source: input.source, imported: input.imported, hasBids: !!bids.length, poolObservedAt: pool?.observedAt,
    providersObservedAt:providers?.observedAt,
  }, input.now);
  const inventory = inventorySUI === undefined ? null : saleDecimal(inventorySUI, 9, "SUI holding", true);
  const poolRisk = pool === undefined ? null : analyzePool(a, fee, pool, providerExitBps, moveBps);
  const poolBaseline = !bids.length && !a.maxOutside;
  const filled = poolBaseline && poolRisk ? a.quantity - poolRisk.full.unfilled : route.filled;
  const remaining = inventory === null || inventory < a.quantity ? null : inventory - filled;
  return {
    advisory: true as const, evidence, snapshot: snapshotDetails(input, a.reference),
    settings, quantity: a.quantity, target: a.target, reference: a.reference, fixed: a.fixed,
    notional: a.reference * a.quantity / VALUE, book, bookOnly: a.exchangeOnly.net,
    exposureBasis: poolBaseline ? "pool" as const : "split" as const,
    position: inventory === null ? null : {
      inventory, short: inventory < a.quantity ? a.quantity - inventory : 0n,
      ticketSharePpm: ppm(a.quantity, inventory), remaining,
      markLoss: remaining === null ? null : ceil(remaining * a.reference * BigInt(moveBps), BPS * VALUE),
    },
    staging: stageSale(a, fee, stages, refillBps, moveBps),
    pool:poolRisk,
  };
}

export type SaleRisk = ReturnType<typeof analyzeSaleRisk>;

/** Revalue only the unsold quantity under a scenario. Do not count outside
 * or pool fills twice. The input holding is optional and always unverified. */
export function residualExposure(study:SaleRisk, unfilled:bigint) {
  if (typeof unfilled!=="bigint" || unfilled<0n || unfilled>study.quantity) {
    throw new Error("Invalid remaining sale quantity.");
  }
  if (!study.position || study.position.short) return null;
  const remaining=study.position.inventory-study.quantity+unfilled;
  return {remaining,markLoss:ceil(remaining*study.reference*BigInt(study.settings.moveBps),BPS*VALUE)};
}
