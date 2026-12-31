import { useRef, useState } from "react";
import { Box, ChevronRight } from "lucide-react";
import { residualExposure, type SaleRisk, type SaleScenario, type ScenarioId } from "../../../../packages/policy/src/saleRisk.ts";
import { cash, cutLabel, px, signedCash, sizeLabel } from "./case";
import { Fact } from "./StudyUI";
import { percent, scenarioExplanation, scenarioLabel, scenarioNames, shortResult } from "./studyText";

function Overview({ study }: { study: SaleRisk }) {
  const { book, position } = study;
  const { largest, largestSharePpm, three, threeSharePpm, visible, eligible } = book.concentration;
  const original = book.originalConcentration.visible;
  return <>
    <dl className="study-ribbon">
      <Fact label="Remaining depth">{sizeLabel(visible)} SUI</Fact>
      <Fact label="Book request ÷ depth">{percent(book.depthUsePpm)}</Fact>
      <Fact label="Top 3 levels by size">{percent(threeSharePpm)}</Fact>
      <Fact label="Book price impact">{percent(book.selected.impactPpm)}</Fact>
    </dl>
    <div className="study-concentration">
      <p>{sizeLabel(original - visible)} SUI removed from {sizeLabel(original)} SUI.{" "}
        {largest ? <>{book.concentration.count>=3 && <>The three largest surviving levels hold {sizeLabel(three)} SUI. </>}The biggest level is {sizeLabel(largest.size)} SUI
          at {px(largest.price)} USDC/SUI ({percent(largestSharePpm)}).{" "}</> : "No displayed bids remain. "}
        Price levels cannot identify liquidity providers.</p>
      <p>{sizeLabel(eligible)} SUI at prices that individually meet the reference less tolerance after exchange fees, before the cost reserve.</p>
      {position && (position.short
        ? <p className="study-warning">The holding is {sizeLabel(position.short)} SUI short. Check the ticket before relying on a full fill.</p>
        : <p>The ticket represents {percent(position.ticketSharePpm)} of your entered holding.
          {" "}{study.exposureBasis==="pool"?"The pool-only scenario":"The modeled fill"} leaves {sizeLabel(position.remaining!)} SUI exposed. A {cutLabel(study.settings.moveBps)} drop
          from the reference reduces that mark by {cash(position.markLoss!)} USDC.</p>)}
    </div>
  </>;
}

function OutcomeScale({ row, bound }: { row: SaleScenario; bound: bigint }) {
  if (row.margin === null) return <span className="stress-gap" aria-hidden="true"/>;
  // This scale only positions the mark. All labels and floor tests use the
  // original exact amounts, including in a one-millionth boundary test.
  const width = Math.abs(Number(row.margin * 500_000n / bound)) / 10_000;
  return <span className="stress-scale" aria-hidden="true">
    <b data-sign={row.margin > 0n ? "plus" : row.margin === 0n ? "zero" : "minus"} style={{width:width+"%"}}/>
  </span>;
}

function ScenarioDetails({ study, row, inspect }: {
  study: SaleRisk; row: SaleScenario; inspect: (row: SaleScenario) => void;
}) {
  const exposure = residualExposure(study,row.unfilled);
  return <div className="stress-focus">
    <div aria-live="polite" aria-atomic="true">
      <span className="micro">{scenarioNames[row.id]}</span>
      <h3>{shortResult(row)}</h3>
      <p>{scenarioExplanation(study, row)}</p>
      <dl className="stress-facts">
        <Fact label="Filled on book">{sizeLabel(row.bookFilled)} SUI</Fact>
        <Fact label="Outside size">{sizeLabel(row.outside)} SUI</Fact>
        <Fact label="Average · USDC/SUI">{row.bookAverage === null ? "—" : px(row.bookAverage)}</Fact>
        <Fact label="All-in · USDC/SUI">{row.effectivePrice === null ? "—" : px(row.effectivePrice)}</Fact>
        <Fact label="Book impact">{percent(row.impactPpm)}</Fact>
        <Fact label="Book slippage" good={row.exceedsSlippage===null ? undefined : !row.exceedsSlippage}>{percent(row.slippagePpm)}</Fact>
        <Fact label="Exchange fee">{cash(row.exchangeFee)} USDC</Fact>
        <Fact label="All-in loss" good={row.net === null ? undefined : row.passes}>{percent(row.lossPpm)}</Fact>
      </dl>
      {row.trace.firstExcess !== null && <p className="study-warning">Book slippage first exceeds the {cutLabel(study.settings.slippageBps)} limit
        {" "}at {sizeLabel(row.trace.stops[row.trace.firstExcess]!.cumulative)} SUI filled.</p>}
      {row.bookFilled>0n && <p>{sizeLabel(row.trace.atOrAbove)} of {sizeLabel(row.bookFilled)} SUI fills at bids
        individually within the limit. Inspect depth to trace the average.</p>}
      {exposure && exposure.remaining!==study.position?.remaining && <p>After this fill, {sizeLabel(exposure.remaining)} SUI
        remains exposed. A {cutLabel(study.settings.moveBps)} decline from the reference reduces its marked value by{" "}
        {cash(exposure.markLoss)} USDC.</p>}
    </div>
    {row.levels.length>0 && <button className="desk-link" onClick={()=>inspect(row)}><Box size={15}/>Inspect scenario depth <ChevronRight size={15}/></button>}
  </div>;
}

