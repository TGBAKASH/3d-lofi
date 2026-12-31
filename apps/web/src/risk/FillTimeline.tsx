import type { SaleScenario } from "../../../../packages/policy/src/saleRisk.ts";
import { cash, cutLabel, px, sizeLabel } from "./case";
import { adjustedBid } from "./depth";
import { percent } from "./studyText";

export function FillTimeline({row, step, limit, jump}:{
  row:SaleScenario; step:number; limit:number; jump:(step:number)=>void;
}) {
  const {stops, firstExcess} = row.trace;
  const stop = stops[step]!;
  const price = adjustedBid(row.levels[stop.index]!.price,row.moveBps);
  const status = stop.exceeds ? step===firstExcess ? "First lot over limit" : "Over limit" : "Within limit";
  return <div className="fill-timeline" role="group" aria-label="Book fill trace">
    <div aria-live="polite" aria-atomic="true">
      <div className="fill-step">
        <strong>{sizeLabel(stop.cumulative)} of {sizeLabel(row.bookFilled)} SUI</strong>
        <span data-excess={stop.exceeds}>{status} · {percent(stop.slippagePpm)}</span>
      </div>
      <p>Through bid {stop.index+1} · {sizeLabel(stop.atPrice)} SUI at {price} USDC/SUI here.
        {" "}Running average {px(stop.average)} USDC/SUI · {cash(stop.gross)} USDC gross.</p>
    </div>
    {stops.length>1 && <label>
      <input type="range" min={0} max={stops.length-1} step={1} value={step} onChange={e=>jump(e.target.valueAsNumber)}
        aria-label="Fill checkpoint" aria-valuetext={sizeLabel(stop.cumulative)+" SUI filled. "+status+"."}/>
      <span>Step {step+1} of {stops.length}</span>
    </label>}
    <div className="fill-steps">
      {firstExcess !== null && firstExcess > 0 &&
        <button type="button" disabled={step===firstExcess-1} onClick={()=>jump(firstExcess-1)}>Last within limit</button>}
      {firstExcess !== null &&
        <button type="button" disabled={step===firstExcess} onClick={()=>jump(firstExcess)}>First over limit</button>}
      {stops.length>1 &&
        <button type="button" disabled={step===stops.length-1} onClick={()=>jump(stops.length-1)}>Final fill</button>}
    </div>
    <small>Trace the first 0.1 SUI, each filled bid and any crossing of the {cutLabel(limit)} average slippage limit.
      Fees and the outside amount are excluded. Steps show fills within the order.</small>
  </div>;
}
