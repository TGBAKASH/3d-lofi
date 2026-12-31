import { useId, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Download, FileSpreadsheet, FolderOpen, LockKeyhole, X } from "lucide-react";
import { formatAmount } from "../../../../packages/policy/src/amounts.ts";
import type { ControlSnapshot } from "../../../../packages/policy/src/mandate.ts";
import { downloadJson } from "../lib/planFile";
import { type RegisterRow, type RegisterReport, parseRegister } from "./register";
import "./register.css";

type Finding = RegisterReport["rows"][number];
type Navigation = {onOpen:(reference:string) => void};
type Props = Navigation & {data:ControlSnapshot; report:RegisterReport | null; onRows:(rows:RegisterRow[] | null) => void};
const labels: Record<Finding["issues"][number], string> = {
  duplicate: "Duplicate reference",
  missing: "No active hold",
  unlisted: "Missing from register",
  amount: "Amount mismatch",
  recipient: "Recipient mismatch",
};
const header = "reference,recipient,amount_sui";
// This file is independent of the operator's actual payment book.
const sample = [
  header,
  "OPS-1046,0x" + "de".repeat(32) + ",68500",
  "OPS-1047,0x" + "ce".repeat(32) + ",325000",
  "OPS-1048,0x" + "ba".repeat(32) + ",235001",
].join("\r\n") + "\r\n";

function downloadSample() {
  const file = new Blob([sample], {type:"text/csv;charset=utf-8"});
  const link = document.createElement("a");
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = "citadel-fictional-register.csv";
  try { link.click(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 2000); }
}

function sui(value: string) {
  const [whole, fraction] = formatAmount(value,"SUI").split(".");
  return whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? "." + fraction : "") + " SUI";
}

async function readCsv(file: File) {
  if (file.size >= 1024 * 1024) throw new Error("Choose a CSV file under 1 MiB.");
  let csv: string;
  try {
    csv = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
  } catch {
    throw new Error("Unable to read this file. Save the register as a UTF-8 CSV and try again.");
  }
  return parseRegister(csv);
}

function Entry({row, compare}: {row:RegisterRow; compare:RegisterRow[]}) {
  return <div className="rr-entry">
    <strong className={compare.some(r => r.amount !== row.amount) ? "rr-diff" : undefined}>{sui(row.amount)}</strong>
    <code dir="ltr" className={compare.some(r => r.recipient !== row.recipient) ? "rr-diff" : undefined}>{row.recipient}</code>
  </div>;
}

function Comparison({row,onOpen}: {row:Finding} & Navigation) {
  const {reference, issues, expected, payment} = row;
  return <li className="rr-comparison">
    <div className="rr-reference">
      <b>{reference}</b>
      {issues.length ? issues.map(issue => <span className="rr-problem" key={issue}>{labels[issue]}</span>) :
        <span className="rr-ok">Matched</span>}
      {payment && <button aria-label={"Open payment "+reference} onClick={() => onOpen(reference)}>
        Open payment <ArrowRight size={14}/>
      </button>}
    </div>
    <div>
      <small>Register{expected.length > 1 && " · " + expected.length + " rows"}</small>
      {expected.length ? expected.map((entry,i) => <Entry row={entry} compare={payment ? [payment] : []} key={i}/>) :
        <span className="rr-empty">No entry</span>}
    </div>
    <div>
      <small>Active hold{payment && " · " + (payment.status === "approved" ? "Approved" : "Pending")}</small>
      {payment ? <Entry row={payment} compare={expected}/> : <span className="rr-empty">None</span>}
    </div>
  </li>;
}

