import { ATTACK_SCENARIOS, formatAmount, shortAddress } from "../../../../packages/policy/src/index.ts";
import { useChainBalances, useVaultState, explorerObjectUrl } from "../lib/chain";
import { useCitadel } from "../lib/store";
import { WalletButton } from "./WalletButton";
import { CopyText } from "./ui";

export function GatePanel({ onEnter }: { onEnter: () => void }) {
  const wallet = useCitadel((s) => s.walletAddress);
  const vaultId = useCitadel((s) => s.vaultId);
  const { balances, loading } = useChainBalances(wallet);
  const { state: vault } = useVaultState(vaultId);
  const sui = balances.find((b) => b.symbol === "SUI");

  return (
    <>
      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">The Gate · Access</span></div>
        <div className="panel-body">
          <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
            AI agents can propose transactions. LOFI CITADEL verifies every proposal with a deterministic
            firewall, adversarial Yeti Tribunal, and Testnet simulation — then asks for your signature.
            Agents never hold signing authority.
          </p>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14 }}>
            <WalletButton />
            <span className="dim" style={{ fontSize: 12 }}>Sui Testnet</span>
          </div>
          {wallet && (
            <>
              <div className="stat">
                <span className="stat-label">Connected address</span>
                <CopyText text={wallet} display={shortAddress(wallet, 10)} />
              </div>
              <div className="stat-grid" style={{ marginTop: 10 }}>
                <div className="stat">
                  <span className="stat-label">Live SUI balance</span>
                  <span className="stat-value small">{sui ? formatAmount(sui.amount, "SUI") : loading ? "…" : "0"}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">On-chain vault</span>
                  <span className="stat-value small" style={{ fontSize: 12 }}>
                    {vault ? `${formatAmount(vault.balance, "SUI")} SUI held` : "…"}
                  </span>
                </div>
              </div>
            </>
          )}
          <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
            <button className="btn btn-primary btn-block" onClick={onEnter}>Enter the Citadel</button>
            <button
              className="btn"
              onClick={() => {
                useCitadel.getState().setDistrict("tribunal");
              }}
            >
              Launch Tribunal
            </button>
          </div>
        </div>
      </div>

      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">The Six Districts</span></div>
        <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {[
            ["treasury", "THE TREASURY", "Live balances, local policy & on-chain Move vault controls"],
            ["tribunal", "THE TRIBUNAL", "Five sculpted Yeti guardians investigate every proposal"],
            ["redteam", "RED-TEAM CHAMBER", `Run ${ATTACK_SCENARIOS.length} reproducible attacks against the firewall`],
            ["archive", "THE ARCHIVE", "Searchable evidence, Walrus upload & on-chain Sui events"],
            ["execution", "EXECUTION CHAMBER", "Simulate gas & deltas, sign and broadcast on Testnet"],
          ].map(([id, t, d]) => (
            <button
              key={t}
              className="hover-chip"
              onClick={() => useCitadel.getState().setDistrict(id as "treasury")}
              style={{
                display: "flex",
                gap: 10,
                background: "transparent",
                border: "1px solid transparent",
                borderRadius: 6,
                padding: "5px 6px",
                textAlign: "left",
              }}
            >
              <div style={{ width: 3, borderRadius: 2, background: "var(--glacier)", flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em" }}>{t}</div>
                <div className="muted" style={{ fontSize: 12 }}>{d}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="panel fade-in">
        <div className="panel-head"><span className="panel-title">On-chain Testnet vault</span></div>
        <div className="panel-body">
          <div className="stat-grid" style={{ marginBottom: 8 }}>
            <div className="stat">
              <span className="stat-label">Vault balance</span>
              <span className="stat-value small">{vault ? `${formatAmount(vault.balance, "SUI")} SUI` : "…"}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Vault state</span>
              <span className="stat-value small" style={{ color: vault?.paused ? "var(--red)" : "var(--green)" }}>
                {vault ? (vault.paused ? "PAUSED" : "ACTIVE") : "…"}
              </span>
            </div>
          </div>
          <div className="kicker">Vault object</div>
          <div style={{ marginBottom: 8 }}>
            <CopyText text={vaultId} display={shortAddress(vaultId, 8)} />
          </div>
          <a href={explorerObjectUrl(vaultId)} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
            View vault on Suiscan ↗
          </a>
        </div>
      </div>
    </>
  );
}
