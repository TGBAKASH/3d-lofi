import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import {
  DEEPBOOK_SUI_USDC, saleDecimal, type SaleAllocation, type SaleAnalysis,
} from "../../../../packages/policy/src/executionCapacity.ts";
import { baseline, cash, cutLabel, px, quoteRequirement, ranges, recent, signedCash, sizeLabel, snapshotFresh, type DeskCase } from "./case";
import { assessStudy } from "./study";
import { sourceTitle } from "./SourcePanel";
import { StudyReport } from "./StudyReport";
import "./report.css";

type Props = { data: DeskCase; a: SaleAnalysis; route: SaleAllocation };
const stamp = (ms: number) => new Date(ms).toISOString().replace("T", " ").replace("Z", " UTC");
const cut = (n: number | null) => n === null ? "fails even at 0%" : "up to " + cutLabel(n);
const verdict = {
  passes: "Meets floor", shortfall: "Below floor", depth: "Insufficient depth", minimum: "Below book minimum",
};

// Prefer a line break at the decimal point when a large total needs two lines.
function amount(value: string) {
  const [whole, fraction] = value.split(".");
  return <>{whole}<wbr/>.{fraction}</>;
}

// Rendering the entire ledger on every keystroke would duplicate up to 200 rows.
// Chrome snapshots the DOM synchronously after beforeprint. Media changes also
// cover print preview in browsers which switch media without firing that event.
export function CaseReport(props: Props) {
  const [printedAt, setPrintedAt] = useState<number | null>(() => window.matchMedia("print").matches ? Date.now() : null);
  useEffect(() => {
    const print = window.matchMedia("print");
    const before = () => flushSync(() => setPrintedAt(Date.now()));
    const update = () => setPrintedAt(time => print.matches ? time ?? Date.now() : null);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", update);
    print.addEventListener("change", update);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", update);
      print.removeEventListener("change", update);
    };
  }, []);
  return printedAt === null ? null : <Report {...props} at={printedAt}/>;
}

