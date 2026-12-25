import { useState } from "react";
import {
  ATTACK_SCENARIOS,
  evaluatePolicy,
  scenarioContext,
  type PolicyDecision,
} from "../../../../packages/policy/src/index.ts";
import { useCitadel } from "../lib/store";
import { DecisionPill, RuleList } from "./ui";

export function RedTeamPanel() {
  const policy = useCitadel((s) => s.policy);
  const recordAttack = useCitadel((s) => s.recordAttack);
  const attackResults = useCitadel((s) => s.attackResults);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; decision: PolicyDecision; detected: boolean } | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  function run(scenarioId: string) {
    const scenario = ATTACK_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) return;
    setRunningId(scenarioId);
    setSelectedId(scenarioId);
    const ctx = scenarioContext(policy);
    const built = scenario.build(ctx);
    const decision = evaluatePolicy({
      proposal: built.proposal,
      policy,
      spendHistory: built.spendHistory ?? [],
      replayLog: built.replayLog ?? [],
      now: ctx.now,
    });
    const detected = decision.decision === "BLOCKED" && decision.failedRuleIds.includes(scenario.expectedRule as never);
    setResult({ id: scenarioId, decision, detected });
    recordAttack(
      {
        scenarioId,
        name: scenario.name,
        detected,
        failedRuleIds: decision.failedRuleIds,
        decision: decision.decision,
        at: Date.now(),
      },
      built.proposal,
      decision,
    );
    window.setTimeout(() => setRunningId(null), 350);
  }

  function runAll() {
    for (const s of ATTACK_SCENARIOS) run(s.id);
  }

  const scenario = selectedId ? ATTACK_SCENARIOS.find((s) => s.id === selectedId) : null;
  const showResult = result && result.id === selectedId ? result : null;
  const lastFor = (id: string) => attackResults.find((a) => a.scenarioId === id);

  return (
    <>
      <div className="panel fade-in">
        <div className="panel-head">
          <span className="panel-title">Red-Team Arena · {ATTACK_SCENARIOS.length} reproducible attacks</span>
          <button className="btn btn-sm btn-danger" onClick={runAll}>Run all</button>
        </div>
        <div className="panel-body">
          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
            Each scenario builds a real proposal and runs it through the same deterministic firewall used in the Tribunal. Nothing is pre-scripted.
          </div>
          {ATTACK_SCENARIOS.map((s, i) => {
            const last = lastFor(s.id);
            const active = selectedId === s.id;
            return (
              <button
                key={s.id}
                className="evidence-item hover-chip"
                style={{ width: "100%", textAlign: "left", borderColor: active ? "var(--ice)" : undefined, background: active ? "rgba(156,201,230,0.1)" : undefined, display: "flex", gap: 10, alignItems: "center" }}
                onClick={() => { setSelectedId(s.id); setResult(null); }}
              >
                <span className="dim mono" style={{ width: 20 }}>{String(i + 1).padStart(2, "0")}</span>
                <span style={{ flex: 1 }}>
                  <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{s.name}</span>
                  <span className="muted" style={{ fontSize: 11 }}>Expected: {s.expectedRule}</span>
                </span>
                {last && <span className={`pill ${last.detected ? "pill-blocked" : "pill-approval"}`}>{last.detected ? "CAUGHT" : "ESCAPED"}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {scenario && (
        <div className="panel fade-in">
          <div className="panel-head"><span className="panel-title">{scenario.name}</span></div>
          <div className="panel-body">
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>{scenario.summary}</p>
            <div className="kicker" style={{ marginBottom: 2 }}>Original transaction</div>
            <div style={{ fontSize: 13, marginBottom: 8 }}>{scenario.original}</div>
            <div className="kicker" style={{ marginBottom: 2 }}>Manipulated transaction</div>
            <div style={{ fontSize: 13, marginBottom: 10 }}>{scenario.manipulated}</div>
            <button className="btn btn-danger btn-block" disabled={runningId === scenario.id} onClick={() => run(scenario.id)}>
              {runningId === scenario.id ? <span className="ring" /> : null} Run this attack
            </button>
          </div>
        </div>
      )}

      {showResult && (
        <div className="panel fade-in" style={{ borderColor: showResult.detected ? "rgba(255,77,94,0.5)" : "rgba(255,180,84,0.5)" }}>
          <div className="panel-head">
            <span className="panel-title">Firewall response</span>
            <DecisionPill decision={showResult.decision.decision} />
          </div>
          <div className="panel-body">
            <div style={{ marginBottom: 8, fontWeight: 600, color: showResult.detected ? "#ff8792" : "var(--amber)" }}>
              {showResult.detected ? "ATTACK CAUGHT by deterministic rule" : "ATTACK NOT DETECTED AS EXPECTED"}
            </div>
            <div className="kicker" style={{ marginBottom: 6 }}>Detected by: {showResult.decision.failedRuleIds.join(", ") || "none"}</div>
            <RuleList decision={showResult.decision} compact />
          </div>
        </div>
      )}

      {attackResults.length > 0 && (
        <div className="panel fade-in">
          <div className="panel-head"><span className="panel-title">Arena history</span></div>
          <div className="panel-body">
            <table className="table">
              <thead><tr><th>Scenario</th><th>Decision</th><th>Caught</th></tr></thead>
              <tbody>
                {attackResults.map((a) => (
                  <tr key={a.scenarioId}>
                    <td>{a.name}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{a.failedRuleIds[0] ?? a.decision}</td>
                    <td>{a.detected ? "✓" : "✕"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
