import type { SaleRisk, SaleScenario, ScenarioId } from "../../../../packages/policy/src/saleRisk.ts";
import { cash, cutLabel, signedCash, sizeLabel } from "./case.ts";

export const scenarioNames = {
  normal: "Original bids",
  selected: "Selected split",
  depth: "Depth reduction",
  provider: "Provider exit",
  attributed: "Largest groups",
  move: "Market drop",
  partial: "Partial fill",
  breach: "Loss limit",
  slippage: "Book slippage",
  buyer: "Buyer unavailable",
  joint: "Exit and drop",
} as const satisfies Record<ScenarioId, string>;

/** Percentages come from conservative integer millionths. Keep both final
 * digits of a basis point, including values smaller than a single bp. */
export function percent(ppm: bigint | null) {
  if (ppm === null) return "—";
  const abs = ppm < 0n ? -ppm : ppm;
  const fraction = String(abs % 10_000n).padStart(4, "0").replace(/0+$/, "");
  return (ppm < 0n ? "−" : "") + String(abs / 10_000n) + (fraction ? "." + fraction : "") + "%";
}

export function shortResult(row: { unfilled: bigint; net: bigint | null }) {
  return row.net === null ? sizeLabel(row.unfilled) + " SUI unfilled" : cash(row.net) + " USDC net";
}

export function scenarioLabel(study: SaleRisk, id: ScenarioId) {
  const { settings, book } = study;
  switch (id) {
    case "normal": return "Before shocks";
    case "selected": return "Current assumptions";
    case "depth": return "−" + cutLabel(settings.depthCutBps) + " per price";
    case "provider": return cutLabel(settings.providerExitBps) + " at the front";
    case "attributed": return sizeLabel(book.attribution!.withdrawn) + " SUI exit";
    case "move": return "−" + cutLabel(settings.moveBps) + " on bids";
    case "partial": return cutLabel(settings.partialFillBps) + " book cap";
    case "breach": return book.firstBreach ? book.firstBreach + " bp lower" : "Already below";
    case "slippage": return book.firstSlippageBreach ? book.firstSlippageBreach + " bp lower" : "Already over";
    case "buyer": return "Book only";
    case "joint": return cutLabel(settings.providerExitBps) + " exit · −" + cutLabel(settings.moveBps);
  }
}

export function scenarioExplanation(study: SaleRisk, row: SaleScenario) {
  const { book, settings } = study;
  const front = sizeLabel(book.removed) + " SUI";
  switch (row.id) {
    case "normal":
      return "Use the same outside allocation with all original bids, before any depth is removed.";
    case "selected":
      return book.stressDelta === null
        ? "At least one version cannot fill the ticket. There is no like-for-like proceeds change."
        : "With the same outside size, the selected shocks change proceeds by " + signedCash(book.stressDelta) + " USDC.";
    case "depth":
      return "Reduce each surviving bid by " + cutLabel(settings.depthCutBps) + ". Round the rest down to 0.1 SUI per price.";
    case "provider":
      return "Assume providers withdraw " + front + ", rounded up to a whole lot. Removing the best prices first gives the downside. " +
        "Removing the same size from the back gives " + shortResult(book.providerBack) + ". The book does not identify owners.";
    case "attributed": {
      const groups=book.attribution!;
      const ids=groups.entries.filter(item=>item.withdrawn).map(item=>"#"+item.group);
      return "Remove "+ids.join(", ")+" at their entered prices. These groups hold "+percent(groups.withdrawnPpm)+
        " of surviving bids. "+(groups.unknown ? sizeLabel(groups.unknown)+" SUI remains unassigned. Other groups could be larger." :
          "All surviving bids are assigned by the operator.")+(groups.tie ? " Tied amounts use the smaller group number first." : "");
    }
    case "move":
      return "Reduce all surviving bid prices by " + cutLabel(row.moveBps) +
        ". Keep the original floor, fees and any outside quote fixed.";
    case "partial":
      return "Stop matching after at most " + sizeLabel(book.halt) + " SUI on the book. " +
        (row.unfilled ? "Unfilled SUI stays exposed. A partial fill cannot meet the full-sale requirement." : "All SUI is allocated outside.");
    case "breach":
      return book.prior
        ? "At " + (row.moveBps - 1) + " bp lower the margin is " + signedCash(book.prior.margin!) +
          " USDC. A drop of " + row.moveBps + " bp is the first whole-bp decline that misses the floor."
        : "The sale is already below the proceeds floor. No further decline is required.";
    case "slippage":
      return (book.priorSlippage
        ? "A " + row.moveBps + " bp drop first takes gross book slippage over " + cutLabel(settings.slippageBps) +
          ". One bp earlier it is " + percent(book.priorSlippage.slippagePpm) + "."
        : "The average filled bid already breaches the " + cutLabel(settings.slippageBps) + " slippage limit.") +
        " This test excludes fees and the outside leg.";
    case "buyer":
      return "Remove the negotiated allocation. Try to sell the whole ticket on the same surviving bids.";
    case "joint":
      return "Remove " + front + " from the best surviving prices first, then mark remaining bids down by " +
        cutLabel(settings.moveBps) + ". Hold the outside deal unchanged.";
  }
}

export function riskHeadline(study: SaleRisk) {
  const { book, position } = study;
  if (position?.short) return "The ticket exceeds the entered holding by " + sizeLabel(position.short) + " SUI.";
  if (study.exposureBasis==="pool") {
    if(!study.pool) return "No bids supplied. Enter separate reserves to test a pool-only sale.";
    const shift=study.pool.shifts?.initial;
    return shift?.firstFailure ? "The pool-only route first fails after a "+shift.firstFailure.dropBps+" bp decline in spot." :
      "Pool-only sale · "+shortResult(study.pool.full)+".";
  }
  if (book.selected.belowMinimum) return "The book leg is below the 1 SUI minimum.";
  if (book.selected.unfilled) return sizeLabel(book.selected.unfilled) + " SUI is exposed to a missing fill.";
  if (!book.selected.passes && study.staging?.firstPassing && !book.selected.outside) {
    return "A "+study.settings.stages+"-stage sale needs "+cutLabel(study.staging.firstPassing.refillBps)+
      " replenishment between stages at flat prices.";
  }
  if (!book.selected.passes) return "The selected split misses the floor by " + cash(-book.selected.margin!) + " USDC.";
  if (book.selected.exceedsSlippage) return "The net meets the floor but book slippage exceeds " + cutLabel(study.settings.slippageBps) + ".";
  if (book.firstBreach) return "A " + book.firstBreach + " bp drop in bids breaks the proceeds floor.";
  if (!book.selected.bookFilled) return "This split relies entirely on the assumed outside buyer.";
  return "No bid decline through 9,999 bp breaks this split at the assumed outside quote.";
}
