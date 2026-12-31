import {
  SALE_STRESS_DEFAULTS, analyzeSaleRisk, residualExposure, saleEvidence, type SaleRisk, type SaleSource, type SaleAssumptions,
  type SaleScenario, type PoolSale, type PoolShift, type StagedSale,
} from "../../../../packages/policy/src/saleRisk.ts";
import { saleDecimal, saleUnits } from "../../../../packages/policy/src/executionCapacity.ts";
import type { DeskCase } from "./case.ts";

export type PoolDraft = {
  reserveSUI: string; reserveUSDC: string; feeBps: string; shareBps: string; extraCostUSDC: string;
  providerShares: string; observedUTC: string;
};
export type ProviderDraft = { orders: string; exitCount: string; observedUTC: string };
export type StudyDraft = {
  depthCutBps: string; providerExitBps: string; moveBps: string; partialFillBps: string;
  inventorySUI: string; slippageBps: string; stages: string; refillBps: string; pool?: PoolDraft;
  providers?: ProviderDraft;
};

export function defaultStudy(): Omit<StudyDraft, "pool" | "providers"> {
  return {
    depthCutBps: String(SALE_STRESS_DEFAULTS.depthCutBps), providerExitBps: String(SALE_STRESS_DEFAULTS.providerExitBps),
    moveBps: String(SALE_STRESS_DEFAULTS.moveBps), partialFillBps: String(SALE_STRESS_DEFAULTS.partialFillBps),
    stages: String(SALE_STRESS_DEFAULTS.stages), refillBps: String(SALE_STRESS_DEFAULTS.refillBps), inventorySUI: "", slippageBps: "",
  };
}

export const MAX_PROVIDER_TEXT = 16_000;
export function emptyProviders(): ProviderDraft {
  return { orders:"", exitCount:"1", observedUTC:"" };
}

export function emptyPool(): PoolDraft {
  return {
    reserveSUI: "", reserveUSDC: "", feeBps: "", shareBps: "10000",
    extraCostUSDC: "0", providerShares: "", observedUTC: "",
  };
}

const valid = (value: unknown, label: string, limit = 40) => {
  if (typeof value !== "string" || value.length > limit) throw new Error("Invalid " + label + ".");
  return value;
};
function integer(value: string, label: string) {
  if (!/^\d{1,5}$/.test(value)) throw new Error(label + " needs a whole number.");
  return Number(value);
}

function fields<T extends Record<string, string>>(template: T, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid risk inputs.");
  for (const key of Object.keys(template)) {
    const limit = key === "orders" ? MAX_PROVIDER_TEXT : key === "providerShares" ? 100 : 40;
    const entry = valid((value as Record<string, unknown>)[key], "risk field", limit);
    template[key as keyof T] = entry as T[keyof T];
  }
  return template;
}

/** Only recognized string fields can be edited, compared or re-exported.
 * No imported verdict, wallet identity, URI or free-form note is retained. */
export function readStudy(value: unknown): StudyDraft {
  const draft: StudyDraft = fields(defaultStudy(), value);
  const pool = (value as Record<string, unknown>).pool;
  const providers = (value as Record<string, unknown>).providers;
  if (pool !== undefined) draft.pool = fields(emptyPool(), pool);
  if (providers !== undefined) draft.providers = fields(emptyProviders(), providers);
  return draft;
}

function parseUTC(input: string) {
  if (!input) return undefined;
  const parts = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?Z?$/.exec(input);
  if (parts) {
    const iso = parts[1] + "T" + parts[2] + "." + (parts[3] ?? "").padEnd(3, "0") + "Z";
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms >= 0 && new Date(ms).toISOString() === iso) return ms;
  }
  throw new Error("Use a valid UTC time in YYYY-MM-DD HH:mm:ss format or leave it blank.");
}

