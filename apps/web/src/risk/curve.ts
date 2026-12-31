import type { SaleAllocation, SaleAnalysis } from "../../../../packages/policy/src/executionCapacity.ts";

/** Project only the geometry to floating point. A single drawn segment
 * never bridges an unfillable range. Decisions always come from the engine. */
export function curve(a: SaleAnalysis, selected: SaleAllocation | undefined) {
  const cuts = new Set<bigint>(a.knots);
  for (const band of a.bands) {
    cuts.add(band.from); cuts.add(band.to);
    if (band.from > 0n) cuts.add(band.from-a.increment);
    if (band.to < a.maxOutside) cuts.add(band.to+a.increment);
  }
  if (selected) cuts.add(selected.outside);
  if (a.maxOutside === a.quantity && a.quantity >= a.increment) cuts.add(a.quantity-a.increment);
  const rows = [...cuts].sort((x,y)=>x<y?-1:1).map(x => a.allocation(x));
  const available = rows.filter(r=>r.net!==null);
  const low = available.reduce((n,p)=>p.margin!<n?p.margin!:n,0n);
  const high = available.reduce((n,p)=>p.margin!>n?p.margin!:n,0n);
  const min = Number(low);
  const max = Number(high);
  const space = Math.max(1,(max-min)*.14);
  const top = max+space;
  const bottom = min-space;
  const x = (v: bigint) => a.maxOutside===0n ? 0 : Number(v) / Number(a.maxOutside);
  const y = (margin: bigint) => (top-Number(margin))/(top-bottom);
  const paths: {x:number; y:number}[][] = [];
  let separate = true;
  for(const r of rows) {
    if (r.margin === null) { separate = true; continue; }
    if (separate) paths.push([]);
    paths.at(-1)!.push({x:x(r.outside),y:y(r.margin)});
    separate = false;
  }
  const left = available[0]?.outside;
  // The minimum exchange order can isolate a fully negotiated fill.
  const right = available.slice().reverse().find(r=>r.exchange>0n)?.outside;
  const lastBookStep = a.maxOutside === a.quantity ? a.maxOutside - a.increment : a.maxOutside;
  const gaps: { from: bigint; to: bigint }[] = [];
  if (left !== undefined && left > 0n) gaps.push({ from: 0n, to: left - a.increment });
  if (right !== undefined && right < lastBookStep) gaps.push({ from: right + a.increment, to: lastBookStep });
  return { paths, x, y, left, right, gaps, low, high };
}

const compact = new Intl.NumberFormat("en-US", {
  notation:"compact", maximumSignificantDigits:3, signDisplay:"exceptZero",
});

/** Axis ticks have room for seven monospace characters on a narrow display.
 * The selected split and tick titles always carry the exact cash amounts. */
export function marginTick(micro: bigint) {
  if (micro === 0n) return "Floor";
  const value = Number(micro) / 1e6;
  const label = compact.format(value);
  return label.length <= 7 ? label : (value > 0 ? "+" : "") + value.toExponential(1).replace("e+", "e");
}

/** The native slider UI cannot express all possible MIST values. Expose a
 * step index instead, keeping the exact outside quantity in the text label. */
export function keyboardAllocation(a: SaleAnalysis, selected: bigint, key: string) {
  const move = key==="ArrowRight"||key==="ArrowUp"?1n:key==="ArrowLeft"||key==="ArrowDown"?-1n:
    key==="PageUp"?10n:key==="PageDown"?-10n:null;
  if (key === "Home") return 0n;
  if (key === "End") return a.maxOutside;
  if (move === null) return null;
  const value = selected + move * a.increment;
  return value < 0n ? 0n : value > a.maxOutside ? a.maxOutside : value;
}

export function pointerAllocation(a: SaleAnalysis, at: number) {
  const steps = a.maxOutside / a.increment;
  const scale = 1_000_000n;
  const pos = BigInt(Math.round(Math.min(1,Math.max(0,at)) * Number(scale)));
  return ((steps * pos + scale/2n)/scale) * a.increment;
}
