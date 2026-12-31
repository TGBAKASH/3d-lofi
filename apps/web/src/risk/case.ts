import {
  analyzeExecution, saleDecimal, saleUnits,
  type Bid, type ExecutionMandate, type SaleAllocation, type SaleAnalysis, type SaleOutcome,
} from "../../../../packages/policy/src/executionCapacity.ts";
import { assessStudy, readStudy, studyExport, type StudyDraft } from "./study.ts";
import type { SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";

export type Ticket = { [K in keyof ExecutionMandate]: string };
export type Shock = {
  removeBestLevel: boolean; depthHaircutBps: number; withdrawnSUI: string;
  /** Preserve rejected text for correction without applying a previous cut. */
  invalidCut?: string;
};
export type Inputs = { ticket: Ticket; shock: Shock; allocation: string };
export const POOL_ID = "0xe05dafb5133bcffb8d59f4e12465dc0e9faeaa05e3e342a08fe135800e3e4407";
export const TRADE_SOURCE = "Binance spot · last SUI/USDC trade";
export type Snapshot = {
  schema: "citadel.market.v1"; poolId: typeof POOL_ID; observedAt: number; fetchedAt: number;
  bids: Bid[]; bestAsk: string; referencePrice: string;
  independent?: { source: typeof TRADE_SOURCE; price: string; observedAt: number };
};
export type DepthSource =
  | { kind: "example" | "manual"; bids: Bid[] }
  | { kind: "empty"; bids: [] }
  | { kind: "snapshot"; snapshot: Snapshot; bids: Bid[] };
export type DeskCase = Inputs & { source: DepthSource; imported?: true; study?: StudyDraft };

export const exampleLevels: Bid[] = [
  {price:"2",size:"200000"}, {price:"1.997",size:"150000"}, {price:"1.989",size:"150000"},
  {price:"1.975",size:"120000"}, {price:"1.93",size:"120000"}, {price:"1.89",size:"150000"},
  {price:"1.8",size:"250000"},
];
export const noShock: Shock = { removeBestLevel: false, depthHaircutBps: 0, withdrawnSUI: "0" };
export const MAX_DESK_NUMBER = 40;
export const BID_TEXT_LIMIT = 32_000;
export const CUT_HELP = "Use a cut from 0 to 100% with up to two decimal places.";

/** Keep full text when a percentage is incomplete or out of range. A valid
 * number fits in six characters, including the point, with no rounding. */
export function editCut(shock: Shock, text: string): Shock {
  if (text.length <= 6 && /^(?:\d{1,3}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) {
    const [whole, fraction = ""] = text.split(".");
    const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (bps <= 10_000) return { ...shock, depthHaircutBps:bps, invalidCut:undefined };
  }
  return { ...shock, invalidCut:text };
}
export function exampleCase(): DeskCase {
  return {
    source: { kind: "example", bids: exampleLevels },
    ticket: {
      quantity: "500000", lotSize: "1000", referencePrice: "2", maximumLossBps: "100",
      exchangeFeeBps: "10", fixedCostUSDC: "20", outsidePrice: "1.982", outsideCapacity: "100000",
    },
    shock: { ...noShock, removeBestLevel:true }, allocation:"0",
  };
}

function valid(test: unknown, message = "Invalid order book or date. Check the selected source."): asserts test {
  if (!test) throw new Error(message);
}
function record(value: unknown): asserts value is Record<string, unknown> {
  valid(value && typeof value === "object" && !Array.isArray(value), "Expected a Citadel case.");
}
function decimal(value: unknown) {
  valid(typeof value === "string" && value.length <= MAX_DESK_NUMBER);
  return value;
}
function integer(value: string, name: string) {
  valid(/^\d{1,5}$/.test(value), name + " needs a whole number of basis points.");
  return Number(value);
}
function timeMs(n: unknown): asserts n is number {
  valid(typeof n === "number" && Number.isSafeInteger(n) && n >= 1e12 && n < 1e13);
}
export function recent(ms: number, now: number) {
  return ms >= now - 90_000 && ms <= now + 15_000;
}

/** The indexer's observation and the API's retrieval have separate clocks.
 * Neither timestamp establishes the authenticity of an imported file. */
export function snapshotFresh(snapshot: Snapshot, now: number) {
  return recent(snapshot.observedAt, now) && recent(snapshot.fetchedAt, now);
}

function cleanBids(value: unknown, provider: boolean) {
  valid(Array.isArray(value) && value.length > 0 && value.length <= (provider ? 50 : 200));
  let prev: bigint | undefined;
  return value.map((row,i) => {
    record(row);
    const price = decimal(row.price), size = decimal(row.size);
    const scaled = saleDecimal(price,12,"Price on row " + (i+1));
    valid(!provider || prev === undefined || scaled < prev);
    valid(saleDecimal(size,9,"Size on row " + (i+1)) % 100_000_000n === 0n, "Use multiples of 0.1 SUI on row " + (i+1) + ".");
    prev = scaled;
    return {price,size};
  });
}

/** File replay checks the original time relationship. It never asserts that
 * an imported provider name proves the file's authenticity or freshness. */
export function readSnapshot(value: unknown, now: number | null): Snapshot {
  record(value);
  valid(value.schema === "citadel.market.v1" && value.poolId === POOL_ID);
  timeMs(value.observedAt); timeMs(value.fetchedAt);
  valid(recent(value.observedAt,value.fetchedAt) && (now === null ||
    (recent(value.observedAt,now) && recent(value.fetchedAt,now))), "Snapshot is outside the time window. Check your clock and refresh.");
  const bids = cleanBids(value.bids,true);
  const bestAsk = decimal(value.bestAsk), referencePrice = decimal(value.referencePrice);
  const bid = saleDecimal(bids[0]!.price,12,"Bid"), ask = saleDecimal(bestAsk,12,"Ask");
  valid(ask > bid && 2n * saleDecimal(referencePrice,12,"Midpoint") === bid + ask);
  const snapshot: Snapshot = {
    schema:"citadel.market.v1", poolId:POOL_ID, observedAt:value.observedAt,
    fetchedAt:value.fetchedAt,bids,bestAsk,referencePrice,
  };
  const other = value.independent;
  if (other !== undefined) {
    record(other); timeMs(other.observedAt);
    valid(other.source === TRADE_SOURCE && recent(other.observedAt,value.fetchedAt));
    const price = decimal(other.price);
    saleDecimal(price,12,"Comparison price");
    snapshot.independent = {source:TRADE_SOURCE,price,observedAt:other.observedAt};
  }
  return snapshot;
}

export async function loadMarket(signal: AbortSignal): Promise<Snapshot> {
  const response = await fetch("/api/market/sui-usdc", {
    signal: AbortSignal.any([signal,AbortSignal.timeout(8500)]), cache:"no-store", redirect:"error", credentials:"omit",
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("No verified order book. Check the local Citadel API and try again.");
  }
  return readSnapshot(await response.json(),Date.now());
}

/** Dynamic price fields describe a fresh scenario and must not silently
 * retain the illustrative 2 USDC price or the example's negotiated deal. */
export function marketCase(snapshot: Snapshot, previous?: DeskCase): DeskCase {
  const refreshed = previous?.source.kind === "snapshot" && !previous.imported ? previous : undefined;
  const referencePrice = snapshot.referencePrice;
  return {
    source:{kind:"snapshot",bids:snapshot.bids,snapshot},
    ticket:refreshed ? {...refreshed.ticket,referencePrice} : {
      quantity:"50000", lotSize:"100",referencePrice,maximumLossBps:"100",exchangeFeeBps:"10",
      fixedCostUSDC:"0",outsidePrice:referencePrice,outsideCapacity:"0",
    },
    shock:refreshed?.shock ?? {...noShock}, allocation:refreshed?.allocation ?? "0",
  };
}

/** A missing book is an explicit user choice, never a fallback after a
 * failed read. Require a new reference and discard any assumed buyer. */
export function withoutBids(price:string, previous:DeskCase):DeskCase {
  const referencePrice=saleUnits(saleDecimal(price,12,"Reference price"),12);
  return {
    source:{kind:"empty",bids:[]}, shock:{...noShock},allocation:"0",
    ticket:{...previous.ticket,referencePrice,outsidePrice:referencePrice,outsideCapacity:"0"},
  };
}

export function parseBids(input: string) {
  valid(input.length < BID_TEXT_LIMIT,"Use fewer than 32,000 characters for the bid list.");
  const rows = input.trim().split(/\r?\n/);
  valid(rows.length <= 200 && !!rows[0],"Paste between 1 and 200 lines.");
  return cleanBids(rows.map((line,i) => {
    const columns = line.trim().split(/\s*[,;\t]\s*| +/);
    valid(columns.length === 2 && columns.every(Boolean),"Row " + (i+1) + " needs a price and size separated by a comma.");
    return {price:columns[0],size:columns[1]};
  }),false);
}

export function calculateCase(data: DeskCase) {
  valid(data.shock.invalidCut === undefined, CUT_HELP);
  if (data.source.kind === "empty") {
    valid(!data.source.bids.length && !data.shock.removeBestLevel && data.shock.depthHaircutBps===0 &&
      saleDecimal(data.shock.withdrawnSUI,9,"Withdrawal",true)===0n,
      "A case without bids cannot carry book shocks.");
  }
  const mandate = { ...data.ticket,
    maximumLossBps:integer(data.ticket.maximumLossBps,"Loss tolerance"),
    exchangeFeeBps:integer(data.ticket.exchangeFeeBps,"Exchange fee"),
  };
  return analyzeExecution(data.source.bids,mandate,data.shock);
}

export function analyzeCase(data: DeskCase) {
  try {
    const result = calculateCase(data);
    try {
      const amount = saleDecimal(data.allocation,9,"Outside allocation",true);
      return {result, route:result.allocation(amount)};
    } catch (e) {
      return {result,allocationError:e instanceof Error ? e.message : "Check the outside allocation."};
    }
  } catch (e) { return {error:e instanceof Error ? e.message : "Check the ticket."}; }
}

/** With no order book and no buyer capacity, the only modeled route is the
 * whole pool. Use the same baseline for preview, pin, report and export.
 * The selected book route is still recorded separately, even when empty. */
export function baseline(a: SaleAnalysis, route: SaleAllocation, study?:SaleRisk) {
  if (!a.levels.length && !a.maxOutside) return {
    basis:"pool" as const, result:study?.pool?.full ?? null,
  };
  return {basis:"split" as const,result:route};
}

const FORMAT = "lofi.citadel.execution-case.v1";
export const MAX_CASE = 128 * 1024;
function report(a: SaleAllocation | null) {
  return !a ? null : {
    outsideSUI:saleUnits(a.outside,9), requestedOnBookSUI:saleUnits(a.exchange,9),
    unfilledSUI:saleUnits(a.unfilled,9),result:a.reason,
    netUSDC:a.net === null ? null : saleUnits(a.net,6),
    marginUSDC:a.margin === null ? null : saleUnits(a.margin,6),
    minimumOutsidePrice:a.requiredQuote === null ? null : saleUnits(a.requiredQuote,12),
    fills:a.fills.map(f=>({price:saleUnits(f.price,12),size:saleUnits(f.size,9)})),
  };
}

function lossReport(a: SaleAnalysis, outside: bigint) {
  const { levels, step, passing, bands, firstFailure, worst } = a.bidLosses(outside);
  const outcome = (r: SaleOutcome) => ({
    result: r.reason, unfilledSUI: saleUnits(r.unfilled, 9),
    netUSDC: r.net === null ? null : saleUnits(r.net, 6),
    marginUSDC: r.margin === null ? null : saleUnits(r.margin, 6),
  });
  const boundary = firstFailure?.boundary;
  return {
    method: "Remove the remaining bids at one price at a time after existing shocks. Hold the outside size fixed and refill from lower bids. Each test starts from the same stressed book.",
    venueLotSUI: saleUnits(step, 9), testedPrices: levels.length, passingFullRemovals: passing,
    outsideSUIForEveryRemoval: bands.map(b => [saleUnits(b.from, 9), saleUnits(b.to, 9)]),
    smallestBreakingLoss: firstFailure && boundary ? {
      priceUSDCPerSUI: saleUnits(firstFailure.price, 12),
      lastPass: { removedSUI: saleUnits(boundary.removed - step, 9), ...outcome(boundary.before) },
      firstFailure: { removedSUI: saleUnits(boundary.removed, 9), ...outcome(boundary.after) },
    } : null,
    worstFullRemoval: worst ? {
      priceUSDCPerSUI: saleUnits(worst.price, 12), removedSUI: saleUnits(worst.size, 9), ...outcome(worst.after),
    } : null,
  };
}

export function exportCase(data: DeskCase, at: number) {
  const result = calculateCase(data);
  const route = result.allocation(saleDecimal(data.allocation,9,"Outside allocation",true));
  const study = assessStudy(data, at);
  const primary = baseline(result, route, study);
  const { ticket, shock, allocation, source } = data;
  const depth = source.kind === "snapshot" ? {kind:source.kind,snapshot:source.snapshot} : source;
  const file = {
    schema:FORMAT,exportedAt:new Date(at).toISOString(),importedFile:data.imported ?? false,
    inputs:{ticket,shock,allocation,source:depth,study:data.study && readStudy(data.study)},
    evidenceAtExport:study.evidence,
    poolRiskBasis:study.pool?"Model a lower pool spot at constant reserve product. Divide the SUI reserve by the square root of the remaining price fraction and multiply USDC by that root. Apply the same drop to bids. After an exit, also scale both reserves by the remaining share. No intervening trades or fees are inferred.":undefined,
    calculations:{
      baseline: {
        basis:primary.basis, netUSDC:primary.result?.net==null?null:saleUnits(primary.result.net,6),
        marginUSDC:primary.result?.margin==null?null:saleUnits(primary.result.margin,6),
      },
      minimumProceedsUSDC:saleUnits(result.target,6), capacitySUI:saleUnits(result.capacity,9),
      admissibleOutsideSUI:result.bands.map(b=>[saleUnits(b.from,9),saleUnits(b.to,9)]),
      highestPassingCutBps:{exchange:result.lastExchangeCut,combined:result.lastCombinedCut},
      referenceBook:report(result.base), stressedBook:report(result.exchangeOnly), selected:report(route),
      bestModeledSplit:report(result.best), leastOutside:report(result.minimumPassingAllocation),
      singlePriceLoss:lossReport(result,route.outside),
      executionRisk:studyExport(study),
    },
    riskBasis:"Each stress starts from the selected split on surviving bids except the original book, buyer loss and joint exit and drop. Provider withdrawal uses a hypothetical share with best-first and worst-first limits. Optional anonymous group sizes are unverified. Rank only entered groups by total surviving size and break ties with the smaller number. Gross book slippage is measured against the reference before fees. Stage replenishment replaces missing depth per price in 0.1 SUI lots. Each stage pays the reserve. Adverse stages decline linearly from flat to the full bid drop. The optional constant-product pool is manual and uses an input fee. Stage and pool alternatives exclude the outside buyer. Scenarios have no assigned probability.",
    basis:"Local scenario only. 0.1 SUI venue lot and 1 SUI minimum book order. Removed best price, then front withdrawal, then proportional depth cut rounded down per price. Variable fee on book only, net outside quote. One fixed reserve. Aggregate proceeds rounded down, floor up to 0.000001 USDC. No order, guarantee, reservation or authorization.",
  };
  // Five complete fill lists on a 200-price book can exceed the import
  // limit with pretty-printing. Drop whitespace before sacrificing evidence.
  const pretty = JSON.stringify(file,null,2);
  if (new TextEncoder().encode(pretty).byteLength <= MAX_CASE) return pretty;
  const compact = JSON.stringify(file);
  valid(new TextEncoder().encode(compact).byteLength <= MAX_CASE,"Case exceeds 128 KiB.");
  return compact;
}

/** Whitelist all fields. Recompute everything from raw inputs, never trust
 * an imported verdict, amount, link, independent label or execution flag. */
export function importCase(text: string): DeskCase {
  valid(text.length <= MAX_CASE && new TextEncoder().encode(text).byteLength <= MAX_CASE,"Case exceeds 128 KiB.");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("Choose a Citadel case in JSON format."); }
  record(value);
  valid(value.schema === FORMAT,"This file is not a supported Citadel execution case.");
  const data = value.inputs; record(data);
  const fields = data.ticket; record(fields);
  const ticket = exampleCase().ticket;
  for (const key of Object.keys(ticket) as (keyof Ticket)[]) ticket[key] = decimal(fields[key]);
  const shock = data.shock; record(shock);
  valid(typeof shock.removeBestLevel === "boolean" && typeof shock.depthHaircutBps === "number");
  const depth = data.source; record(depth);
  let source: DepthSource;
  if (depth.kind === "snapshot") {
    const snapshot = readSnapshot(depth.snapshot,null);
    source = {kind:"snapshot",snapshot,bids:snapshot.bids};
  } else if (depth.kind === "empty") {
    valid(Array.isArray(depth.bids) && depth.bids.length===0,"A case without an order book cannot include bids.");
    source={kind:"empty",bids:[]};
  } else {
    valid(depth.kind === "manual" || depth.kind === "example");
    const bids = cleanBids(depth.bids,false);
    valid(depth.kind !== "example" || JSON.stringify(bids) === JSON.stringify(exampleLevels),"Modified examples must use manual depth.");
    source = {kind:depth.kind,bids};
  }
  const candidate: DeskCase = {
    source,ticket,imported:true,allocation:decimal(data.allocation),
    shock:{removeBestLevel:shock.removeBestLevel,depthHaircutBps:shock.depthHaircutBps,withdrawnSUI:decimal(shock.withdrawnSUI)},
  };
  if (data.study !== undefined) candidate.study = readStudy(data.study);
  calculateCase(candidate).allocation(saleDecimal(candidate.allocation,9,"Outside allocation",true));
  assessStudy(candidate, Date.now());
  return candidate;
}

export function asText(n: bigint, places: 6 | 9 | 12, minDecimals = 0) {
  const [whole, tail = ""] = saleUnits(n,places).split(".");
  const fraction = tail.padEnd(minDecimals,"0");
  return whole!.replace(/\B(?=(\d{3})+(?!\d))/g,",") + (fraction ? "." + fraction : "");
}
export const sizeLabel = (n: bigint) => asText(n,9);
export const cash = (n: bigint) => asText(n,6,2);
export const signedCash = (n: bigint) => (n > 0n ? "+" : "") + cash(n);
export const px = (n: bigint) => asText(n,12);
export function quoteRequirement(price: bigint) {
  if (price === 0n) return "Any positive quote";
  if (price > 10n**24n) return "Above the supported price range";
  return px(price)+" USDC/SUI";
}
export const cutLabel = (n: number) => (n/100).toFixed(2).replace(/\.?0+$/,"") + "%";
export const ranges = (a: Pick<SaleAnalysis,"bands">) => a.bands.map(b => b.from === b.to ?
  sizeLabel(b.from) : sizeLabel(b.from) + "–" + sizeLabel(b.to)).join(" or ");