function Report({ data, a, route, at }: Props & { at: number }) {
  const { ticket, shock } = data;
  const study=assessStudy(data,at);
  const primary=baseline(a,route,study);
  const used = new Map(route.fills.map(f => [f.index, f.size]));
  const original = a.levels.reduce((sum, row) => sum + row.original, 0n);
  const scenarios = [
    ["Original book", a.base], ["Stressed book", a.exchangeOnly], ["Selected split", route],
    ["Least outside", a.minimumPassingAllocation], ["Best proceeds", a.best],
  ] as const;
  return <article className="case-report" aria-label="Execution rehearsal report">
    <header>
      <div className="report-line"><b>LOFI CITADEL · SUI / USDC</b><span>Prepared {stamp(at)}</span></div>
      <h1>Execution rehearsal</h1>
      <p>{sourceTitle(data)} · {data.imported ? "Unverified file · " : ""}Scenario only. No order or price guarantee.</p>
    </header>
    {primary.basis==="pool" ? <section className="report-outcome">
      <div className="report-line">
        <h2>Pool only · before withdrawal</h2>
        <strong>{primary.result?.net==null?"Unavailable":cash(primary.result.net)+" USDC net"}</strong>
      </div>
      <p>Minimum proceeds <b>{cash(a.target)} USDC</b> · {primary.result?.margin==null ? "No complete estimate." :
        <>Margin <b>{signedCash(primary.result.margin)} USDC</b></>}</p>
      <p>No order book or available buyer. This assumes a separate manual pool for all {sizeLabel(a.quantity)} SUI.</p>
    </section> : <section className="report-outcome">
      {data.source.kind==="empty" && <p>No bids supplied. The selected buyer split excludes the separate pool comparison.</p>}
      <div className="report-line">
        <h2>{verdict[route.reason]}</h2>
        <strong>{route.net === null ? sizeLabel(route.unfilled) + " SUI unfilled" : cash(route.net) + " USDC net"}</strong>
      </div>
      <p>Minimum proceeds <b>{cash(a.target)} USDC</b> · {route.margin === null ?
        "Incomplete sale. No net proceeds or margin reported." : <>Margin <b>{signedCash(route.margin)} USDC</b></>}</p>
      <p>Selected split · {sizeLabel(route.outside)} SUI outside + {sizeLabel(route.exchange)} SUI requested on book.</p>
      <p>Modeled fill · {sizeLabel(route.exchange - route.unfilled)} SUI on book · {sizeLabel(route.filled)} of {sizeLabel(a.quantity)} SUI total.</p>
    </section>}

    <section>
      <h2>Mandate and assumptions</h2>
      <dl className="report-grid">
        <div><dt>Sale size</dt><dd>{sizeLabel(a.quantity)} SUI</dd></div>
        <div><dt>Reference price</dt><dd>{px(a.reference)} USDC/SUI</dd></div>
        <div><dt>Loss tolerance</dt><dd>{ticket.maximumLossBps} bp</dd></div>
        <div><dt>Allocation step</dt><dd>{sizeLabel(a.increment)} SUI</dd></div>
        <div><dt>Exchange fee</dt><dd>{ticket.exchangeFeeBps} bp</dd></div>
        <div><dt>Cost reserve</dt><dd>{cash(a.fixed)} USDC</dd></div>
        <div><dt>Outside price, net</dt><dd>{px(a.quote)} USDC/SUI</dd></div>
        <div><dt>Outside size limit</dt><dd>{sizeLabel(saleDecimal(ticket.outsideCapacity, 9, "Capacity", true))} SUI</dd></div>
        <div><dt>Maximum on step</dt><dd>{sizeLabel(a.maxOutside)} SUI outside</dd></div>
      </dl>
      {a.levels.length>0 && <p>Stress in order · {shock.removeBestLevel ? "Remove" : "Keep"} best bid, withdraw {sizeLabel(saleDecimal(shock.withdrawnSUI, 9, "Withdrawal", true))} SUI from the front,
        then cut remaining bids by {cutLabel(shock.depthHaircutBps)}.</p>}
    </section>

    {primary.basis==="split" && <><section>
      <h2>Scenarios</h2>
      <table className="report-scenarios">
        <thead><tr><th scope="col">Scenario</th><th scope="col">Outside · SUI</th><th scope="col">Book request · SUI</th>
          <th scope="col">Net · USDC</th><th scope="col">Margin · USDC</th></tr></thead>
        <tbody>{scenarios.map(([name, row]) =>
          <tr key={name} data-selected={name === "Selected split"}>
            <th scope="row">{name}</th>
            {!row ? <td colSpan={4}>{name === "Least outside" ? "No passing split" : "No complete split"}</td> : <>
              <td>{sizeLabel(row.outside)}</td><td>{sizeLabel(row.exchange)}</td>
              <td>{row.net === null ? verdict[row.reason] : amount(cash(row.net))}</td>
              <td>{row.margin === null ? sizeLabel(row.unfilled) + " SUI unfilled" : amount(signedCash(row.margin))}</td>
            </>}
          </tr>)}</tbody>
      </table>
      <p>Only the original book excludes shocks. Margin equals net proceeds less the full sale’s minimum.</p>
    </section>

    <section>
      <h2>Selected split · USDC</h2>
      {route.complete ? <dl className="report-grid">
        <div><dt>Book gross</dt><dd>{cash(route.grossExchange)}</dd></div>
        <div><dt>Less exchange fee</dt><dd>{cash(route.exchangeFee)}</dd></div>
        <div><dt>Plus outside net</dt><dd>{cash(route.outsideValue)}</dd></div>
        <div><dt>Less reserve</dt><dd>{cash(a.fixed)}</dd></div>
        <div><dt>Rounding adjustment</dt><dd>{signedCash(route.rounding!)}</dd></div>
        <div><dt>Net proceeds</dt><dd>{cash(route.net!)}</dd></div>
      </dl> : <p>{route.reason === "minimum" ? "A nonzero book order must reach the venue minimum." :
        "There are too few visible bids after stress."} Estimated fee on modeled book fills · {cash(route.exchangeFee)} USDC.
        The model does not price a partial sale against the full mandate.</p>}
      {route.requiredQuote !== null && <p>Net outside quote needed at this split · <b>{quoteRequirement(route.requiredQuote)}</b>.</p>}
    </section>

    <section>
      <h2>Passing limits</h2>
      <p>Passing outside amounts in {sizeLabel(a.increment)} SUI steps · <b>{a.bands.length ? ranges(a) + " SUI" : "None"}</b>.</p>
      <p>Lowest net quote across complete splits using a buyer · <b>{a.minimumPrice ?
        quoteRequirement(a.minimumPrice.price) + " at " + sizeLabel(a.minimumPrice.outside) + " SUI outside" : "No eligible split"}</b>.</p>
      <p>Largest passing book sale at the same tolerance, fee and reserve · <b>{a.capacity ? sizeLabel(a.capacity) + " SUI" : "None"}</b>.
        {a.capacity > 0n && " Smaller sales can still fail."}</p>
      <p>Largest uniform cut with other shocks fixed · Book only <b>{cut(a.lastExchangeCut)}</b> · Best permitted split <b>{cut(a.lastCombinedCut)}</b>.</p>
    </section></>}

    <StudyReport data={data} study={study}/>
    <div className="report-detail">
      <section>
        <h2>Source</h2>
        <p><b>{sourceTitle(data)}</b> · {data.source.bids.length} input rows · {a.levels.length} distinct prices.</p>
        {data.imported && <p>Imported inputs are unverified. The desk recalculates results from the case.</p>}
        {data.source.kind === "snapshot" ? <SnapshotNotes data={data} at={at} a={a}/> :
          <p>{data.source.kind === "example" ? "Illustrative prices" : "User-supplied prices"}. No market feed or observation time.</p>}
      </section>
      {a.levels.length>0 && <BidLossNotes a={a} route={route}/>}
      <section>
        <h2>Method and limitations</h2>
        <p>The minimum equals sale size × reference price × (1 − loss tolerance), rounded up to 0.000001 USDC. One basis point (bp) is 0.01%.</p>
        <p>Combine equal bids before stress. Round surviving depth down by price to {DEEPBOOK_SUI_USDC.sizeStep} SUI.
          Fill highest bids first. A nonzero book order must be at least {DEEPBOOK_SUI_USDC.minimum} SUI. Both legs use whole allocation steps.</p>
        <p>Deduct the variable fee on book fills only. Add the net outside proceeds, round down once to 0.000001 USDC and subtract one reserve.
          The adjustment reconciles separately rounded amounts.</p>
        <p>Quotes, buyer capacity, fees and reserve are assumptions. Bids can change.
          The model cannot see hidden liquidity, queue position, gas or actual fee discounts. It reserves nothing and submits no order.</p>
      </section>
      {a.levels.length>0 && <><div className="report-ledger-title">
        <h2>Fill ledger</h2>
        <p>{sizeLabel(original)} SUI before stress · {sizeLabel(a.visible)} SUI available · {sizeLabel(route.exchange - route.unfilled)} SUI filled on book.</p>
      </div>
      <table className="report-ledger">
        <thead><tr><th scope="col">Bid · USDC/SUI</th>
          {["Original", "Removed", "Available", "Book fill", "Unused"].map(label => <th key={label} scope="col">{label} · SUI</th>)}
        </tr></thead>
        <tbody>{a.levels.map((row, i) => {
          const fill = used.get(i) ?? 0n;
          return <tr key={String(row.price)}>
            <th scope="row">{px(row.price)}</th><td>{sizeLabel(row.original)}</td>
            <td>{sizeLabel(row.original - row.size)}</td><td>{sizeLabel(row.size)}</td>
            <td>{sizeLabel(fill)}</td><td>{sizeLabel(row.size - fill)}</td>
          </tr>;
        })}</tbody>
      </table></>}
    </div>
  </article>;
}

