import { saleDecimal, type SaleAllocation, type SaleAnalysis } from "../../../../packages/policy/src/executionCapacity.ts";
import { analyzeCase, baseline, cash, cutLabel, px, sizeLabel, type DeskCase } from "./case.ts";
import { attributionChanges, reviewStudy, studyChanges } from "./study.ts";

export type EvaluatedCase = { data: DeskCase; a: SaleAnalysis; route: SaleAllocation; primary: ReturnType<typeof baseline> };

/** A separate copy of the inputs is enough. Keep functions, historical
 * verdicts and wallet state out of the comparison. */
export function evaluatePin(data: DeskCase): EvaluatedCase | undefined {
  const { result, route } = analyzeCase(data);
  if (!result || !route) return undefined;
  const study=data.study ? reviewStudy(data, Date.now()).result : undefined;
  return data.study && !study ? undefined : {data, a: result, route, primary:baseline(result,route,study)};
}

function assumptions({ data, a, route }: EvaluatedCase) {
  const { ticket, shock } = data;
  return {
    "Sale · SUI": sizeLabel(a.quantity),
    "Outside · SUI": sizeLabel(route.outside),
    "Reference · USDC/SUI": px(a.reference),
    "Loss tolerance · bp": String(Number(ticket.maximumLossBps)),
    "Exchange fee · bp": String(Number(ticket.exchangeFeeBps)),
    "Reserve · USDC": cash(a.fixed),
    "Allocation step · SUI": sizeLabel(a.increment),
    "Remove best bid": shock.removeBestLevel ? "Yes" : "No",
    "Withdrawn · SUI": sizeLabel(saleDecimal(shock.withdrawnSUI, 9, "Withdrawal", true)),
    "Cut": cutLabel(shock.depthHaircutBps),
    "Outside quote · USDC/SUI": px(a.quote),
    "Outside limit · SUI": sizeLabel(saleDecimal(ticket.outsideCapacity, 9, "Capacity", true)),
    ...studyChanges(data),
  };
}

export interface BidChange {
  price: bigint;
  before: bigint;
  after: bigint;
  kind: "Added" | "Removed" | "Resized";
}

/** Merge the two normalized books in descending price order. Compare
 * original size so a changed shock never looks like a market event. */
function changedPrices(pin: SaleAnalysis, live: SaleAnalysis) {
  const rows: BidChange[] = [];
  let i = 0, j = 0;
  while (i < pin.levels.length || j < live.levels.length) {
    const a = pin.levels[i], b = live.levels[j];
    if (!b || (a && a.price > b.price)) {
      rows.push({ price: a!.price, before: a!.original, after: 0n, kind: "Removed" });
      i++;
    } else if (!a || b.price > a.price) {
      rows.push({ price: b.price, before: 0n, after: b.original, kind: "Added" });
      j++;
    } else {
      if (a.original !== b.original) {
        rows.push({ price: a.price, before: a.original, after: b.original, kind: "Resized" });
      }
      i++;
      j++;
    }
  }
  return rows;
}

export function compareCases(pin: EvaluatedCase, current: EvaluatedCase) {
  const before = assumptions(pin), after = assumptions(current);
  const edits: {label:string;before:string;after:string}[] = (Object.keys(before) as (keyof typeof before)[])
    .filter(k => before[k] !== after[k])
    .map(label => ({ label, before: before[label], after: after[label] }));
  const providers=attributionChanges(pin.data,current.data);
  if(providers)edits.push(providers);
  const bids = changedPrices(pin.a, current.a);
  const sameSize = pin.a.quantity === current.a.quantity;
  const floor = current.a.target - pin.a.target;
  const oldNet=pin.primary.result?.net, newNet=current.primary.result?.net;
  const delta = sameSize && oldNet != null && newNet != null ? {
    net: newNet - oldNet,
    floor,
    margin: newNet - oldNet - floor,
    againstPin: newNet - pin.a.target,
  } : null;
  return { edits, changed: bids.length, bids, sameSize, delta };
}

/** Change only the input book. Even when the new ticket changes size or
 * fails to fill, the old ticket can be assessed against the new depth. */
export function repricePin(pin: EvaluatedCase, source: DeskCase["source"]) {
  // A provider breakdown belongs to one book. It must never invalidate or
  // constrain the selected split when repricing that split on new depth.
  return source.kind==="empty" || pin.data.source.kind==="empty" ? undefined :
    analyzeCase({ ...pin.data, source, study:undefined }).route;
}