function Findings({report,onOpen}: {report:RegisterReport} & Navigation) {
  const [filter,setFilter] = useState("all");
  const [query,setQuery] = useState("");
  const search = query.trim().toUpperCase();
  const visible = report.rows.filter(row => row.reference.includes(search) &&
    (filter === "all" || (filter === "exceptions" ? row.issues.length > 0 : !row.issues.length)));
  const delta = BigInt(report.expected) - BigInt(report.held);
  const snapshot = new Date(report.asOf).toISOString();
  return <section className="rr-findings" aria-label="Register findings">
    <dl className="rr-totals">
      <div><dt>Register total</dt><dd>{sui(report.expected)}</dd></div>
      <div><dt>Active holds</dt><dd>{sui(report.held)}</dd></div>
      <div><dt>Register minus holds</dt>
        <dd className={delta ? "rr-diff" : undefined}>{delta > 0n && "+"}{sui(String(delta))}</dd>
      </div>
    </dl>
    <small>Register totals include duplicate rows. Each reference counts once in the findings.</small>
    <div className="rr-filters">
      <h3>Findings <small aria-live="polite">{visible.length} of {report.rows.length}</small></h3>
      <input type="search" aria-label="Search register references" placeholder="Search references"
        autoComplete="off" value={query} onChange={e => setQuery(e.target.value)}/>
      <select aria-label="Filter findings" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All findings</option>
        <option value="exceptions">Exceptions only</option>
        <option value="matches">Matches only</option>
      </select>
    </div>
    {visible.length ? <ol className="rr-list" tabIndex={0} aria-label="Reference comparisons">
      {visible.map(row => <Comparison row={row} onOpen={onOpen} key={row.reference}/>)}
    </ol> : <p>No references match the current filters.</p>}
    <div className="rr-report">
      <div>
        <b>Queue snapshot · <time dateTime={snapshot}>{snapshot.slice(0,19).replace("T"," ")} UTC</time></b>
        <small>Keep this JSON private. It includes every finding, full addresses, payment details and amounts in MIST.</small>
      </div>
      <button onClick={() => downloadJson("citadel-register-report.json", report)}><Download size={15}/> Download report</button>
    </div>
  </section>;
}

export function RegisterReview({data,onOpen,onRows,report}: Props) {
  const [source,setSource] = useState<{name:string; count:number; generation:number}>();
  const [error,setError] = useState("");
  const [reading,setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const rules = useId();

  // A second selection or Clear must win even if the first read finishes later.
  function reset() {
    generation.current++;
    onRows(null);
    setSource(undefined);
    setError("");
    setReading(false);
  }
  async function load(file: File) {
    reset();
    const request = generation.current;
    setReading(true);
    try {
      const rows = await readCsv(file);
      if (request === generation.current) {
        setSource({name:file.name,count:rows.length,generation:request});
        onRows(rows);
      }
    } catch (e) {
      if (request === generation.current) setError(e instanceof Error ? e.message : "Check the register file.");
    } finally {
      if (request === generation.current) setReading(false);
    }
  }
  return <details className="cr-register cr-card">
    <summary>
      <FileSpreadsheet size={17} aria-hidden="true"/>
      <span>Reconcile register</span>
      <span className="rr-summary" role="status">
        {report ? <span className={report.exceptions ? "rr-problem" : "rr-ok"}>
          {report.matched} matched · {report.exceptions} exception{report.exceptions === 1 ? "" : "s"}
        </span> : reading ? "Reading CSV…" : error ? "Check your CSV" : "Compare a CSV with active holds"}
      </span>
      <ChevronDown size={16} aria-hidden="true"/>
    </summary>
    <div className="rr-body">
      <div className="rr-guide">
        <div>
          <h3>Compare pending and approved holds by reference</h3>
          <p id={rules}>UTF-8 CSV under 1 MiB · Up to 500 rows · SUI amounts without thousands separators</p>
          <code>{header}</code>
          <small><LockKeyhole size={13}/> The file stays in this tab. No upload or changes to the queue.</small>
        </div>
        <div className="rr-source">
          <div className="cr-actions">
            <label className="rr-picker">
              <FolderOpen size={16}/> {source ? "Replace CSV" : "Choose CSV"}
              <input ref={input} type="file" accept=".csv,text/csv" aria-label="Payment register CSV"
                aria-describedby={rules} onChange={e => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) void load(file);
                }}/>
            </label>
            {(source || reading || error) && <button onClick={() => {reset(); input.current?.focus();}}>
              <X size={15}/> Clear register
            </button>}
            {data.mode === "practice" && <>
              {!source && !reading && <button onClick={()=>void load(new File([sample], "citadel-fictional-register.csv"))}>Try sample</button>}
              <button onClick={downloadSample}><Download size={15}/> Download sample CSV</button>
            </>}
          </div>
          {data.mode === "practice" &&
            <small>Fictional sample · OPS-1048 is intentionally 1 SUI above the original practice hold.</small>}
          {source && <small className="rr-file"><bdi>{source.name}</bdi> · {source.count} row{source.count === 1 ? "" : "s"}</small>}
        </div>
      </div>
      {error && <p className="cr-alert" role="alert">{error}</p>}
      {report && <Findings key={source?.generation} report={report} onOpen={onOpen}/>}
    </div>
  </details>;
}