export function ScenarioStudy({ study, inspect, closePreview }: {
  study: SaleRisk; inspect: (row: SaleScenario) => void; closePreview:()=>void;
}) {
  const [choice, setChoice] = useState<ScenarioId>("selected");
  const alternatives = useRef<HTMLDivElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  function choose(id: ScenarioId) {
    if (id !== choice) closePreview();
    setChoice(id);
    // On a phone the explanation comes after the list and may be offscreen.
    // Preserve the user's position when both columns already fit side by side.
    const container = outcome.current;
    const rows = alternatives.current;
    if (container && rows && container.getBoundingClientRect().top >= rows.getBoundingClientRect().bottom - 1) {
      container.focus({preventScroll:true});
      container.scrollIntoView({block:"start"});
    }
  }
  const { book } = study;
  const row = book.scenarios.find(s => s.id === choice) ?? book.selected;
  let bound = 1n;
  for (const scenario of book.scenarios) {
    const value = scenario.margin ?? 0n;
    if (value > bound) bound = value;
    if (value < -bound) bound = -value;
  }
  return <>
    <Overview study={study}/>
    <div className="stress-layout">
      <div ref={alternatives}>
        <div className="stress-heading"><b>Choose a test</b><span>Margin · USDC</span></div>
        <div role="group" aria-label="Execution scenarios" className="stress-rows">
          {book.scenarios.map(s => <button key={s.id} aria-pressed={s.id === row.id}
              aria-label={scenarioNames[s.id] + " · " + scenarioLabel(study,s.id)}
              aria-description={s.margin === null ? shortResult(s) : signedCash(s.margin)+" USDC margin"}
              data-scenario={s.id} onClick={()=>choose(s.id)}>
            <span>{scenarioNames[s.id]}<small>{scenarioLabel(study,s.id)}</small></span>
            <OutcomeScale row={s} bound={bound}/>
            <span data-result={s.passes ? "good" : "bad"}>
              {s.margin === null ? sizeLabel(s.unfilled) : signedCash(s.margin)}
              {s.margin === null && <small>SUI unfilled</small>}
            </span>
          </button>)}
        </div>
        <small>Zero at center. Hatched rows cannot fill the sale. Results are independent sensitivities, with no assigned probabilities.</small>
      </div>
      <div ref={outcome} className="stress-detail" tabIndex={-1}>
        <ScenarioDetails study={study} row={row} inspect={inspect}/>
        <button className="desk-link" type="button" onClick={()=>{
          const selected=alternatives.current?.querySelector<HTMLButtonElement>("button[aria-pressed=true]");
          selected?.focus({preventScroll:true});
          alternatives.current?.scrollIntoView({block:"start"});
        }}>Back to scenarios</button>
      </div>
    </div>
    {book.firstBreach === null && <p>{book.selected.unfilled
      ? "No price-drop boundary can be calculated for an incomplete sale."
      : !book.selected.bookFilled
        ? "No price-drop boundary applies when all SUI is allocated outside."
        : "The modeled split remains above the floor through a 9,999 bp bid decline."}</p>}
    <details className="desk-method"><summary>How to interpret the stress tests</summary>
      <ol>
        <li>Original bids use the selected outside size before any shocks. Each other row starts with the surviving bids after your liquidity shock. The joint test combines the stated withdrawal and price drop.</li>
        <li>The provider exit is a hypothetical share of displayed SUI. A top-bid loss gives the lower proceeds bound and a bottom-bid loss gives the upper bound. Who owns the bids is unknown.</li>
        <li>Book average is the volume-weighted price before fees. Impact measures the price walk from the first available bid. Slippage compares the same average to the reference. These include only the book amount that could fill. Your gross slippage limit is {cutLabel(study.settings.slippageBps)}.</li>
        <li>All-in price divides complete net proceeds by the whole ticket. Loss compares that price with the reference, including the fee, net outside quote and cost reserve. Negative loss means a gain. All prices are USDC per SUI.</li>
        <li>Quote displays round down to twelve places. Ratios round up to 0.0001 percentage point. A dash means a ratio or price is unavailable. Floor comparisons use integer proceeds rounded down and the requirement rounded up to 0.000001 USDC.</li>
      </ol>
    </details>
  </>;
}
