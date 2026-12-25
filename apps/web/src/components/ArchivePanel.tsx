import { useEffect, useMemo, useState } from "react";
import { uploadEvidenceToWalrus } from "../lib/api";
import { explorerTxUrl, fetchCitadelEvents, type CitadelOnChainEvent } from "../lib/chain";
import { useCitadel } from "../lib/store";
import { CopyText, DECISION_LABEL, DecisionPill, RuleList } from "./ui";

type FilterKind = "all" | "execution" | "tribunal" | "attack" | "blocked";

export function ArchivePanel() {
  const evidence = useCitadel((s) => s.evidence);
  const attachWalrus = useCitadel((s) => s.attachWalrus);

  const [tab, setTab] = useState<"local" | "chain">("local");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [walrusBusy, setWalrusBusy] = useState(false);
  const [walrusMsg, setWalrusMsg] = useState<string | null>(null);

  const [chainEvents, setChainEvents] = useState<CitadelOnChainEvent[]>([]);
  const [chainLoading, setChainLoading] = useState(false);
  const [chainErr, setChainErr] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== "chain") return;
    setChainLoading(true);
    setChainErr(null);
    fetchCitadelEvents(25)
      .then((ev) => setChainEvents(ev))
      .catch((e) => setChainErr(e instanceof Error ? e.message : "Failed to load on-chain events"))
      .finally(() => setChainLoading(false));
  }, [tab]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return evidence.filter((e) => {
      if (filter === "blocked" && e.decision.decision !== "BLOCKED") return false;
      if (filter !== "all" && filter !== "blocked" && e.kind !== filter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.txDigest?.toLowerCase().includes(q) ||
        e.decision.failedRuleIds.some((r) => r.toLowerCase().includes(q)) ||
        e.decision.passedRuleIds.some((r) => r.toLowerCase().includes(q)) ||
        e.proposal.agentId.toLowerCase().includes(q)
      );
    });
  }, [evidence, query, filter]);

  const current = evidence.find((e) => e.id === selected) ?? null;

  function downloadJson() {
    if (!current) return;
    const blob = new Blob([JSON.stringify(current, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `citadel-evidence-${current.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function pinToWalrus() {
    if (!current) return;
    setWalrusBusy(true);
    setWalrusMsg(null);
    const res = await uploadEvidenceToWalrus({ evidenceId: current.id, payload: current });
    if (res.ok && res.blobId && res.aggregatorUrl) {
      attachWalrus(current.id, res.blobId, res.aggregatorUrl);
      setWalrusMsg(`Stored on Walrus Testnet: ${res.blobId}`);
    } else {
      setWalrusMsg(res.error ?? "Walrus upload failed.");
    }
    setWalrusBusy(false);
  }

  return (
    <>
      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">The Archive · Evidence &amp; Events</span></div>
        <div className="panel-body">
          <div className="tab-bar">
            <button className={tab === "local" ? "active" : ""} onClick={() => setTab("local")}>Evidence ({evidence.length})</button>
            <button className={tab === "chain" ? "active" : ""} onClick={() => setTab("chain")}>On-chain events</button>
          </div>

          {tab === "local" && (
            <>
              <div className="chip-row">
                {(["all", "execution", "tribunal", "attack", "blocked"] as FilterKind[]).map((k) => (
                  <button key={k} className={`filter-chip ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>
                    {k}
                  </button>
                ))}
              </div>
              <div className="field" style={{ marginBottom: 10 }}>
                <label>Search by rule, digest, agent or title</label>
                <input placeholder="e.g. DATA_INTEGRITY, SENTINEL, digest…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              {filtered.length === 0 && (
                <div className="empty">
                  {evidence.length === 0
                    ? "No evidence yet. Run a proposal through the Tribunal or trigger a Red-Team attack."
                    : "No records match that filter."}
                </div>
              )}
              {filtered.map((e) => (
                <div key={e.id} className={`evidence-item ${selected === e.id ? "selected" : ""}`} onClick={() => { setSelected(e.id); setWalrusMsg(null); }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{e.title}</span>
                    <DecisionPill decision={e.decision.decision} />
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>{e.summary}</div>
                  <div className="dim" style={{ fontSize: 11, marginTop: 4 }}>
                    {new Date(e.createdAt).toLocaleString()} · {e.kind}
                    {e.walrusBlobId ? " · Walrus pinned" : ""}
                  </div>
                </div>
              ))}
            </>
          )}

          {tab === "chain" && (
            <>
              {chainLoading && <div className="muted">Querying Sui Testnet GraphQL for citadel::citadel events…</div>}
              {chainErr && <div className="alert-banner">{chainErr}</div>}
              {!chainLoading && !chainErr && chainEvents.length === 0 && <div className="empty">No events found on Testnet.</div>}
              {chainEvents.map((ev, i) => (
                <div key={`${ev.digest}-${i}`} className="evidence-item" style={{ cursor: "default" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <span className="pill pill-allowed">{ev.eventName}</span>
                    <span className="dim" style={{ fontSize: 11 }}>{ev.timestamp ? new Date(ev.timestamp).toLocaleString() : ""}</span>
                  </div>
                  <pre className="mono" style={{ fontSize: 10, whiteSpace: "pre-wrap", margin: "4px 0", color: "var(--muted)" }}>
                    {JSON.stringify(ev.data, null, 2)}
                  </pre>
                  {ev.digest && (
                    <a href={explorerTxUrl(ev.digest)} target="_blank" rel="noreferrer" style={{ fontSize: 11 }}>
                      Tx {ev.digest.slice(0, 8)}…{ev.digest.slice(-6)} on Suiscan ↗
                    </a>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {tab === "local" && current && (
        <div className="panel fade-in">
          <div className="panel-head"><span className="panel-title">{current.title}</span><DecisionPill decision={current.decision.decision} /></div>
          <div className="panel-body">
            <div className="kicker" style={{ marginBottom: 2 }}>Decision</div>
            <div style={{ marginBottom: 8 }}>{DECISION_LABEL[current.decision.decision]} · risk {current.decision.riskScore}/100</div>
            <div className="kicker" style={{ marginBottom: 2 }}>Intent fingerprint</div>
            <div style={{ marginBottom: 8 }}><CopyText text={current.decision.fingerprint} /></div>
            {current.txDigest && (
              <>
                <div className="kicker" style={{ marginBottom: 2 }}>Transaction digest</div>
                <div style={{ marginBottom: 8 }}><CopyText text={current.txDigest} display={`${current.txDigest.slice(0, 10)}…${current.txDigest.slice(-8)}`} /></div>
                {current.explorerUrl && <a href={current.explorerUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Open on Suiscan ↗</a>}
              </>
            )}
            {current.walrusBlobId && current.walrusUrl && (
              <div className="info-banner" style={{ marginTop: 8 }}>
                Walrus Blob ID: <span className="mono">{current.walrusBlobId.slice(0, 18)}…</span>{" "}
                <a href={current.walrusUrl} target="_blank" rel="noreferrer">Retrieve ↗</a>
              </div>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button className="btn btn-sm" onClick={downloadJson}>Export JSON</button>
              <button className="btn btn-sm btn-teal" disabled={walrusBusy} onClick={() => void pinToWalrus()}>
                {walrusBusy ? <span className="ring" /> : null} Store on Walrus Testnet
              </button>
            </div>
            {walrusMsg && <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{walrusMsg}</div>}
            <div className="divider" />
            <div className="kicker" style={{ marginBottom: 6 }}>Proposal</div>
            <pre className="mono" style={{ fontSize: 11, whiteSpace: "pre-wrap", background: "rgba(4,8,13,0.7)", padding: 10, borderRadius: 6, overflowX: "auto" }}>
              {JSON.stringify({ action: current.proposal.intent.action, commands: current.proposal.intent.commands, nonce: current.proposal.nonce, declared: current.proposal.declared }, null, 2)}
            </pre>
            <div className="divider" />
            <div className="kicker" style={{ marginBottom: 6 }}>Rule evaluation</div>
            <RuleList decision={current.decision} compact />
          </div>
        </div>
      )}
    </>
  );
}
