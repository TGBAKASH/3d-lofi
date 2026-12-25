import { useEffect, useState } from "react";
import {
  ALL_AGENT_IDS,
  formatAmount,
  shortAddress,
  toBaseUnits,
  type AgentId,
} from "../../../../packages/policy/src/index.ts";
import {
  createVaultOnChain,
  depositToVault,
  explorerObjectUrl,
  explorerTxUrl,
  grantAgentOnChain,
  revokeAgentOnChain,
  setVaultLimits,
  setVaultPaused,
  toggleAgentOnChain,
  useChainBalances,
  useVaultState,
} from "../lib/chain";
import { useCitadel } from "../lib/store";
import { CopyText } from "./ui";

const AGENT_META: Record<AgentId, { role: string; note: string }> = {
  GLACIER: { role: "Transaction Planner", note: "Drafts structured proposals from instructions." },
  SENTINEL: { role: "Adversarial Security Agent", note: "Attacks proposals: substitutions, inflation, package swaps." },
  ROUTER: { role: "Transaction Analyst", note: "Checks structure, gas and asset movement." },
  ARCHIVIST: { role: "Evidence Agent", note: "Seals decisions into the searchable archive." },
  RIPPLE: { role: "Independent Reviewer", note: "Cross-checks findings and gives a separate risk read." },
};

