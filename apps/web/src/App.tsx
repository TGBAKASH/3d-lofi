import { lazy, Suspense, useEffect, useState } from "react";
import { useWalletConnection } from "@mysten/dapp-kit-react";
import { fetchApiHealth } from "./lib/api";
import { ATTACK_SCENARIOS, useCitadel, type District } from "./lib/store";
import { WalletButton } from "./components/WalletButton";
import { GatePanel } from "./components/GatePanel";
import { TreasuryPanel } from "./components/TreasuryPanel";
import { TribunalPanel } from "./components/TribunalPanel";
import { RedTeamPanel } from "./components/RedTeamPanel";
import { ArchivePanel } from "./components/ArchivePanel";
import { ExecutionPanel } from "./components/ExecutionPanel";
import { Summit } from "./Summit";
const CitadelCanvas = lazy(async () => ({default: (await import("./world/CitadelCanvas")).CitadelCanvas}));
import { DecisionPill } from "./components/ui";

const NAV: { id: District; label: string; sub: string }[] = [
  { id: "gate", label: "The Gate", sub: "Connect" },
  { id: "treasury", label: "Treasury", sub: "Vault" },
  { id: "tribunal", label: "Tribunal", sub: "Council" },
  { id: "redteam", label: "Red-Team", sub: "Arena" },
  { id: "archive", label: "Archive", sub: "Evidence" },
  { id: "execution", label: "Execution", sub: "Sign" },
];

const TITLES: Record<District, { title: string; sub: string }> = {
  gate: { title: "THE GATE", sub: "Enter the Citadel and connect your Sui Testnet wallet." },
  treasury: { title: "THE TREASURY", sub: "Live balances, local policy & on-chain Move vault." },
  tribunal: { title: "THE TRIBUNAL", sub: "Five sculpted Yeti guardians investigate every proposal." },
  redteam: { title: "RED-TEAM CHAMBER", sub: "Run reproducible attacks and watch the shield respond." },
  archive: { title: "THE ARCHIVE", sub: "Searchable evidence, Walrus storage & on-chain events." },
  execution: { title: "EXECUTION CHAMBER", sub: "Simulate, verify, sign and broadcast to Sui Testnet." },
};

function DistrictPanel({ district }: { district: District }) {
  if (district === "gate") return <GatePanel onEnter={() => useCitadel.getState().setDistrict("treasury")} />;
  if (district === "treasury") return <TreasuryPanel />;
  if (district === "tribunal") return <TribunalPanel />;
  if (district === "redteam") return <RedTeamPanel />;
  if (district === "archive") return <ArchivePanel />;
  return <ExecutionPanel />;
}

