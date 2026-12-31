import { useId, useMemo, useState } from "react";
import { ArrowLeftRight, Pin } from "lucide-react";
import { useNow } from "../lib/rehearsal";
import { cash, px, signedCash, sizeLabel, snapshotFresh, type DeskCase, type Snapshot } from "./case";
import { compareCases, repricePin, type BidChange, type EvaluatedCase } from "./compare";
import { sourceTitle } from "./SourcePanel";
import "./case-comparison.css";

function SnapshotAge({ snapshot }: { snapshot: Snapshot }) {
  const now = useNow(1000);
  return snapshotFresh(snapshot, now) ? null : <strong className="pin-historical">Historical snapshot · </strong>;
}

function SourceLine({ data }: { data: DeskCase }) {
  const source = data.source;
  const time = source.kind === "snapshot" ?
    " · " + new Date(source.snapshot.observedAt).toISOString().replace("T", " ").replace("Z", " UTC") : "";
  return <>{!data.imported && source.kind === "snapshot" && <SnapshotAge snapshot={source.snapshot}/>}
    {sourceTitle(data)}{data.imported && " · unverified"}{time}</>;
}

const grade = (value: bigint) => value > 0n ? "good" : value < 0n ? "bad" : undefined;
const margin = (value: bigint) => value === 0n ? "exactly meets the pinned floor" :
  value > 0n ? "beats the pinned floor by " + cash(value) + " USDC" :
    "misses the pinned floor by " + cash(-value) + " USDC";

const pageSize = 8;
function BidChanges({ bids }: { bids: BidChange[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("All");
  const [page, setPage] = useState(0);
  const rows = filter === "All" ? bids : bids.filter(b => b.kind === filter);
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const index = Math.min(page, last);
  const first = index * pageSize;
  return <div className="bid-changes">
    <button type="button" className="desk-link" aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(!open)}>{open ? "Hide bid changes" : "Inspect bid changes"}</button>
    <div id={id} hidden={!open}>
      <p>Visible SUI at each price before shocks, highest price first. A missing price counts as zero. These differences cannot tell you why a bid changed.</p>
      <div className="bid-controls">
        <select aria-label="Filter bid changes" value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }}>
          <option value="All">All changes ({bids.length})</option>
          {(["Added", "Removed", "Resized"] as const).map(kind =>
            <option key={kind} value={kind}>{kind} ({bids.filter(b => b.kind === kind).length})</option>)}
        </select>
        <span role="status">{!rows.length ? "No matching prices" :
          (first + 1) + "–" + Math.min(rows.length, first + pageSize) + " of " + rows.length + " prices"}</span>
        {last > 0 && <div>
          <button className="btn btn-sm" type="button" aria-label="Previous bid changes" disabled={!index} onClick={() => setPage(index - 1)}>Previous</button>
          <button className="btn btn-sm" type="button" aria-label="Next bid changes" disabled={index === last} onClick={() => setPage(index + 1)}>Next</button>
        </div>}
      </div>
      <ul aria-label="Bid sizes before shocks">
        {rows.slice(first, first + pageSize).map(({price, before, after, kind}) =>
          <li key={String(price)}>
            <div><strong>{px(price)} USDC/SUI</strong><span>{kind}</span></div>
            <dl>
              <div><dt>Pinned · SUI</dt><dd>{sizeLabel(before)}</dd></div>
              <div><dt>Current · SUI</dt><dd>{sizeLabel(after)}</dd></div>
              <div><dt>Change · SUI</dt><dd>{after > before && "+"}{sizeLabel(after - before)}</dd></div>
            </dl>
          </li>)}
      </ul>
    </div>
  </div>;
}

