import { useEffect, useRef, useState } from "react";
import { useDAppKit, useWalletConnection, useWallets } from "@mysten/dapp-kit-react";
import { ChevronDown, Wallet } from "lucide-react";
import { shortAddress } from "../../../../packages/policy/src/index.ts";
import { useCitadel } from "../lib/store";
import { networkAccount } from "../lib/addresses";
import { ACTIVE_NETWORK } from "../lib/sui";
import { Address, Pending } from "./ui";

export function WalletButton({ network=ACTIVE_NETWORK }: { network?:"mainnet"|"testnet" }) {
  const conn = useWalletConnection();
  const name = network==="testnet" ? "Testnet" : "Mainnet";
  const address = networkAccount(conn.account,network);
  const wallets = useWallets().filter(w => w.chains.includes(("sui:"+network) as "sui:mainnet"|"sui:testnet"));
  const kit = useDAppKit();
  const pending = useCitadel(s => s.walletPending);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function change(w?: typeof wallets[number]) {
    if (busy || pending) return;
    setBusy(true); setError("");
    try {
      if (w) await kit.connectWallet({ wallet: w });
      else await kit.disconnectWallet();
      setOpen(false);
    } catch {
      setError(w ? "Could not connect. Check the account and select Sui "+name+" in your wallet." : "Could not disconnect. Please retry.");
    } finally { setBusy(false); }
  }

  return <div className="wallet-btn-wrap" ref={ref}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <button ref={trigger} className="wallet-trigger btn btn-primary" aria-expanded={open}
      aria-label={conn.isConnected ? "Connected account" : "Connect wallet"}
      onClick={() => { setOpen(!open); setError(""); }} disabled={busy || pending}>
      <Wallet aria-hidden="true"/><span>{conn.isConnected ? address ? shortAddress(address, 4) : "Check account" : "Connect wallet"}</span>
      <ChevronDown aria-hidden="true"/>
    </button>
    {open && <section className="wallet-menu stack" aria-label={"Sui "+name+" wallets"}>
      <strong>Sui {name}{network==="mainnet" && " · read only"}</strong>
      {busy && <Pending>Waiting for wallet</Pending>}
      {conn.isConnected ? <>
        {address ? <Address address={address} full/> :
          <p role="alert">Select a valid Sui {name} account in your wallet or disconnect.</p>}
        <button className="btn" disabled={busy || pending} onClick={() => void change()}>Disconnect</button>
      </> : <>
        {wallets.length === 0 && <p>No compatible extension detected. Open a Sui wallet extension with {name} support. {network==="mainnet"?"Use a public address in Portfolio to view positions.":"The local lab works without a wallet."}</p>}
        {wallets.map((w, i) => <button key={w.name + i} className="btn" disabled={busy || pending}
          onClick={() => void change(w)}>Connect {w.name}</button>)}
      </>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </div>;
}