function BidLossNotes({ a, route }: Pick<Props, "a" | "route">) {
  const result = a.bidLosses(route.outside);
  const { firstFailure, worst, levels, passing, step, bands } = result;
  const boundary = firstFailure?.boundary;
  return <section className="report-loss">
    <h2>One price removed at a time</h2>
    {!worst ? <p>No surviving price levels to test.</p> : <>
      <p>Keep {sizeLabel(route.outside)} SUI outside and remove one surviving price from the stressed book per test.
        The selected split passes <b>{passing} of {levels.length} tests</b>. Counts carry no probability estimate.</p>
      {firstFailure && boundary && <p>Smallest breaking loss at {px(firstFailure.price)} USDC/SUI · Removing
        {" "}{sizeLabel(boundary.removed - step)} SUI leaves {signedCash(boundary.before.margin!)} USDC margin.
        Removing <b>{sizeLabel(boundary.removed)} SUI</b> leaves {boundary.after.margin === null ?
          sizeLabel(boundary.after.unfilled) + " SUI unfilled" : signedCash(boundary.after.margin) + " USDC margin"}.</p>}
      {!route.passes && <p>The selected split already fails before any additional loss.</p>}
      <p>Worst full loss · {sizeLabel(worst.size)} SUI at {px(worst.price)} USDC/SUI · <b>{worst.after.margin === null ?
        sizeLabel(worst.after.unfilled) + " SUI unfilled" : signedCash(worst.after.margin) + " USDC margin"}</b>.</p>
      <p>Outside sizes passing all tests in {sizeLabel(a.increment)} SUI steps · <b>{bands.length ? ranges(result) + " SUI" : "None within limits"}</b>.</p>
    </>}
  </section>;
}

function SnapshotNotes({ data, a, at }: Omit<Props, "route"> & { at: number }) {
  if (data.source.kind !== "snapshot") return null;
  const { observedAt, fetchedAt, poolId, bestAsk, referencePrice, independent, bids } = data.source.snapshot;
  const current = snapshotFresh(data.source.snapshot, at);
  const matches = (price: string) => saleDecimal(price, 12, "Price") === a.reference;
  return <>
    <p>DeepBook mainnet · {data.imported ? "Unverified file times" : current ? "Within the snapshot time window" : "Historical snapshot"}.</p>
    <p>Observed {stamp(observedAt)} · Retrieved {stamp(fetchedAt)}.</p>
    <p>Pool {poolId}</p>
    <p>Best bid {bids[0]!.price} · Ask {bestAsk} · Midpoint {referencePrice} USDC/SUI.
      {" "}Reference {matches(referencePrice) ? "matches the midpoint" :
        independent && matches(independent.price) ? "matches the comparison trade" : "was set separately"}.</p>
    <p>{independent ? independent.source + " · " + independent.price + " USDC/SUI at " + stamp(independent.observedAt) +
      (data.imported || !current || !recent(independent.observedAt, at) ? " · Historical comparison only." : ".") :
      "Independent trade unavailable. No substitute price used."}</p>
  </>;
}