export function studySettings(draft: StudyDraft): SaleAssumptions {
  const {
    depthCutBps, providerExitBps, moveBps, partialFillBps, stages, refillBps, inventorySUI, slippageBps, pool, providers,
  } = readStudy(draft);
  const settings: SaleAssumptions = {
    depthCutBps: integer(depthCutBps, "Extra depth cut"), providerExitBps: integer(providerExitBps, "Provider exit"),
    moveBps: integer(moveBps, "Price drop"), partialFillBps: integer(partialFillBps, "Fill cap"),
    stages: integer(stages, "Stage count"), refillBps: integer(refillBps, "Replenishment"),
    inventorySUI: inventorySUI || undefined,
    slippageBps: slippageBps === "" ? undefined : integer(slippageBps, "Book slippage limit"),
  };
  if (pool) {
    const { reserveSUI, reserveUSDC, extraCostUSDC, shareBps, feeBps, observedUTC, providerShares } = pool;
    const topSharesBps = providerShares
      ? providerShares.split(",").map(value => integer(value.trim(), "Each provider share in bp")) : undefined;
    settings.pool = {
      reserveSUI, reserveUSDC, extraCostUSDC, shareBps: integer(shareBps, "Pool allocation"),
      feeBps: integer(feeBps, "Pool fee"), observedAt: parseUTC(observedUTC), topSharesBps,
    };
  }
  if (providers) {
    if (!/^[0-9.,\r\n\t ]+$/.test(providers.orders)) {
      throw new Error("Enter anonymous provider group numbers, prices and SUI amounts only.");
    }
    const rows = providers.orders.trim().split(/\r?\n/);
    if (rows.length > 200) throw new Error("Enter at most 200 provider rows.");
    settings.providers = {
      orders:rows.map((line,index)=>{
        const columns = line.trim().split(/,|\t/).map(field=>field.trim());
        if (columns.length!==3 || !/^[1-9]\d{0,2}$/.test(columns[0]!)) {
          throw new Error("Provider row "+(index+1)+" needs a group number, price and quantity.");
        }
        return {group:Number(columns[0]),price:columns[1]!,size:columns[2]!};
      }),
      exitCount:integer(providers.exitCount,"Groups to withdraw"), observedAt:parseUTC(providers.observedUTC),
    };
  }
  return settings;
}

function saleSource(data: DeskCase): SaleSource {
  if (data.source.kind === "empty") return {kind:"manual"};
  if (data.source.kind !== "snapshot") return { kind: data.source.kind };
  const { observedAt, fetchedAt, bestAsk, referencePrice, independent } = data.source.snapshot;
  return { kind:"snapshot", observedAt, fetchedAt, bestAsk, midpoint:referencePrice, comparison:independent };
}

export function assessStudy(data: DeskCase, now: number): SaleRisk {
  if (data.shock.invalidCut !== undefined) throw new Error("Correct the depth cut before testing shocks.");
  const { ticket } = data;
  const assumptions=data.study ? studySettings(data.study) : undefined;
  if (data.source.kind==="empty" && assumptions?.pool && assumptions.pool.shareBps!==10_000) {
    throw new Error("Without bids, the pool must cover the whole ticket.");
  }
  return analyzeSaleRisk({
    bids:data.source.bids, mandate:{
      ...ticket, exchangeFeeBps:integer(ticket.exchangeFeeBps,"Exchange fee"),
      maximumLossBps:integer(ticket.maximumLossBps,"Loss tolerance"),
    },
    allocationSUI:data.allocation, stress:data.shock, source:saleSource(data),
    imported:data.imported, assumptions, now,
  });
}

export type StudyReview = { result: SaleRisk; issue?: undefined } | { issue: string; result?: undefined };

export function reviewStudy(data: DeskCase, now: number): StudyReview {
  try { return { result: assessStudy(data, now) }; }
  catch (err) { return { issue: err instanceof Error ? err.message : "Review the risk assumptions." }; }
}

/** Update age without recalculating the pool search with every clock tick. */
export function studyAge(data: DeskCase, now: number) {
  return saleEvidence({
    source:saleSource(data), imported:data.imported, hasBids:!!data.source.bids.length,
    poolObservedAt:data.study?.pool ? parseUTC(data.study.pool.observedUTC) : undefined,
    providersObservedAt:data.study?.providers ? parseUTC(data.study.providers.observedUTC) : undefined,
  }, now);
}

