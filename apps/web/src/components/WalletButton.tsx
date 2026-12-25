import { useEffect, useRef, useState } from "react";
import { useWalletConnection, useWallets, useDAppKit } from "@mysten/dapp-kit-react";
import { useCitadel } from "../lib/store";
import { CopyText } from "./ui";

export function WalletButton() {
  const conn = useWalletConnection();
  const wallets = useWallets();
  const kit = useDAppKit();
  const setWallet = useCitadel((s) => s.setWallet);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    if (conn.isConnected) setWallet(conn.account.address);
    else setWallet(null);
  }, [conn.isConnected, conn.account?.address, setWallet]);

  async function connect(walletIndex: number) {
    const w = wallets[walletIndex];
    if (!w) return;
    setBusy(true);
    try {
      await kit.connectWallet({ wallet: w });
      setOpen(false);
    } catch (e) {
      console.error("Wallet connect failed", e);
    } finally {
      setBusy(false);
    }
  }

  if (conn.isConnected) {
    return (
      <div className="wallet-btn-wrap" ref={ref}>
        <button className="wallet-pill hover-chip" onClick={() => setOpen(!open)}>
          <span style={{ width: 7, height: 7, borderRadius: 4, background: "var(--green)", boxShadow: "0 0 8px var(--green)" }} />
          <span className="addr">{conn.account.address.slice(0, 8)}…{conn.account.address.slice(-6)}</span>
        </button>
        {open && (
          <div className="wallet-menu">
            <div className="kicker" style={{ marginBottom: 6 }}>Connected · Testnet</div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <CopyText text={conn.account.address} display={`${conn.account.address.slice(0, 16)}…`} />
            </div>
            <button
              className="btn btn-ghost btn-sm btn-block"
              onClick={async () => {
                await kit.disconnectWallet();
                setOpen(false);
              }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="wallet-btn-wrap" ref={ref}>
      <button className="btn btn-primary" onClick={() => setOpen(!open)} disabled={busy}>
        {busy ? <span className="ring" /> : null}
        Connect wallet
      </button>
      {open && (
        <div className="wallet-menu">
          <div className="kicker" style={{ marginBottom: 8 }}>Sui Testnet wallets</div>
          {wallets.length === 0 && (
            <div className="muted" style={{ fontSize: 12, padding: "6px 4px" }}>
              No Sui wallet extension detected. Install Slush or Sui Wallet to connect.
            </div>
          )}
          {wallets.map((w, i) => (
            <button key={w.name} className="wallet-option" onClick={() => void connect(i)}>
              <span>{w.name}</span>
              <span className="dim" style={{ fontSize: 11 }}>Connect</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
