import { useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { BidLoss, DepthResilience, SaleAllocation, SaleAnalysis, SaleOutcome } from "../../../../packages/policy/src/executionCapacity.ts";
import { useNow } from "../lib/rehearsal";
import { cash, px, ranges, signedCash, sizeLabel, snapshotFresh, type DeskCase, type Snapshot } from "./case";
import "./bidLoss.css";

const resultLabel = {
  passes: "Meets floor", shortfall: "Below floor", depth: "Cannot fill", minimum: "Below minimum",
};

function Observation({ snapshot }: { snapshot: Snapshot }) {
  const now = useNow(1000);
  const current = snapshotFresh(snapshot, now);
  return <small>{current ? "Captured bids" : "Historical bids"} · {new Date(snapshot.observedAt).toISOString().slice(0, 19).replace("T", " ")} UTC</small>;
}

function LossSelector({ levels, row, inspect }: {
  levels: BidLoss[]; row: BidLoss; inspect: (price: bigint) => void;
}) {
  const index = levels.indexOf(row);
  const count = levels.length;
  const select = (i: number) => inspect(levels[i]!.price);
  const held = levels.filter(l => l.after.passes).length;
  const short = levels.filter(l => l.after.reason === "shortfall").length;
  const incomplete = count - held - short;
  return <div className="loss-selector">
    <div className="loss-picker">
      <button type="button" aria-label="Higher bid price" disabled={index === 0} onClick={() => select(index - 1)}><ChevronLeft size={17}/></button>
      <select id="loss-price" value={index} onChange={e => select(Number(e.target.value))}>
        {levels.map((level, i) => <option key={level.index} value={i}>#{level.index + 1} · {px(level.price)}</option>)}
      </select>
      <button type="button" aria-label="Lower bid price" disabled={index === count - 1} onClick={() => select(index + 1)}><ChevronRight size={17}/></button>
    </div>
    <div className="loss-track">
      <div className="loss-cells" data-dense={count > 50}>
        {levels.map(l => <i key={l.index} data-loss={l.after.reason}/>)}
        {count > 1 && <input type="range" min="0" max={count - 1} step="1" value={index}
          aria-label="Surviving prices, highest first"
          aria-valuetext={`${index + 1} of ${count}, ${px(row.price)} USDC per SUI, ${resultLabel[row.after.reason]}`}
          style={{ width: `calc(${100 - 100 / count}% + ${14 / count}px)` }} onChange={e => select(e.target.valueAsNumber)}/>}
      </div>
      <div className="loss-key">
        <span><i data-loss="passes"/>{held} pass</span><span><i data-loss="shortfall"/>{short} below floor</span>
        <span><i data-loss="depth"/>{incomplete} incomplete</span>
      </div>
    </div>
  </div>;
}

function Evidence({ row, route, step }: { row: BidLoss; route: SaleAllocation; step: bigint }) {
  const { boundary, after } = row;
  const rows: [string, bigint, SaleOutcome][] = [[boundary?.removed === step ? "Before loss · last pass" : "Before loss", 0n, route]];
  if (boundary) {
    if (boundary.removed > step) rows.push(["Last pass", boundary.removed - step, boundary.before]);
    rows.push([boundary.removed === row.size ? "First failure · full loss" : "First failure", boundary.removed, boundary.after]);
  }
  if (boundary?.removed !== row.size) rows.push(["Full loss", row.size, after]);
  return <div className="loss-evidence" aria-live="polite" aria-atomic="true">
    <h3>Bid {row.index + 1} · {px(row.price)} USDC/SUI</h3>
    <p>The selected split uses <b>{sizeLabel(row.used)} of {sizeLabel(row.size)} SUI</b> at this price.
      {" "}{route.reason === "minimum" ? "The book order is below the venue minimum." :
        row.used === 0n ? "Losing it leaves the split unchanged." :
        after.unfilled ? `Removing it leaves ${sizeLabel(after.unfilled)} SUI unfilled.` :
        route.net === after.net ? "Lower bids replace the lost size with no change to rounded proceeds." :
        `Lower bids replace all ${sizeLabel(row.used)} SUI for ${cash(route.net! - after.net!)} USDC less after rounding.`}
    </p>
    <div className="loss-proof" data-wide={rows.some(([, size, r]) => sizeLabel(size).length > 14 ||
      (r.net !== null && cash(r.net).length > 16) || (r.margin !== null && signedCash(r.margin).length > 16))}>
      <div className="loss-proof-head" aria-hidden="true">
        <span>Test</span><span>Removed · SUI</span><span>Net · USDC</span><span>Margin · USDC</span>
      </div>
      {rows.map(([label, removed, outcome]) => <div className="loss-proof-row" key={label}>
        <b>{label}</b>
        <span><small>Removed · SUI</small>{sizeLabel(removed)}</span>
        <span><small>Net · USDC</small>{outcome.net === null ? resultLabel[outcome.reason] : cash(outcome.net)}</span>
        <span data-result={outcome.passes ? "good" : "bad"}>
          <small>{outcome.margin === null ? "Unfilled · SUI" : "Margin · USDC"}</small>
          {outcome.margin === null ? sizeLabel(outcome.unfilled) + " SUI left" : signedCash(outcome.margin)}
        </span>
      </div>)}
    </div>
    <small>{boundary ? `The last passing and first failing cuts differ by one venue lot (${sizeLabel(step)} SUI).` :
      route.passes ? "This split still meets the floor after the whole price level disappears." :
        "The selected split already fails before any additional loss."}</small>
  </div>;
}

function LossSummary({ risk, a, route, inspect, choose }: {
  risk: DepthResilience; a: SaleAnalysis; route: SaleAllocation;
  inspect: (price: bigint) => void; choose: (outside: bigint) => void;
}) {
  const first = risk.firstFailure, worst = risk.worst!;
  const common = risk.bands[0]?.from;
  const ordinary = a.minimumPassingAllocation?.outside;
  return <div className="loss-summary">
    <div>
      <small>Smallest loss that breaks this split</small>
      <strong>{first ? sizeLabel(first.boundary!.removed) + " SUI" : route.passes ? "None at one price" : "Already failing"}</strong>
      {first ? <button className="desk-link" onClick={() => inspect(first.price)}>Inspect {px(first.price)} USDC/SUI</button> :
        <small>{route.exchange ? "Only one price changes per test." : "The buyer takes the whole sale."}</small>}
    </div>
    <div>
      <small>Worst result after removal</small>
      <strong data-result={worst.after.passes ? "good" : "bad"}>{worst.after.margin === null ?
        sizeLabel(worst.after.unfilled) + " SUI unfilled" : signedCash(worst.after.margin) + " USDC margin"}</strong>
      {first !== worst ? <button className="desk-link" onClick={() => inspect(worst.price)}>Inspect {px(worst.price)} USDC/SUI</button> :
        <small>At {px(worst.price)} USDC/SUI</small>}
    </div>
    <div>
      <small>Outside sizes passing every test</small>
      <strong>{common === undefined ? "None within limits" : ranges(risk) + " SUI"}</strong>
      {common !== undefined && route.outside !== common ?
        <button className="desk-link" onClick={() => choose(common)}>Test {sizeLabel(common)} SUI outside</button> :
        !route.passes && ordinary !== undefined ?
          <button className="desk-link" onClick={() => choose(ordinary)}>Test first passing split before loss</button> :
          <small>In {sizeLabel(a.increment)} SUI steps</small>}
    </div>
  </div>;
}

export function BidLossPanel({ a, route, data, price, inspect, choose }: {
  a: SaleAnalysis; route?: SaleAllocation; data: DeskCase; price?: bigint;
  inspect: (price: bigint) => void; choose: (outside: bigint) => void;
}) {
  const risk = useMemo(() => route && a.bidLosses(route.outside), [a, route]);
  const row = risk && (risk.levels.find(r => r.price === price) ?? risk.firstFailure ?? risk.worst);
  return <section className="desk-subpanel bid-loss" id="bid-loss" aria-labelledby="bid-loss-title" tabIndex={-1}>
    <div className="desk-section-title">
      <h2 id="bid-loss-title">What if one bid disappears?</h2>
      {data.imported ? <small>File replay · unverified inputs</small> : data.source.kind === "snapshot" ?
        <Observation snapshot={data.source.snapshot}/> : <small>{data.source.kind === "example" ? "Example bids" : "Manual bids"}</small>}
    </div>
    {!route || !risk ? <p>Check the outside allocation to compare the same split across prices.</p> :
      !row ? <p>No bids remain after the selected shocks. There is no additional price to remove.</p> : <>
        <p>Keep {sizeLabel(route.outside)} SUI outside. Remove one price at a time after the existing shocks.
          {" "}This split passes <b>{risk.passing} of {risk.levels.length} tests</b>.</p>
        <LossSummary {...{risk, a, route, inspect, choose}}/>
        <div className="loss-heading"><label htmlFor="loss-price">Inspect a bid · USDC/SUI</label><small>One cell per surviving price, highest first</small></div>
        <LossSelector levels={risk.levels} row={row} inspect={inspect}/>
        <Evidence row={row} route={route} step={risk.step}/>
        <details className="desk-method">
          <summary>How the comparisons work</summary>
          <p>Each test starts after the original shocks. It removes all displayed bids at one price and fills from lower bids where possible.
            The same outside size, price, fee and reserve apply throughout. Counts describe separate scenarios, without assigning probabilities.</p>
          <p>The smallest breaking loss uses the venue lot. The worst full loss leaves the most SUI unfilled, then the lowest net among complete fills.
            Ties use the higher price. A size passes every test only if it meets the floor before and after every individual removal.</p>
        </details>
      </>}
  </section>;
}