export function studyChanges(data: DeskCase) {
  const settings = studySettings(data.study ?? defaultStudy());
  const { pool, inventorySUI, providers } = settings;
  const amount = (value: string | undefined, places: 6 | 9) =>
    value === undefined ? "—" : saleUnits(saleDecimal(value, places, "Comparison", true), places);
  return {
    "Extra depth cut · bp": String(settings.depthCutBps),
    "Provider withdrawal · bp": String(settings.providerExitBps),
    "Price drop · bp": String(settings.moveBps),
    "Fill cap · bp": String(settings.partialFillBps),
    "Book slippage limit · bp": String(settings.slippageBps ?? "Same as loss tolerance"),
    "Holding · SUI": amount(inventorySUI,9),
    "Provider exits": String(providers?.exitCount ?? "—"),
    "Provider data · UTC": providers?.observedAt === undefined ? "—" : new Date(providers.observedAt).toISOString(),
    "Stages": String(settings.stages),
    "Replenishment · bp": String(settings.refillBps),
    "Pool · SUI": amount(pool?.reserveSUI,9),
    "Pool · USDC": amount(pool?.reserveUSDC,6),
    "Pool fee · bp": String(pool?.feeBps ?? "—"),
    "Pool cost · USDC": amount(pool?.extraCostUSDC,6),
    "Pool allocation · bp": String(pool?.shareBps ?? "—"),
    "LP shares · bp": pool?.topSharesBps?.join(", ") ?? "—",
    "Pool observed · UTC": pool?.observedAt === undefined ? "—" : new Date(pool.observedAt).toISOString(),
  };
}

export function attributionChanges(before:DeskCase, after:DeskCase) {
  const rows=(data:DeskCase)=>{
    const orders=data.study?.providers ? studySettings(data.study).providers!.orders : [];
    return new Set(orders.map(row=>[
      row.group,saleDecimal(row.price,12,"Price"),saleDecimal(row.size,9,"Size"),
    ].join("/")));
  };
  const a=rows(before),b=rows(after);
  const matching=[...a].filter(id=>b.has(id)).length;
  if(matching===a.size && matching===b.size)return null;
  return { label:"Provider assignments",before:a.size+" rows · "+(a.size-matching)+" removed",
    after:b.size+" rows · "+(b.size-matching)+" added" };
}

const units = (value: bigint | null, places: 6 | 9 | 12) => value === null ? null : saleUnits(value, places);
const terms = (row: Pick<SaleScenario, "unfilled" | "net" | "margin">) => ({
  unfilledSUI:units(row.unfilled,9), netUSDC:units(row.net,6), marginUSDC:units(row.margin,6),
});
function poolOutput(row: PoolSale | null) {
  return row && {
    ...terms(row), reason:row.reason, poolSUI:units(row.poolAmount,9), bookSUI:units(row.bookAmount,9),
    withdrawalBps:row.exitBps, poolOutputUSDC:units(row.poolOutput,6), feeEffectUSDC:units(row.feeEffect,6),
    bookNetUSDC:units(row.bookNet,6), curveImpactPpm:row.curveImpactPpm?.toString() ?? null,
    effectiveUSDCPerSUI:units(row.effectivePrice,12),
  };
}
function tranche(row: StagedSale | null) {
  return row && { ...terms(row), refillBps:row.refillBps, reserveUSDC:units(row.reserve,6) };
}
function shifts(row:PoolShift|null) {
  return row && {
    ...terms(row), dropBps:row.dropBps, withdrawalBps:row.exitBps, reason:row.reason,
    poolOutputUSDC:units(row.poolOutput,6),bookNetUSDC:units(row.bookNet,6),
    effectiveUSDCPerSUI:units(row.effectivePrice,12),allInLossPpm:row.lossPpm?.toString()??null,
  };
}
function grid(search: NonNullable<SaleRisk["pool"]>["normalSearch"]) {
  const point = (entry: typeof search.best) => entry && { shareBps:entry.shareBps, outcome:poolOutput(entry.sale) };
  return { tested:search.tested, passing:search.passing, highestNet:point(search.best), firstPass:point(search.least) };
}

/** Keep the file small enough to reload even with a 200-level book. Exact
 * per-price fills and alternative schedules are recalculated on replay. */