function ComparisonRows({ pin, current }: { pin: EvaluatedCase; current: EvaluatedCase }) {
  const { delta, edits, sameSize, changed, bids } = compareCases(pin, current);
  const repriced = useMemo(() => changed ? repricePin(pin, current.data.source) : undefined,
    [changed, pin, current.data.source]);
  const showNet = ({primary:{result}}: EvaluatedCase) => !result ? "Unavailable" : result.net === null ?
    sizeLabel(result.unfilled) + " SUI unfilled" : cash(result.net);
  const showMargin = ({primary:{result}}: EvaluatedCase) => result?.margin == null ? "—" : signedCash(result.margin);
  const pool=pin.primary.basis==="pool"||current.primary.basis==="pool";
  const unchanged = !changed && !edits.length;
  return <>
    <div className="pin-readout" role="status" aria-atomic="true">
      {unchanged ? <p>Same bids and inputs. Edit a parameter or load another book to compare.</p> :
        !sameSize ? <p>Sale sizes differ · {sizeLabel(pin.a.quantity)} vs {sizeLabel(current.a.quantity)} SUI. Match sizes to compare proceeds.</p> :
        !delta ? <p>At least one split cannot fill the sale. Proceeds changes are unavailable.</p> :
        <>
          <dl>
            <div><dt>Net change</dt><dd data-result={grade(delta.net)}>{signedCash(delta.net)}</dd></div>
            <div><dt>Floor change</dt><dd>{signedCash(delta.floor)}</dd></div>
            <div><dt>Margin change</dt><dd data-result={grade(delta.margin)}>{signedCash(delta.margin)}</dd></div>
          </dl>
          <p>USDC · Current {current.primary.basis==="pool"?"pool-only sale":"split"} {margin(delta.againstPin)}.
            {delta.floor < 0n && current.primary.result?.passes && delta.againstPin < 0n &&
              <strong> It passes only with the lower floor.</strong>}
          </p>
        </>}
    </div>
    <details>
      <summary>Compare cases · {edits.length} input{edits.length === 1 ? "" : "s"} changed · {changed} bid {changed === 1 ? "price" : "prices"} affected</summary>
      <div className="pin-detail">
        <table aria-label="Pinned and current sale cases">
          <thead><tr><th scope="col">{pool?"Sale case":"Selected split"}</th><th scope="col">Pinned</th><th scope="col">Current</th></tr></thead>
          <tbody>
            <tr><th scope="row">Source</th><td><SourceLine data={pin.data}/></td><td><SourceLine data={current.data}/></td></tr>
            {pool && <tr><th scope="row">Baseline</th>{[pin,current].map(({primary},i)=>
              <td key={i}>{primary.basis==="pool"?"Pool only, before withdrawal":"Selected book and buyer split"}</td>)}</tr>}
            <tr><th scope="row">Net · USDC</th><td>{showNet(pin)}</td><td>{showNet(current)}</td></tr>
            <tr><th scope="row">Floor · USDC</th><td>{cash(pin.a.target)}</td><td>{cash(current.a.target)}</td></tr>
            <tr><th scope="row">Margin · USDC</th><td>{showMargin(pin)}</td><td>{showMargin(current)}</td></tr>
            {edits.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.before}</td><td>{row.after}</td></tr>)}
          </tbody>
        </table>
        <div>
          {repriced && <>
            <h3>Changing only the bids</h3>
            <p>Keep the pinned sale, split, shocks, fees and floor. On the current bids, that split
              {repriced.net === null ? " leaves " + sizeLabel(repriced.unfilled) + " SUI unfilled." :
                " returns " + cash(repriced.net) + " USDC and " + margin(repriced.margin!) + "."}
              {repriced.net !== null && pin.route.net !== null &&
                <strong> Net change from bids alone · {signedCash(repriced.net - pin.route.net)} USDC.</strong>}
            </p>
          </>}
          <p>Each price with added, removed or resized bids counts once, before shocks. The table shows only changed inputs below the margin.</p>
          <p>Swap to edit the pinned case and keep the current one as the new comparison. Print and export include only the current case. Reloading clears both.</p>
        </div>
        {!!changed && <BidChanges bids={bids}/>}
      </div>
    </details>
  </>;
}

export function CaseComparison({ pin, current, swap }: {
  pin: EvaluatedCase; current?: EvaluatedCase; swap: () => void;
}) {
  return <section className="sale-pin" aria-label="Sale comparison">
    <div className="pin-origin">
      <h2><Pin size={15}/> Pinned case</h2>
      <small><SourceLine data={pin.data}/></small>
      <b>{sizeLabel(pin.a.quantity)} SUI · {pin.primary.basis==="pool"?"Pool only":sizeLabel(pin.route.outside)+" outside"}</b>
      <small>{!pin.primary.result ? "No pool quote" : pin.primary.result.net === null ? sizeLabel(pin.primary.result.unfilled) + " SUI unfilled" :
        cash(pin.primary.result.net) + " USDC net"}</small>
    </div>
    {current ? <ComparisonRows pin={pin} current={current}/> :
      <p role="status" className="pin-readout">Pinned case kept. Correct the current inputs to compare.</p>}
    <button type="button" className="btn btn-sm" disabled={!current} onClick={swap}><ArrowLeftRight size={15}/> Swap cases</button>
  </section>;
}