function CitadelMode() {
  const district = useCitadel((s) => s.district);
  const setDistrict = useCitadel((s) => s.setDistrict);
  const t = TITLES[district];
  return (
    <div className="citadel-wrap">
      <div className="citadel-canvas">
        <Suspense fallback="Loading the citadel..."><CitadelCanvas district={district} onSelect={setDistrict} /></Suspense>
      </div>
      <div className="citadel-hud">
        <div className="district-title-card">
          <div className="kicker">Lo-Fi Citadel · Sui Testnet</div>
          <div className="title-serif">{t.title}</div>
          <div className="title-sub">{t.sub}</div>
        </div>
        <div className={`district-panel ${district === "tribunal" || district === "treasury" ? "wide" : ""}`}>
          <DistrictPanel district={district} />
        </div>
        <div className="district-nav">
          {NAV.map((n) => (
            <button key={n.id} className={`district-btn ${district === n.id ? "active" : ""}`} onClick={() => setDistrict(n.id)}>
              <span className="dd">{n.label}</span>
              <span className="dn">{n.sub}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function OperationsMode() {
  const [tab, setTab] = useState<District>("tribunal");
  const policy = useCitadel((s) => s.policy);
  const togglePaused = useCitadel((s) => s.togglePaused);
  const evidence = useCitadel((s) => s.evidence);
  const attackResults = useCitadel((s) => s.attackResults);
  const apiStatus = useCitadel((s) => s.apiStatus);
  const tribunal = useCitadel((s) => s.tribunal);

  const caught = attackResults.filter((a) => a.detected).length;
  const blockedCount = evidence.filter((e) => e.decision.decision === "BLOCKED").length;
  const execCount = evidence.filter((e) => e.kind === "execution").length;

  return (
    <div className="ops">
      <div className="ops-grid">
        <div className="ops-col">
          <div className="panel">
            <div className="panel-head"><span className="panel-title">District</span></div>
            <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 4, padding: 10 }}>
              {NAV.filter((n) => n.id !== "gate").map((n) => (
                <button
                  key={n.id}
                  className="wallet-option"
                  style={{
                    background: tab === n.id ? "rgba(156,201,230,0.12)" : undefined,
                    color: tab === n.id ? "var(--ice)" : undefined,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    fontSize: 12,
                  }}
                  onClick={() => setTab(n.id)}
                >
                  {n.label}
                </button>
              ))}
            </div>
          </div>
          <TreasuryPanel />
        </div>

        <div className="ops-col">
          {tab === "tribunal" && <TribunalPanel />}
          {tab === "redteam" && <RedTeamPanel />}
          {tab === "archive" && <ArchivePanel />}
          {tab === "execution" && <ExecutionPanel />}
          {tab === "treasury" && (
            <div className="panel"><div className="panel-body"><div className="empty">Treasury balances, on-chain vault mutations &amp; policy controls are in the left column.</div></div></div>
          )}
        </div>

        <div className="ops-col">
          <div className="panel">
            <div className="panel-head">
              <span className="panel-title">Security posture</span>
              <span className={`pill ${policy.paused ? "pill-blocked" : "pill-allowed"}`}>{policy.paused ? "HALTED" : "ARMED"}</span>
            </div>
            <div className="panel-body">
              <div className="stat-grid" style={{ marginBottom: 10 }}>
                <div className="stat">
                  <span className="stat-label">Red-team caught</span>
                  <span className="stat-value small">{caught} / {ATTACK_SCENARIOS.length}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Blocked proposals</span>
                  <span className="stat-value small" style={{ color: blockedCount > 0 ? "#ff8792" : undefined }}>{blockedCount}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Executions</span>
                  <span className="stat-value small">{execCount}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">API backend</span>
                  <span className="stat-value small" style={{ color: apiStatus.online ? "var(--teal)" : "var(--muted)" }}>
                    {apiStatus.online ? "ONLINE" : "LOCAL"}
                  </span>
                </div>
              </div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                Advisory layer: <span className="mono">{apiStatus.aiMode}</span>. Final authority always resides in deterministic policy code and your wallet signature.
              </div>
              <button className={`btn btn-block ${policy.paused ? "btn-teal" : "btn-danger"}`} onClick={togglePaused}>
                {policy.paused ? "Resume firewall operations" : "Emergency halt all proposals"}
              </button>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head"><span className="panel-title">Latest Tribunal verdict</span></div>
            <div className="panel-body">
              {tribunal.decision ? (
                <>
                  <div style={{ marginBottom: 8 }}><DecisionPill decision={tribunal.decision.decision} /></div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Risk score: {tribunal.decision.riskScore}/100 · {tribunal.decision.passedRuleIds.length} passed, {tribunal.decision.failedRuleIds.length} escalated.
                  </div>
                </>
              ) : (
                <div className="muted" style={{ fontSize: 12 }}>No Tribunal run in this session yet. Use the presets to test a transfer or substitution attack.</div>
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head"><span className="panel-title">Recent evidence</span></div>
            <div className="panel-body">
              {evidence.slice(0, 4).map((e) => (
                <div key={e.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontSize: 12 }}>{e.title}</span>
                    <DecisionPill decision={e.decision.decision} />
                  </div>
                </div>
              ))}
              {evidence.length === 0 && <div className="muted" style={{ fontSize: 12 }}>Archive is empty.</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const [home, setHome] = useState(true);
  const mode = useCitadel((s) => s.mode);
  const setMode = useCitadel((s) => s.setMode);
  const paused = useCitadel((s) => s.policy.paused);
  const conn = useWalletConnection();
  const setWallet = useCitadel((s) => s.setWallet);
  const setApiStatus = useCitadel((s) => s.setApiStatus);

  useEffect(() => {
    setWallet(conn.isConnected ? conn.account.address : null);
  }, [conn.isConnected, conn.account?.address, setWallet]);

  useEffect(() => {
    void fetchApiHealth().then((h) => {
      if (h?.ok) setApiStatus({ online: true, aiMode: h.ai.mode });
    });
  }, [setApiStatus]);

  if (home) return <Summit enter={(next) => {
    setMode(next);
    setHome(false);
  }} />;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <button className="back-home" onClick={() => setHome(true)}>Home</button>
          <div>
            <div className="brand-name">LOFI <span>CITADEL</span></div>
            <div className="brand-sub">Sui transaction security</div>
          </div>
        </div>
        <div className="topbar-center">
          <div className="mode-switch">
            <button className={mode === "citadel" ? "active" : ""} onClick={() => setMode("citadel")}>Immersive</button>
            <button className={mode === "ops" ? "active" : ""} onClick={() => setMode("ops")}>Operations</button>
          </div>
        </div>
        <div className="topbar-right">
          <div className="net-pill"><span className="net-dot" /> Sui Testnet</div>
          <WalletButton />
        </div>
      </header>
      {paused && (
        <div className="pause-banner">
          Emergency Suspension Active — All agent proposals are blocked by the deterministic firewall
        </div>
      )}
      {mode === "citadel" ? <CitadelMode /> : <OperationsMode />}
    </div>
  );
}