export function TreasuryPanel() {
  const wallet = useCitadel((s) => s.walletAddress);
  const vaultId = useCitadel((s) => s.vaultId);
  const policy = useCitadel((s) => s.policy);
  const updatePolicy = useCitadel((s) => s.updatePolicy);
  const togglePaused = useCitadel((s) => s.togglePaused);

  const { balances, loading, refresh } = useChainBalances(wallet);
  const { state: vault, refresh: refreshVault, error: vaultError } = useVaultState(vaultId);

  const [newRecipient, setNewRecipient] = useState("");
  const [edits, setEdits] = useState({ maxSui: "", dailySui: "", approvalSui: "" });
  const [savedNote, setSavedNote] = useState<string | null>(null);

  // On-chain Move transaction controls
  const [chainBusy, setChainBusy] = useState<string | null>(null);
  const [chainMsg, setChainMsg] = useState<{ text: string; digest?: string; error?: boolean } | null>(null);
  const [depositAmt, setDepositAmt] = useState("0.05");
  const [chainAgentAddr, setChainAgentAddr] = useState("");
  const [chainAgentCap, setChainAgentCap] = useState("0.25");

  useEffect(() => {
    setEdits({
      maxSui: formatAmount(policy.maxPerTx.SUI ?? "0", "SUI"),
      dailySui: formatAmount(policy.dailyMax.SUI ?? "0", "SUI"),
      approvalSui: formatAmount(policy.humanApprovalAbove.SUI ?? "0", "SUI"),
    });
  }, [policy.maxPerTx.SUI, policy.dailyMax.SUI, policy.humanApprovalAbove.SUI]);

  function applyLimits() {
    const max = toBaseUnits(edits.maxSui, "SUI");
    const daily = toBaseUnits(edits.dailySui, "SUI");
    const approval = toBaseUnits(edits.approvalSui, "SUI");
    if (!max || !daily || !approval) {
      setSavedNote("Enter valid SUI amounts (up to 9 decimals).");
      return;
    }
    updatePolicy({
      maxPerTx: { ...policy.maxPerTx, SUI: max },
      dailyMax: { ...policy.dailyMax, SUI: daily },
      humanApprovalAbove: { ...policy.humanApprovalAbove, SUI: approval },
    });
    setSavedNote("Local firewall policy updated. New proposals re-evaluate immediately.");
    setTimeout(() => setSavedNote(null), 3000);
  }

  function addRecipient() {
    const trimmed = newRecipient.trim();
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(trimmed)) return;
    const existing = policy.allowedRecipients.map((r) => r.toLowerCase());
    if (!existing.includes(trimmed.toLowerCase())) {
      updatePolicy({ allowedRecipients: [...policy.allowedRecipients, trimmed] });
    }
    setNewRecipient("");
  }

  function toggleAgent(agentId: AgentId, field: "enabled" | "revoked") {
    const agents = policy.agents.map((g) => {
      if (g.agentId !== agentId) return g;
      if (field === "revoked") {
        const revoked = !g.revoked;
        return { ...g, revoked, enabled: revoked ? false : g.enabled };
      }
      return { ...g, enabled: !g.enabled };
    });
    updatePolicy({ agents });
  }

  async function runChain(label: string, fn: () => Promise<{ digest: string; status: "success" | "failed"; error?: string }>) {
    setChainBusy(label);
    setChainMsg(null);
    try {
      const r = await fn();
      if (r.status === "success") {
        setChainMsg({ text: `${label} succeeded on Sui Testnet.`, digest: r.digest });
        window.setTimeout(() => {
          void refresh();
          void refreshVault();
        }, 1200);
      } else {
        setChainMsg({ text: r.error ?? `${label} failed.`, error: true });
      }
    } catch (e) {
      setChainMsg({ text: e instanceof Error ? e.message : `${label} rejected or failed.`, error: true });
    } finally {
      setChainBusy(null);
    }
  }

  const isOwner = Boolean(wallet && vault?.owner && wallet.toLowerCase() === vault.owner.toLowerCase());

  return (
    <>
      <div className="panel fade-in">
        <div className="panel-head">
          <span className="panel-title">Treasury · Live balances</span>
          <button className="btn btn-ghost btn-sm" onClick={() => { void refresh(); void refreshVault(); }}>Refresh</button>
        </div>
        <div className="panel-body">
          {!wallet && <div className="empty">Connect a Sui wallet at The Gate to see your live balances.</div>}
          {wallet && loading && <div className="muted">Reading Testnet balances…</div>}
          {wallet && !loading && balances.length === 0 && <div className="empty">No positive balances on Sui Testnet.</div>}
          {balances.map((b) => (
            <div key={b.coinType} className="stat" style={{ marginBottom: 8 }}>
              <span className="stat-label">{b.symbol} · {shortAddress(b.coinType.split("::")[0] ?? "", 4)}</span>
              <span className="stat-value">{formatAmount(b.amount, b.symbol)}</span>
            </div>
          ))}
          <div className="divider" />
          <div className="kicker" style={{ marginBottom: 6 }}>On-chain Move Vault ({shortAddress(vaultId, 5)})</div>
          {vaultError && <div className="muted" style={{ fontSize: 12 }}>Vault read error: {vaultError}</div>}
          {vault && (
            <div className="stat-grid">
              <div className="stat"><span className="stat-label">Vault balance</span><span className="stat-value small">{formatAmount(vault.balance, "SUI")} SUI</span></div>
              <div className="stat">
                <span className="stat-label">Paused on-chain</span>
                <span className="stat-value small" style={{ color: vault.paused ? "var(--red)" : "var(--green)" }}>{vault.paused ? "YES" : "NO"}</span>
              </div>
              <div className="stat"><span className="stat-label">Per-tx limit (chain)</span><span className="stat-value small">{formatAmount(vault.perTxLimit, "SUI")} SUI</span></div>
              <div className="stat"><span className="stat-label">Daily limit (chain)</span><span className="stat-value small">{formatAmount(vault.dailyLimit, "SUI")} SUI</span></div>
            </div>
          )}
          <div style={{ marginTop: 8 }}>
            <a href={explorerObjectUrl(vaultId)} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Inspect vault object on Suiscan ↗</a>
          </div>
        </div>
      </div>

      {/* Real On-Chain Sui Move Vault Mutations */}
      <div className="panel fade-in">
        <div className="panel-head">
          <span className="panel-title">On-chain vault controls (Sui Move)</span>
          <span className="pill pill-neutral">{isOwner ? "OWNER" : wallet ? "VIEWER" : "OFFLINE"}</span>
        </div>
        <div className="panel-body">
          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
            These execute real Move calls on <span className="mono">citadel::citadel</span> signed by your connected wallet.
          </div>

          <div className="field-row" style={{ marginBottom: 8 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Deposit SUI</label>
              <input value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} />
            </div>
            <div style={{ display: "flex", alignItems: "flex-end" }}>
              <button
                className="btn btn-teal btn-block"
                disabled={!wallet || chainBusy !== null}
                onClick={() => {
                  const mist = toBaseUnits(depositAmt, "SUI");
                  if (!wallet || !mist || mist === "0") return;
                  void runChain("Deposit", () => depositToVault(wallet, vaultId, mist));
                }}
              >
                {chainBusy === "Deposit" ? <span className="ring" /> : null} Deposit
              </button>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
            <button
              className="btn btn-sm"
              disabled={!wallet || chainBusy !== null}
              onClick={() => wallet && void runChain("Create vault", () => createVaultOnChain(wallet))}
            >
              Create new vault
            </button>
            <button
              className="btn btn-sm btn-danger"
              disabled={!wallet || !vault || chainBusy !== null}
              onClick={() => wallet && vault && void runChain(vault.paused ? "Resume vault" : "Pause vault", () => setVaultPaused(wallet, vaultId, !vault.paused))}
            >
              {vault?.paused ? "Resume on-chain" : "Emergency pause (chain)"}
            </button>
            <button
              className="btn btn-sm"
              disabled={!wallet || chainBusy !== null}
              onClick={() => {
                const ptx = toBaseUnits(edits.maxSui, "SUI");
                const day = toBaseUnits(edits.dailySui, "SUI");
                if (!wallet || !ptx || !day) return;
                void runChain("Sync limits", () => setVaultLimits(wallet, vaultId, ptx, day));
              }}
            >
              Sync limits on-chain
            </button>
          </div>

          <div className="divider" />
          <div className="kicker" style={{ marginBottom: 6 }}>On-chain agent grant</div>
          <div className="field-row">
            <div className="field"><label>Agent address</label><input placeholder="0x…" value={chainAgentAddr} onChange={(e) => setChainAgentAddr(e.target.value)} /></div>
            <div className="field"><label>Per-tx cap (SUI)</label><input value={chainAgentCap} onChange={(e) => setChainAgentCap(e.target.value)} /></div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              className="btn btn-sm"
              disabled={!wallet || !/^0x[0-9a-fA-F]{1,64}$/.test(chainAgentAddr.trim()) || chainBusy !== null}
              onClick={() => {
                const cap = toBaseUnits(chainAgentCap, "SUI");
                if (!wallet || !cap) return;
                const daily = (BigInt(cap) * 2n).toString();
                void runChain("Grant agent", () => grantAgentOnChain(wallet, vaultId, chainAgentAddr.trim(), cap, daily));
              }}
            >
              Grant
            </button>
            <button
              className="btn btn-sm"
              disabled={!wallet || !/^0x[0-9a-fA-F]{1,64}$/.test(chainAgentAddr.trim()) || chainBusy !== null}
              onClick={() => wallet && void runChain("Disable agent", () => toggleAgentOnChain(wallet, vaultId, chainAgentAddr.trim(), false))}
            >
              Disable
            </button>
            <button
              className="btn btn-sm btn-danger"
              disabled={!wallet || !/^0x[0-9a-fA-F]{1,64}$/.test(chainAgentAddr.trim()) || chainBusy !== null}
              onClick={() => wallet && void runChain("Revoke agent", () => revokeAgentOnChain(wallet, vaultId, chainAgentAddr.trim()))}
            >
              Revoke
            </button>
          </div>

          {chainMsg && (
            <div className={chainMsg.error ? "alert-banner" : "info-banner"} style={{ marginTop: 10 }}>
              {chainMsg.text}
              {chainMsg.digest && (
                <div style={{ marginTop: 4 }}>
                  <a href={explorerTxUrl(chainMsg.digest)} target="_blank" rel="noreferrer">View on Suiscan ↗</a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="panel fade-in">
        <div className="panel-head">
          <span className="panel-title">Local firewall policy · SUI limits</span>
          <button className={`btn btn-sm ${policy.paused ? "btn-teal" : "btn-danger"}`} onClick={togglePaused}>
            {policy.paused ? "Resume firewall" : "Emergency halt"}
          </button>
        </div>
        <div className="panel-body">
          <div className="field-row">
            <div className="field"><label>Max per transaction</label><input value={edits.maxSui} onChange={(e) => setEdits({ ...edits, maxSui: e.target.value })} /></div>
            <div className="field"><label>Daily ceiling</label><input value={edits.dailySui} onChange={(e) => setEdits({ ...edits, dailySui: e.target.value })} /></div>
          </div>
          <div className="field"><label>Human approval at or above</label><input value={edits.approvalSui} onChange={(e) => setEdits({ ...edits, approvalSui: e.target.value })} /></div>
          <button className="btn btn-primary btn-block" onClick={applyLimits}>Apply policy</button>
          {savedNote && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{savedNote}</div>}
        </div>
      </div>

      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">Approved recipients</span></div>
        <div className="panel-body">
          {policy.allowedRecipients.map((r) => (
            <div key={r} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <CopyText text={r} display={shortAddress(r, 8)} />
              <button className="btn btn-ghost btn-sm" onClick={() => updatePolicy({ allowedRecipients: policy.allowedRecipients.filter((x) => x !== r) })}>Remove</button>
            </div>
          ))}
          <div className="divider" />
          <div className="field">
            <label>Add recipient address</label>
            <input placeholder="0x…" value={newRecipient} onChange={(e) => setNewRecipient(e.target.value)} />
          </div>
          <button className="btn btn-block" onClick={addRecipient}>Add to allowlist</button>
        </div>
      </div>

      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">Yeti agent permissions</span></div>
        <div className="panel-body">
          {ALL_AGENT_IDS.map((id) => {
            const grant = policy.agents.find((g) => g.agentId === id);
            const enabled = grant?.enabled ?? false;
            const revoked = grant?.revoked ?? false;
            return (
              <div key={id} className="agent-card" style={{ marginBottom: 8 }}>
                <div className={`agent-chip agent-${id}`}>{id.slice(0, 2)}</div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="agent-name">{id}</span>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <button className={`toggle ${enabled && !revoked ? "on" : ""}`} title={enabled ? "Disable" : "Enable"} onClick={() => toggleAgent(id, "enabled")} />
                      <button className="btn btn-ghost btn-sm" onClick={() => toggleAgent(id, "revoked")}>{revoked ? "Restore" : "Revoke"}</button>
                    </div>
                  </div>
                  <div className="agent-role">{AGENT_META[id].role}</div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{AGENT_META[id].note}</div>
                  <div style={{ marginTop: 4 }}>
                    <span className={`pill ${revoked ? "pill-blocked" : enabled ? "pill-allowed" : "pill-insufficient"}`}>
                      {revoked ? "REVOKED" : enabled ? "ACTIVE" : "DISABLED"}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
