import { cash, cutLabel, px, signedCash, sizeLabel, type DeskCase } from "./case";
import type { SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";
import { percent, scenarioLabel, scenarioNames, shortResult } from "./studyText";

export function StudyReport({ data, study }: { data: DeskCase; study:SaleRisk }) {
  const { book, settings, position, staging, pool } = study;
  return <>
    {data.source.kind!=="empty" && <section>
      <h2>Execution risk · independent cases</h2>
      <p>Each test uses the selected split after existing shocks unless marked otherwise.
        A comparison includes only a complete sale. No likelihood is assigned to any row.</p>
      <table className="report-stress">
        <thead><tr><th scope="col">Test</th><th scope="col">Book fill · SUI</th>
          <th scope="col">Net · USDC</th><th scope="col">Margin · USDC</th><th scope="col">All-in loss</th></tr></thead>
        <tbody>{book.scenarios.map(row=>
          <tr key={row.id} data-selected={row.id==="selected"}>
            <th scope="row">{scenarioNames[row.id]} · {scenarioLabel(study,row.id)}</th>
            <td>{sizeLabel(row.bookFilled)}</td><td>{row.net === null ? "Incomplete" : cash(row.net)}</td>
            <td>{row.margin === null ? sizeLabel(row.unfilled)+" SUI left" : signedCash(row.margin)}</td>
            <td>{percent(row.lossPpm)}</td>
          </tr>)}</tbody>
      </table>
      <p>Original bids restore removed levels. The provider test withdraws {sizeLabel(book.removed)} SUI at the best prices.
        Removing the same size at the worst prices gives {shortResult(book.providerBack)}. Owner identities are unknown.</p>
      <p>Each extra cut rounds surviving bids down to 0.1 SUI. Exits round up. The price drop applies to bids only.
        The joint test applies both an exit and a price drop. Loss compares net proceeds with the original reference value.</p>
      {book.prior && <p>Last passing whole-bp decline · {book.prior.moveBps} bp leaves {signedCash(book.prior.margin!)} USDC margin.</p>}
      <p>Gross book slippage limit · {cutLabel(settings.slippageBps)} versus reference before fees.
        {book.firstSlippageBreach !== null ? " First excess at a "+book.firstSlippageBreach+" bp bid drop." :
          book.selected.bookFilled ? " No breach through 9,999 bp." : " No book fill to evaluate."}</p>
      {book.selected.bookFilled>0n && <p>Selected book fills · {sizeLabel(book.selected.trace.atOrAbove)} SUI
        at prices individually within the limit.
        {book.selected.trace.firstExcess !== null ?
          " The average first breaches the limit at "+sizeLabel(book.selected.trace.stops[book.selected.trace.firstExcess]!.cumulative)+" SUI matched." :
          " The average stays within the limit throughout."}</p>}
    </section>}
    {book.attribution && <section>
      <h2>Provider breakdown · entered separately</h2>
      <p>Unverified sizes · UTC observation {data.study?.providers?.observedUTC || "not supplied"} ({study.evidence.providers}).{" "}
        {sizeLabel(book.attribution.covered)} SUI assigned to {book.attribution.entries.length} groups.
        {" "}{sizeLabel(book.attribution.unknown)} SUI unassigned. Rank entered groups only by total surviving size.
        {book.attribution.tie && " The smaller group number breaks a tie."}</p>
      <p>Remove {book.attribution.entries.filter(item=>item.withdrawn).map(item=>"#"+item.group).join(", ")} at the supplied prices,
        totaling {sizeLabel(book.attribution.withdrawn)} SUI. The detailed assignments are included in the case file.</p>
    </section>}
    <section>
      <h2>Exposure and concentration</h2>
      {study.snapshot && <p>Spread {percent(study.snapshot.spreadPpm)} of midpoint.
        Reference versus midpoint {percent(study.snapshot.referenceVsMidpointPpm)}.
        {study.snapshot.referenceBeyondTolerance && " This difference exceeds the loss tolerance."}
        {study.evidence.currentComparison && <> Independent trade versus midpoint {percent(study.snapshot.tradeVsMidpointPpm)}.
          {study.snapshot.tradeBeyondTolerance && " This difference exceeds the loss tolerance."}</>}</p>}
      {data.source.kind!=="empty" && <><p>Selected book average {book.selected.bookAverage === null ? "unavailable" : px(book.selected.bookAverage)+" USDC/SUI"}.
        Price walk from the first available bid · {percent(book.selected.impactPpm)}. Slippage versus reference before fees · {percent(book.selected.slippagePpm)}.
        All-in price {book.selected.effectivePrice === null ? "unavailable" : px(book.selected.effectivePrice)+" USDC/SUI"}.</p>
      <p>The three largest price levels account for {sizeLabel(book.concentration.three)} SUI ({percent(book.concentration.threeSharePpm)} of surviving depth).
        Price levels cannot establish common ownership. Ratios round up to 0.0001 percentage point. A dash indicates missing data.</p></>}
      {position ? <p>Entered holding {sizeLabel(position.inventory)} SUI. {position.short
        ? "Short of the requested amount by "+sizeLabel(position.short)+" SUI."
        : (study.exposureBasis==="pool" ? "The pool-only scenario leaves " : "The selected fill leaves ")+sizeLabel(position.remaining!)+" SUI. A "+cutLabel(settings.moveBps)+
          " decline from the reference reduces that mark by "+cash(position.markLoss!)+" USDC."}</p>
        : <p>No holding was supplied. Portfolio concentration is unknown.</p>}
    </section>
    {data.source.kind!=="empty" && <section>
      <h2>Staged book alternative</h2>
      <p>{settings.stages} stages with {cutLabel(settings.refillBps)} of missing bids restored per price, rounded down to 0.1 SUI after each stage.
        Split the book-only ticket as evenly as possible in whole steps, larger stages first. Charge the reserve and round down proceeds each time.</p>
      {staging ? <>
        <p>Without replenishment · {shortResult(staging.none)}. Selected · {shortResult(staging.current)}. Full replenishment · {shortResult(staging.full)}.</p>
        <p>{staging.firstPassing ? "Minimum replenishment to meet the floor · "+cutLabel(staging.firstPassing.refillBps)+"." :
          "No replenishment level meets the floor."} Prices and the timing of new bids are unverified.</p>
        <p>With prices declining evenly to a {cutLabel(settings.moveBps)} drop in the last stage · {shortResult(staging.adverse.current)}.
          {staging.adverse.firstPassing ? " Minimum replenishment · "+cutLabel(staging.adverse.firstPassing.refillBps)+"." :
          " Even full replenishment falls short."}</p>
      </> : <p>No eligible split at the venue minimum and allocation step.</p>}
    </section>}
    {pool && data.study?.pool && <section>
      <h2>Manual constant-product pool · unverified</h2>
      <p>{sizeLabel(pool.x)} SUI and {cash(pool.y)} USDC · {data.study.pool.feeBps} bp pool fee · {cash(pool.extraCost)} USDC extra cost.
        UTC reserve time {data.study.pool.observedUTC || "not provided"} ({study.evidence.pool}).
        This route excludes the negotiated buyer and assumes the pool is independent of the book.</p>
      <p>{data.study.pool.providerShares ? "Entered provider shares in bp · "+data.study.pool.providerShares+"." : "No provider shares supplied."}
        {" "}Withdraw {cutLabel(pool.exitBps)} of both reserves. Selected pool allocation · {data.study.pool.shareBps} bp rounded down to the desk step.</p>
      <p>Pool only · {shortResult(pool.full)}. {pool.current && pool.stressed
        ? sizeLabel(pool.current.poolAmount)+" SUI to pool · "+shortResult(pool.current)+". After exit · "+shortResult(pool.stressed)+"."
        : "Selected share rounds down to zero."}</p>
      {pool.boundary && <p>First failing withdrawal · {cutLabel(pool.boundary.after.exitBps)}.</p>}
      {pool.shifts && <>
        <p>A {cutLabel(settings.moveBps)} spot decline at constant reserve product, with the same bid decline, gives{" "}
          {shortResult(pool.shifts.initial.moved)}. Combined with the withdrawal · {shortResult(pool.shifts.withdrawn.moved)}.</p>
        {pool.shifts.initial.firstFailure && <p>First failure before withdrawal at {pool.shifts.initial.firstFailure.dropBps} bp lower.
          One bp earlier · {shortResult(pool.shifts.initial.previous!)}.</p>}
        {pool.shifts.withdrawn.firstFailure && <p>First failure after withdrawal at {pool.shifts.withdrawn.firstFailure.dropBps} bp lower.
          One bp earlier · {shortResult(pool.shifts.withdrawn.previous!)}.</p>}
      </>}
      {pool.stressedSearch.best && <p>Highest net after withdrawal over eligible whole-bp splits · {shortResult(pool.stressedSearch.best.sale)}
        {" "}at {sizeLabel(pool.stressedSearch.best.sale.poolAmount)} SUI through the pool. No routing or execution guarantee.</p>}
      <p>Output equals USDC reserve times fee-adjusted SUI input divided by SUI reserve plus that input. Round down each venue separately.</p>
    </section>}
  </>;
}
