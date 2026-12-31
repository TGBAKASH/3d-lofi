import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ListFilter } from "lucide-react";
import { recordKind, searchRecords } from "../lib/archiveView";
import type { EvidenceRecord } from "../lib/ledger";
import { addressRuns, compareReviews, type ComparisonRow } from "../lib/reviewComparison";
import { DecisionPill } from "./ui";
import "../review-comparison.css";

function Value({ value, other, address }: { value?: string; other?: string; address?: boolean }) {
  if (!value) return <em>Not recorded</em>;
  if (!address) return <span>{value}</span>;
  return <code dir="ltr">{addressRuns(value, other).map((run, i) => run.changed ?
    <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>)}</code>;
}

function Row({ row }: { row: ComparisonRow & { change?: string; id?: string } }) {
  return <div className="review-pair" data-changed={row.changed}>
    <dt>{row.label}{row.changed && <strong>{row.change ?? "Different"}</strong>}{row.id && <small>{row.id}</small>}</dt>
    <dd><span className="review-letter">A</span><Value value={row.a} other={row.b} address={row.address}/></dd>
    <dd><span className="review-letter">B</span><Value value={row.b} other={row.a} address={row.address}/></dd>
  </div>;
}

function Heading({ side, record }: { side: "A" | "B"; record: EvidenceRecord }) {
  return <div className="review-side">
    <div><span className="review-letter">{side}</span> {recordKind[record.kind]}</div>
    <strong>{record.title || "Untitled record"}</strong>
    <time dateTime={new Date(record.createdAt).toISOString()}>{new Date(record.createdAt).toLocaleString()}</time>
    <DecisionPill decision={record.decision.decision}/>
  </div>;
}

function Report({ a, b }: { a: EvidenceRecord; b: EvidenceRecord }) {
  const comparison = compareReviews(a, b);
  const { request, commands, checks, rules, changedRules, verdictChanged } = comparison;
  const [changesOnly, setChangesOnly] = useState(false);
  const show = (row: ComparisonRow) => !changesOnly || row.changed;
  const same = rules.filter(r => !r.changed);
  const statusCount = changedRules.length;
  const groups: [string, ComparisonRow[]][] = [
    ["Declared request", request.filter(show)], ["Proposed commands", commands.filter(show)], ["Saved checks", checks.filter(show)],
  ];
  return <>
    <div className="review-heads">
      <Heading record={a} side="A"/><Heading record={b} side="B"/>
    </div>
    <div className="review-compare-summary">
      <div role="status">
        <strong>{verdictChanged ? "Different policy decisions" : "Same policy decision"}</strong>
        <p>{comparison.summary}{" "}
          {!rules.length ? "No rule details were recorded." : statusCount === 0 ? "Recorded checks agree." :
            statusCount === 1 ? "One rule differs." : statusCount + " rules differ."}</p>
      </div>
      <button type="button" className="filter-chip" aria-pressed={changesOnly} onClick={() => setChangesOnly(!changesOnly)}>
        <ListFilter size={15} aria-hidden="true"/> Differences only
      </button>
    </div>
    {(a.kind === "attack" || b.kind === "attack") && <p className="notice">Policy examples use illustrative payments, activity and dry runs.</p>}
    <small>These are saved results. The Archive keeps the structured request. Original wording, policy settings and activity at review time may be missing. Comparing records cannot approve a payment.</small>
    {changesOnly && !comparison.anyChange && <p className="notice">No differences found in the compared fields. Record times and IDs are shown separately.</p>}
    {groups.map(([title, rows]) => !!rows.length && <div className="review-section" key={title}>
      <h4>{title}</h4>
      {title === "Proposed commands" && !changesOnly && <small>
        Compared in the saved order · A ({a.proposal.intent.commands.length}) · B ({b.proposal.intent.commands.length})
      </small>}
      <dl>{rows.map(row => <Row key={row.label} row={row}/>)}</dl>
    </div>)}
    {(changedRules.length > 0 || !changesOnly) && <div className="review-section">
      <h4>Rule results</h4>
      {!!changedRules.length && <dl>{changedRules.map(row => <Row key={row.id} row={row}/>)}</dl>}
      {!rules.length && <small>No rule results recorded.</small>}
      {!changesOnly && !!same.length && <details>
        <summary>Matching checks ({same.length})</summary>
        <dl>{same.map(row => <Row key={row.id} row={row}/>)}</dl>
      </details>}
    </div>}
    <details className="review-section">
      <summary>Record IDs and exact times</summary>
      <dl>{([
        ["Record ID", a.id, b.id],
        ["Recorded (UTC)", new Date(a.createdAt).toISOString(), new Date(b.createdAt).toISOString()],
        ["Evaluated (UTC)", new Date(a.decision.evaluatedAt).toISOString(), new Date(b.decision.evaluatedAt).toISOString()],
        ["Request ID", a.proposal.id, b.proposal.id],
        ["Intent fingerprint", a.decision.fingerprint, b.decision.fingerprint],
      ] as const).map(([label, a, b]) => <Row key={label} row={{ label, a, b, changed: false }}/>)}</dl>
      <small>A matching fingerprint can cover different guardians, declarations or command order.</small>
    </details>
  </>;
}

export function ReviewComparison({ record, options, onClose }: {
  record: EvidenceRecord; options: EvidenceRecord[]; onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const selectId = useId();
  const [otherId, setOtherId] = useState(() => options[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const matches = searchRecords(options, "all", query);
  const other = options.find(candidate => candidate.id === otherId);
  const selected = other && matches.includes(other);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="review-comparison" aria-label="Compare records">
    <button type="button" className="text-action" onClick={onClose}><ArrowLeft size={15}/> Back to record A</button>
    <h3 ref={heading} tabIndex={-1}>Compare records</h3>
    <div className="review-picker">
      <label className="field"><span>Find record B</span>
        <input type="search" placeholder="Search all other records" value={query} onChange={e => setQuery(e.target.value)}/>
      </label>
      <div className="field"><label htmlFor={selectId}>Compare with</label>
        <select id={selectId} value={selected ? otherId : ""} onChange={e => setOtherId(e.target.value)} disabled={!matches.length}>
          {!selected && <option value="" disabled>{matches.length ? "Choose another record" : "No matching records"}</option>}
          {matches.map(r => <option key={r.id} value={r.id}>
            #{r.id.slice(-8)} · {r.title} · {r.proposal.agentId} · {new Date(r.createdAt).toLocaleString()}
          </option>)}
        </select>
      </div>
    </div>
    {!other ? <p className="notice" role="status">The second record is no longer available. Choose a different record or return to the first.</p> :
      !selected ? <p className="notice" role="status">{matches.length ? "Choose a matching record to compare." : "No other records match that search."}</p> :
      <Report key={other.id} a={record} b={other}/>}
    {selected && <button type="button" className="text-action" onClick={onClose}><ArrowLeft size={15}/> Close comparison</button>}
  </section>;
}