export function studyExport(study: SaleRisk) {
  const { book, pool, staging, position } = study;
  const holding=(row:SaleScenario)=>{
    const exposure=residualExposure(study,row.unfilled);
    return exposure && {remainingSUI:units(exposure.remaining,9), adverseRevaluationUSDC:units(exposure.markLoss,6)};
  };
  return {
    assumptions:study.settings,
    comparison:study.snapshot && {
      spreadPpm:study.snapshot.spreadPpm?.toString() ?? null,
      referenceVsMidpointPpm:study.snapshot.referenceVsMidpointPpm?.toString() ?? null,
      tradeVsMidpointPpm:study.snapshot.tradeVsMidpointPpm?.toString() ?? null,
      referenceBeyondTolerance:study.snapshot.referenceBeyondTolerance,
      tradeBeyondTolerance:study.snapshot.tradeBeyondTolerance,
    },
    book:{
      originalSUI:units(book.originalConcentration.visible,9), remainingSUI:units(book.concentration.visible,9),
      largestThreeSUI:units(book.concentration.three,9), firstFailingPriceDropBps:book.firstBreach,
      firstFailingPrior:book.prior && terms(book.prior),
      firstExcessSlippageDropBps:book.firstSlippageBreach,
      providerSizeSUI:units(book.removed,9), bestCaseProviderLoss:terms(book.providerBack),
      attributed:book.attribution && {
        coveredSUI:units(book.attribution.covered,9), unassignedSUI:units(book.attribution.unknown,9),
        withdrawnSUI:units(book.attribution.withdrawn,9), rankingTie:book.attribution.tie,
        withdrawnGroups:book.attribution.entries.filter(item=>item.withdrawn).map(item=>item.group),
      },
      scenarios:book.scenarios.map(row=>({
        ...terms(row), id:row.id, onBookSUI:units(row.bookFilled,9), outsideSUI:units(row.outside,9),
        holding:holding(row),
        visibleSUI:units(row.visible,9), dropBps:row.moveBps, feeUSDC:units(row.exchangeFee,6),
        bookAverageUSDCPerSUI:units(row.bookAverage,12), effectiveUSDCPerSUI:units(row.effectivePrice,12),
        impactPpm:row.impactPpm?.toString() ?? null, slippagePpm:row.slippagePpm?.toString() ?? null,
        allInLossPpm:row.lossPpm?.toString() ?? null,
        exceedsSlippage:row.exceedsSlippage,
        filledAtOrAboveLimitSUI:units(row.trace.atOrAbove,9),
        firstExcessSlippageFillSUI:row.trace.firstExcess === null ? null :
          units(row.trace.stops[row.trace.firstExcess]!.cumulative,9),
      })),
    },
    position:position && {
      basis:study.exposureBasis,
      holdingSUI:units(position.inventory,9), shortSUI:units(position.short,9), remainingSUI:units(position.remaining,9),
      adverseRevaluationUSDC:units(position.markLoss,6),
    },
    staging:staging && {
      selected:tranche(staging.current), noRefill:tranche(staging.none), fullRefill:tranche(staging.full),
      minimum:tranche(staging.firstPassing), prior:tranche(staging.previous),
      adverse:{ selected:tranche(staging.adverse.current), minimum:tranche(staging.adverse.firstPassing),
        noRefill:tranche(staging.adverse.none), fullRefill:tranche(staging.adverse.full) },
      stages:staging.current.rows.map(row=>({
        requestedSUI:units(row.amount,9), availableSUI:units(row.available,9),
        filledSUI:units(row.filled,9), feeUSDC:units(row.fee,6), netUSDC:units(row.net,6),
      })),
    },
    pool:pool && {
      standalone:poolOutput(pool.full), selected:poolOutput(pool.current), afterExit:poolOutput(pool.stressed),
      adverse:pool.shifts && {
        bidAndSpotDrop:shifts(pool.shifts.initial.moved), firstFailure:shifts(pool.shifts.initial.firstFailure),
        prior:shifts(pool.shifts.initial.previous), dropAfterExit:shifts(pool.shifts.withdrawn.moved),
        firstFailureAfterExit:shifts(pool.shifts.withdrawn.firstFailure), priorAfterExit:shifts(pool.shifts.withdrawn.previous),
      },
      boundary:pool.boundary && { before:poolOutput(pool.boundary.before), after:poolOutput(pool.boundary.after) },
      grid:grid(pool.normalSearch), gridAfterExit:grid(pool.stressedSearch),
    },
  };
}
