import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, BookOpen, ChevronRight, CloudUpload, Columns2, Download, RefreshCw, Search, Server } from "lucide-react";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { receiptPreview } from "../../../../packages/policy/src/index.ts";
import { safeReceiptUrl, SharingStopped, syncEvidenceToApi, uploadEvidenceToWalrus } from "../lib/api";
import { explorerTxUrl, fetchCitadelEvents } from "../lib/chain";
import { downloadJson } from "../lib/planFile";
import { transferDraft } from "../lib/review";
import { evidenceSaved, ledgerCurrent, useCitadel, type EvidenceRecord } from "../lib/store";
import { CopyText, DecisionPill, Pending, RuleReport } from "./ui";
import { IntentComparison } from "./IntentComparison";
import { ReviewComparison } from "./ReviewComparison";
import { comparisonOptions } from "../lib/reviewComparison";
import { recordKind as kinds } from "../lib/archiveView";
import { useStation, useArchiveResults, clearSearch } from "../lib/station";
import { useActivityAhead } from "../lib/rehearsal";
import { TestnetReceipt } from "./TestnetReceipt";

const filters = {
  all: "All", tribunal: "Reviews", proposal: "Simulations", execution: "Transfers", handoff: "Wallet requests", attack: "Examples", blocked: "Blocked",
} as const;
type Filter = keyof typeof filters;

function ChainEvents() {
  const events = useQuery({
    queryKey: ["citadel-events"], queryFn: ({ signal }) => fetchCitadelEvents(signal),
    staleTime: 30_000, retry: false,
  });
  return <div className="stack">
    <div className="split-title"><strong>Latest package events</strong>
      <button className="btn btn-sm" disabled={events.isFetching} onClick={() => void events.refetch()}><RefreshCw/> Refresh</button>
    </div>
    <p className="muted">Up to 25 events across the Citadel package on Sui Testnet. Direct wallet transfers are separate.</p>
    {events.isFetching && <Pending>Reading Testnet events</Pending>}
    {events.isError && <p className="alert-banner" role="alert">The Testnet event feed is unavailable. Retry to get a current list.</p>}
    {!events.isError && events.data && <>
      <span className="micro">Last read · {new Date(events.dataUpdatedAt).toLocaleString()}</span>
      {!events.data.length && <p className="notice">The indexer returned no package events.</p>}
      {events.data.map((event, i) => <details className="event-item" key={event.digest + i}>
        <summary>{event.eventName}<small>{new Date(event.timestamp).toLocaleString()}</small></summary>
        <pre>{JSON.stringify(event.data, null, 2)}</pre>
        <a href={explorerTxUrl(event.digest)} target="_blank" rel="noreferrer">Inspect on Suiscan <ArrowUpRight size={14}/></a>
      </details>)}
    </>}
  </div>;
}

