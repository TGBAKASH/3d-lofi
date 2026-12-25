import { useState } from "react";
import { formatAmount, toBaseUnits } from "../../../../packages/policy/src/index.ts";
import { executeSuiTransfer, explorerTxUrl, simulateSuiTransfer, type SimDetail } from "../lib/chain";
import { SAFE_ADDRESS, useCitadel } from "../lib/store";
import { CopyText, DecisionPill } from "./ui";

export function ExecutionPanel() {
  const wallet = useCitadel((s) => s.walletAddress);
  const evidence = useCitadel((s) => s.evidence);
  const activeProposalId = useCitadel((s) => s.activeProposalId);
  const proposals = useCitadel((s) => s.proposals);
  const decisions = useCitadel((s) => s.decisions);
  const evaluate = useCitadel((s) => s.evaluate);
  const recordExecution = useCitadel((s) => s.recordExecution);

  const activeProposal = proposals.find((p) => p.id === activeProposalId) ?? null;
  const activeDecision = activeProposal ? decisions[activeProposal.id] ?? null : null;

  const [recipient, setRecipient] = useState(SAFE_ADDRESS);
  const [amount, setAmount] = useState("0.05");
  const [stage, setStage] = useState<"idle" | "simulating" | "simulated" | "signing" | "done">("idle");
  const [simDetail, setSimDetail] = useState<SimDetail | null>(null);
  const [digest, setDigest] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const recent = evidence.filter((e) => e.kind === "execution").slice(0, 6);

  async function simulate() {
    if (!wallet) return;
    const base = toBaseUnits(amount, "SUI");
    if (!base) {
      setErr("Enter a valid SUI amount.");
      return;
    }
    setErr(null);
    setStage("simulating");
    const sim = await simulateSuiTransfer({ sender: wallet, recipient, amount: base });
    setSimDetail(sim);
    setStage(sim.status === "success" ? "simulated" : "idle");
  }

  async function execute() {
    if (!wallet) return;
    const base = toBaseUnits(amount, "SUI");
    if (!base) return;
    // Always run the deterministic policy firewall BEFORE asking the wallet to sign!
    const draft = {
      id: `exec-${Date.now().toString(36)}`,
      vaultId: useCitadel.getState().policy.vaultId,
      agentId: "GLACIER" as const,
      createdAt: Date.now(),
      intent: { action: "transfer" as const, commands: [{ kind: "transfer" as const, asset: "SUI", to: recipient, amount: base }] },
      declared: { action: "transfer", asset: "SUI", amount: base, recipient },
      nonce: `exec-nonce-${Date.now().toString(36)}`,
      simulation: simDetail ?? { status: "unsupported" as const, messages: ["No pre-flight simulation attached."] },
    };
    const d = evaluate(draft);
    if (d.decision === "BLOCKED") {
      setErr(`Blocked by deterministic firewall: ${d.failedRuleIds.join(", ")}. Signature prompt suppressed.`);
      return;
    }
    setErr(null);
    setStage("signing");
    try {
      const r = await executeSuiTransfer({ sender: wallet, recipient, amount: base });
      if (r.status === "success") {
        setDigest(r.digest);
        setStage("done");
        recordExecution(draft, d, r.digest, explorerTxUrl(r.digest), `Transfer ${formatAmount(base, "SUI")} SUI · Execution Chamber`);
      } else {
        setErr(r.error ?? "Transaction failed");
        setStage("idle");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Wallet rejected or execution failed");
      setStage("idle");
    }
  }

  return (
    <>
      {activeProposal && activeDecision && (
        <div className="panel fade-in">
          <div className="panel-head">
            <span className="panel-title">Latest Tribunal proposal</span>
            <DecisionPill decision={activeDecision.decision} />
          </div>
          <div className="panel-body">
            <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
              {activeProposal.intent.summary ?? activeProposal.id}
            </div>
            <div className="mono" style={{ fontSize: 11, marginBottom: 6 }}>
              fingerprint {activeDecision.fingerprint}
            </div>
            {activeDecision.decision === "BLOCKED" ? (
              <div className="alert-banner" style={{ marginBottom: 0 }}>
                Blocked by {activeDecision.failedRuleIds.join(", ")}. Do not sign.
              </div>
            ) : (
              <button
                className="btn btn-sm btn-teal"
                onClick={() => {
                  const leg = activeProposal.intent.commands.find((c) => c.kind === "transfer");
                  if (leg && leg.kind === "transfer") {
                    setRecipient(leg.to);
                    setAmount(formatAmount(leg.amount, leg.asset));
                  }
                }}
              >
                Load into signer
              </button>
            )}
          </div>
        </div>
      )}

      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">Execution Chamber</span></div>
        <div className="panel-body">
          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
            Every broadcast is pre-checked by the deterministic firewall before opening your wallet signer. The Citadel never holds keys.
          </div>
          <div className="field"><label>Recipient</label><input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></div>
          <div className="field"><label>Amount (SUI)</label><input value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-block" disabled={!wallet || stage === "signing"} onClick={() => void simulate()}>
              {stage === "simulating" ? <span className="ring" /> : null} Simulate
            </button>
            <button className="btn btn-primary btn-block" disabled={!wallet || stage === "signing"} onClick={() => void execute()}>
              {stage === "signing" ? <span className="ring" /> : null} Verify &amp; sign
            </button>
          </div>
          {simDetail && (
            <div className={simDetail.status === "success" ? "info-banner" : "alert-banner"} style={{ marginTop: 10 }}>
              Dry run <strong>{simDetail.status}</strong>: {simDetail.messages.join(" ")}
              {simDetail.gasSummary && (
                <div className="mono" style={{ fontSize: 11, marginTop: 4 }}>
                  compute {simDetail.gasSummary.computation} · storage {simDetail.gasSummary.storage} · rebate {simDetail.gasSummary.rebate} MIST
                </div>
              )}
              {simDetail.balanceChanges && simDetail.balanceChanges.length > 0 && (
                <div className="mono" style={{ fontSize: 11, marginTop: 4 }}>
                  deltas: {simDetail.balanceChanges.map((b) => `${b.amount} ${b.coinType.split("::").pop()}`).join(" | ")}
                </div>
              )}
            </div>
          )}
          {err && <div className="alert-banner" style={{ marginTop: 10 }}>{err}</div>}
          {stage === "done" && digest && (
            <div className="fade-in" style={{ marginTop: 12, padding: 12, borderRadius: 6, background: "rgba(95,227,161,0.08)", border: "1px solid rgba(95,227,161,0.35)" }}>
              <div className="kicker" style={{ marginBottom: 4 }}>Broadcast succeeded</div>
              <div style={{ marginBottom: 6 }}><CopyText text={digest} display={digest.slice(0, 22) + "…"} /></div>
              <a href={explorerTxUrl(digest)} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Open on Suiscan ↗</a>
            </div>
          )}
          {!wallet && <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>Connect a Sui wallet at The Gate to simulate and sign.</div>}
        </div>
      </div>

      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">Recent executions</span></div>
        <div className="panel-body">
          {recent.length === 0 && <div className="empty">No executions recorded yet.</div>}
          {recent.map((e) => (
            <div key={e.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ fontSize: 13 }}>{e.title}</span>
                <span className="dim" style={{ fontSize: 11 }}>{new Date(e.createdAt).toLocaleTimeString()}</span>
              </div>
              {e.txDigest && <div style={{ marginTop: 2 }}><CopyText text={e.txDigest} display={`${e.txDigest.slice(0, 10)}…${e.txDigest.slice(-8)}`} /></div>}
              {e.explorerUrl && <a href={e.explorerUrl} target="_blank" rel="noreferrer" style={{ fontSize: 11 }}>Suiscan ↗</a>}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
