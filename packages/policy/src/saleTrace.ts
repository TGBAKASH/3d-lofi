import { BPS, LOT, ppm, VALUE } from "./saleMath.ts";
import type { FilledRow } from "./saleStress.ts";

export interface FillStop {
  /** Zero-based index in the grouped, descending ledger, including removed prices. */
  index: number;
  atPrice: bigint;
  cumulative: bigint;
  gross: bigint;
  average: bigint;
  slippagePpm: bigint;
  exceeds: boolean;
}
export interface FillTrace {
  /** First lot, each reached price, and exact neighbours of the average limit. */
  stops: FillStop[];
  /** Stop index of the first failed average, or null when no filled lot exceeds it. */
  firstExcess: number | null;
  /** Quantity actually filled at prices individually at or above the limit. */
  atOrAbove: bigint;
}

/** Follow only the lots the scenario matched. Slippage excludes the external
 * leg and all fees. Running average price decreases weakly with bid rank.
 * A crossing inside one price can be located without iterating its lots. */
export function traceFills(
  levels: FilledRow[], reference: bigint, threshold: bigint, moveBps: number,
): FillTrace {
  const shift = BPS - BigInt(moveBps);
  const stops: FillStop[] = [];
  let quantity = 0n, gross = 0n, atOrAbove = 0n;
  let firstExcess: number | null = null;
  for (let index=0; index<levels.length; index++) {
    const row = levels[index]!;
    if (!row.used) continue;
    const bid = row.price * shift;
    if (bid >= threshold) atOrAbove += row.used;
    function checkpoint(atPrice: bigint) {
      const cumulative = quantity + atPrice;
      if (!atPrice || stops.at(-1)?.cumulative === cumulative) return;
      const value = gross + atPrice * bid;
      const benchmark = cumulative * reference * BPS;
      const exceeds = value < cumulative * threshold;
      if (exceeds && firstExcess === null) firstExcess = stops.length;
      stops.push({
        index, atPrice, cumulative, gross:value / (VALUE * BPS), average:value / (cumulative * BPS),
        slippagePpm:ppm(benchmark - value, benchmark)!, exceeds,
      });
    }
    if (!quantity) checkpoint(LOT);
    if (firstExcess === null && bid < threshold) {
      const headroom = gross - quantity * threshold;
      const allowed = headroom / ((threshold - bid) * LOT) * LOT;
      if (allowed < row.used) {
        checkpoint(allowed);
        checkpoint(allowed + LOT);
      }
    }
    checkpoint(row.used);
    quantity += row.used;
    gross += row.used * bid;
  }
  return {stops, firstExcess, atOrAbove};
}