function ExportActions({ record }: { record: EvidenceRecord }) {
  const { apiStatus, attachWalrus } = useCitadel();
  const saved = useCitadel(s => evidenceSaved(s,record.id));
  const [accepted, setAccepted] = useState<EvidenceRecord | null>(null);
  const consent = accepted === record;
  const panel = useRef<HTMLDetailsElement>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<"server" | "publish" | null>(null);
  const [message, setMessage] = useState("");
  const receiptUrl = record.walrusBlobId && safeReceiptUrl(record.walrusUrl, record.walrusBlobId);
  const canShare = () => {
    const state = useCitadel.getState();
    return !!actions.current?.isConnected && !state.home && state.district === "archive" &&
      evidenceSaved(state,record.id) && state.evidence.includes(record) &&
      state.selectedEvidence === record.id && !state.archiveEvents && ledgerCurrent();
  };
  async function copyOnServer() {
    if (busy || !apiStatus.online || !canShare()) return;
    setBusy("server"); setMessage("");
    try {
      await syncEvidenceToApi(record,canShare);
      setMessage("The local API confirmed a copy of this review.");
    } catch (e) {
      setMessage(e instanceof SharingStopped ? e.message : "The API could not confirm this copy. Export JSON to save the record locally.");
    } finally { setBusy(null); }
  }
  async function publish() {
    if (busy || !apiStatus.walrus || !consent || record.walrusBlobId || !canShare()) return;
    setBusy("publish"); setMessage("");
    try {
      const result = await uploadEvidenceToWalrus(record,apiStatus.walrus,
        () => !!(panel.current?.open && checkbox.current?.checked && canShare()));
      const attached = attachWalrus(record, result.blobId, result.aggregatorUrl);
      setMessage(attached ? result.warning ?? "Receipt publication confirmed by the Walrus Testnet publisher." :
        "Published, but this browser could not save the receipt link. Keep a private copy of " + result.aggregatorUrl);
    } catch (e) {
      setMessage(e instanceof SharingStopped ? e.message : "Publication was not confirmed. Check for an existing receipt before retrying.");
    } finally { setBusy(null); setAccepted(null); }
  }
  if (record.kind === "handoff") return <div className="stack">
    <button className="btn" onClick={() => downloadJson(`citadel-request-${record.id}.json`, record)}>
      <Download/> Export private request
    </button>
    <small>Includes the reviewed address and expected digest. Wallet requests stay in this browser unless you export them.</small>
  </div>;
  return <div className="stack" ref={actions}>
    <div className="actions">
      <button className="btn" onClick={() => downloadJson(`citadel-evidence-${record.id}.json`, record)}><Download/> Export JSON</button>
      {saved && <button className="btn" disabled={!!busy || !apiStatus.online} onClick={() => void copyOnServer()}>
        <Server/> {busy === "server" ? "Saving…" : "Save to local API"}
      </button>}
    </div>
    <small>{saved ? "Both copies include the full review and addresses. Keep them private." :
      "The file includes addresses. Keep it private. Saving and sharing are paused until browser history is restored."}</small>
    {!saved ? null : receiptUrl ? <a href={receiptUrl.href} target="_blank" rel="noreferrer">Retrieve public Walrus receipt · {receiptUrl.host} <ArrowUpRight size={14}/></a> :
      record.walrusBlobId ? <p className="notice">A publication is recorded but its link could not be verified. Keep the exported record.</p> :
      !apiStatus.walrus ? <p className="muted">Receipt publishing is unavailable. Check the optional local API.</p> :
      <details className="inset-details" ref={panel} onToggle={e => { if (!e.currentTarget.open) setAccepted(null); }}>
        <summary><CloudUpload size={16}/> Publish a Walrus Testnet receipt</summary>
        <p>The local API reads the full record and publishes only this summary for one epoch. Anyone can read or copy it. Publication cannot be undone here.</p>
        <small>Publisher · {apiStatus.walrus.publisher}<br/>Retrieval · {apiStatus.walrus.aggregator}</small>
        <pre aria-label="Public receipt summary">{JSON.stringify(receiptPreview({ ...record, kind: record.kind }), null, 2)}</pre>
        <label className="consent"><input ref={checkbox} type="checkbox" checked={consent} disabled={!!busy} onChange={e => setAccepted(e.target.checked ? record : null)}/>
          I want to make the displayed summary public on Walrus Testnet.</label>
        <button className="btn btn-primary" disabled={!!busy || !consent} onClick={() => void publish()}>
          {busy === "publish" ? <Pending>Publishing</Pending> : "Publish public receipt"}
        </button>
      </details>}
    {message && <p className="notice" role="status">{message}</p>}
  </div>;
}

function RecordDetail({ record }: { record: EvidenceRecord }) {
  const { selectEvidence, inspect, setDistrict, storageError, attackResults, selectExample, apiStatus, evidence } = useCitadel();
  const heading = useRef<HTMLHeadingElement>(null);
  const compareButton = useRef<HTMLButtonElement>(null);
  const [comparing, setComparing] = useState(false);
  const options = comparisonOptions(record, evidence);
  const { proposal, decision } = record;
  const ahead = useActivityAhead();
  const canRecheck = record.kind !== "attack" && record.kind !== "handoff" && transferDraft(proposal) && proposal.intent.commands.length === 1;
  const example = record.kind === "attack" && attackResults.find(e => e.evidenceId === record.id);
  useEffect(() => { heading.current?.focus(); }, [record.id]);
  if (comparing) return <ReviewComparison record={record} options={options} onClose={() => {
    setComparing(false);
    requestAnimationFrame(() => (compareButton.current ?? heading.current)?.focus());
  }}/>;
  return <div className="stack">
    <div className="split-title">
      <button className="text-action" onClick={() => selectEvidence(null)}><ArrowLeft size={14}/> All records</button>
      {!!options.length && <button type="button" className="btn btn-sm" ref={compareButton} onClick={() => setComparing(true)}>
        <Columns2 aria-hidden="true"/> Compare records
      </button>}
    </div>
    <div className="split-title">
      <h3 ref={heading} tabIndex={-1}>{record.title}</h3>
      <DecisionPill decision={decision.decision}/>
    </div>
    <span className="micro">{kinds[record.kind]} · {new Date(record.createdAt).toLocaleString()} · {proposal.agentId}</span>
    <p>{record.summary}</p>
    {record.kind === "attack" && <p className="notice">Local policy example. Payments, activity and simulation values here are illustrative.</p>}
    {record.kind === "tribunal" && !proposal.simulation && <p className="notice">Local policy result at the time of review. No network simulation.</p>}
    {record.kind === "proposal" && <p className="notice">A saved simulation cannot authorize a payment. A fresh check is required before wallet review.</p>}
    {record.kind === "execution" && !record.nodeRead && <p className="notice">Historical wallet response stored in this browser. Check the digest on Sui Testnet for independent confirmation.</p>}
    <IntentComparison proposal={proposal} full/>
    {record.txDigest && <div className="stack">
      <span className="micro">Testnet digest</span><CopyText text={record.txDigest}/>
      {record.txDigest.length <= 44 && isValidTransactionDigest(record.txDigest) ?
        <a href={explorerTxUrl(record.txDigest)} target="_blank" rel="noreferrer">Inspect on Suiscan ↗</a> :
        <small>This saved digest could not be verified.</small>}
    </div>}
    {record.kind === "handoff" && record.expectedDigest && <div className="stack">
      <span className="micro">Expected digest from simulation</span><CopyText text={record.expectedDigest}/>
      {!record.nodeRead && <small>This identifies the request. It cannot establish that it was submitted or rule out another payment.</small>}
    </div>}
    {(record.kind === "execution" || record.kind === "handoff") &&
      <TestnetReceipt key={record.id} record={record}/>}
    <div className="split-title"><span>Intent fingerprint</span><CopyText text={decision.fingerprint}/></div>
    <RuleReport decision={decision}/>
    <details><summary>Recorded proposal</summary><pre>{JSON.stringify(proposal, null, 2)}</pre></details>
    {example && <button className="btn" onClick={() => {
      selectExample(example.scenarioId);
      setDistrict("redteam");
    }}>Return to policy example</button>}
    {canRecheck && <button className="btn" disabled={!!storageError || ahead} onClick={() => {
      inspect(proposal, ["Rechecked with the current rules and activity. Any previous simulation was discarded."], "archive");
      setDistrict("tribunal");
    }}>Recheck against today’s policy</button>}
    <ExportActions key={JSON.stringify(apiStatus.walrus)} record={record}/>
  </div>;
}

