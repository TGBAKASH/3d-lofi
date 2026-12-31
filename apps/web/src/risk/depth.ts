import type { SaleAllocation, SaleAnalysis } from "../../../../packages/policy/src/executionCapacity.ts";
import type { FillStop, SaleScenario } from "../../../../packages/policy/src/saleRisk.ts";

export const MAX_DEPTH_COLUMNS = 16;

export interface Column {
  index: number; start: number; end: number;
  original: bigint; size: bigint; used: bigint;
  first: bigint; last: bigint;
}
export interface DisplayColumn extends Column {
  totalHeight: number; usedHeight: number; remainingHeight: number;
  priceBand?: { eligible: bigint; used: bigint; ratio: number };
  checkpoint?: { exceeds: boolean };
}

/** A whole-bp drop on a 12-place bid can introduce 4 extra digits.
 * Preserve them in the preview rather than rounding a marginal price. */
export function adjustedBid(price: bigint, moveBps: number) {
  const text = (price * BigInt(10_000 - moveBps)).toString().padStart(17,"0");
  const fraction = text.slice(-16).replace(/0+$/,"");
  return text.slice(0,-16).replace(/\B(?=(\d{3})+(?!\d))/g,",") + (fraction ? "." + fraction : "");
}

/** A 200-level book fits into 16 groups, with at most 13 prices per group.
 * When inspecting a group, scale to its own peak but preserve global ledger
 * indices. The matching engine always uses the complete book. */
export function depthColumns(a: SaleAnalysis, route?: SaleAllocation, max = MAX_DEPTH_COLUMNS,
  group?: Pick<Column, "start" | "end">, test?: SaleScenario, slippageBps?:number, stop?:FillStop): DisplayColumn[] {
  const used = new Map(route?.fills.map(fill=>[fill.index,fill.size]));
  const levels = a.levels;
  if (test && (test.levels.length !== levels.length || test.levels.some((row,i) =>
    row.price !== levels[i]!.price || row.size > levels[i]!.original || row.used > row.size))) {
    throw new Error("The stress scenario does not match this order book.");
  }
  if (stop && !test?.trace.stops.includes(stop)) throw new Error("This fill belongs to a different scenario.");
  const matched = (k:number) => stop && k>=stop.index ? k===stop.index ? stop.atPrice : 0n :
    test?.levels[k]?.used ?? used.get(k) ?? 0n;
  const offset = group?.start ?? 0;
  const length = group ? group.end - offset + 1 : levels.length;
  const count = Math.min(max,length);
  const cols: Column[] = [];
  let peak = 0n;
  for (let i=0;i<count;i++) {
    const start = offset + Math.floor(i*length/count), end = offset + Math.floor((i+1)*length/count)-1;
    const c: Column = {index:i,start,end,first:levels[start]!.price,last:levels[end]!.price,original:0n,size:0n,used:0n};
    for (let k=start;k<=end;k++) {
      c.original += levels[k]!.original;
      c.size += test?.levels[k]?.size ?? levels[k]!.size;
      c.used += matched(k);
    }
    if(c.original>peak) peak=c.original;
    cols.push(c);
  }
  const ratio=(x:bigint)=>peak===0n ? 0 : Number(x)/Number(peak);
  return cols.map(col=>{
    const result:DisplayColumn = {
      ...col,totalHeight:ratio(col.original),usedHeight:ratio(col.used),remainingHeight:ratio(col.size-col.used),
    };
    if(stop && stop.index >= col.start && stop.index <= col.end) result.checkpoint={exceeds:stop.exceeds};
    if(test && slippageBps !== undefined && col.size) {
      let eligible=0n, used=0n;
      const threshold=a.reference * BigInt(10_000-slippageBps);
      for(let index=col.start;index<=col.end;index++) {
        const row=test.levels[index]!;
        if(row.price * BigInt(10_000-test.moveBps) >= threshold) { eligible+=row.size; used+=matched(index); }
      }
      result.priceBand={eligible,used,ratio:Number(eligible)/Number(col.size)};
    }
    return result;
  });
}