export function ArchivePanel() {
  const { evidence, selectedEvidence, selectEvidence, archiveEvents:chain, showEvents:setChain, storageError } = useCitadel();
  const { records:filtered, query, filter, filtered:searchActive } = useArchiveResults();
  const [limit, setLimit] = useState(12);
  const current = filtered.find(r => r.id === selectedEvidence);

  return <section className="panel">
    <div className="panel-head"><h2 id="archive-heading" tabIndex={-1}>Evidence archive</h2><a href="#verify/audit"><BookOpen size={16}/> Transfer journal</a></div>
    <div className="panel-body stack">
      <div className="switches" role="group" aria-label="Evidence source">
        <button aria-pressed={!chain} onClick={() => setChain(false)}>{storageError ? "This tab" : "This browser"} ({evidence.length})</button>
        <button aria-pressed={chain} onClick={() => setChain(true)}>On-chain events</button>
      </div>
      {!chain && storageError && <p className="notice">Saved history is unavailable. Any entries shown come from this tab and may be incomplete.</p>}
      {chain ? <ChainEvents/> : current ? <RecordDetail record={current} key={current.id}/> :
        <>
          {selectedEvidence && !current && <p className="notice" role="status">This record is no longer available in this browser.</p>}
          <label className="search-field"><Search size={16}/><input type="search" aria-label="Search evidence"
            placeholder="Find a rule, agent, address or digest" value={query}
            onChange={e => { useStation.setState({query:e.target.value}); setLimit(12); }}/></label>
          <div className="chip-row">
            {(Object.keys(filters) as Filter[]).map(f => <button key={f} className="filter-chip" aria-pressed={f === filter}
              onClick={() => { useStation.setState({filter:f}); setLimit(12); }}>{filters[f]}</button>)}
            {searchActive && <button className="text-action" onClick={() => { clearSearch(); setLimit(12); }}>Clear search</button>}
          </div>
          <small role="status">{filtered.length} {filtered.length === 1 ? "result" : "results"} · {storageError ? "Temporary view" : "This browser keeps 120 recent records plus older unresolved wallet requests."}</small>
          {!filtered.length && (searchActive || !storageError) && <p className="notice">{searchActive ? "No records match those filters." : "Check a request in the Tribunal to start a history."}</p>}
          <div className="record-list">
            {filtered.slice(0, limit).map(r => <button className="record-row" key={r.id} onClick={() => selectEvidence(r.id)}>
              <span>
                <small>{kinds[r.kind]} · {new Date(r.createdAt).toLocaleString()} · {r.proposal.agentId}</small>
                <strong>{r.title}</strong>
                <span className="record-caption">{r.summary}</span>
              </span>
              <DecisionPill decision={r.decision.decision}/><ChevronRight size={16}/>
            </button>)}
          </div>
          {filtered.length > limit && <button className="btn" onClick={() => setLimit(limit + 12)}>Load more records</button>}
        </>}
    </div>
  </section>;
}
