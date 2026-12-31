import { useState } from "react";
import { ArrowUpRight, Landmark, RefreshCw } from "lucide-react";
import { normalizeSuiAddress } from "../../../../../packages/policy/src/index.ts";
import { explorerObjectUrl, useChainBalances, useVaultGrants, useVaultState } from "../../lib/chain";
import { useNow } from "../../lib/rehearsal";
import { ledgerCurrent, useCitadel } from "../../lib/store";
import { CITADEL_PACKAGE_ID, DEMO_VAULT_ID } from "../../lib/sui";
import { isOwner, observedAge, recentCheck, vaultWindow, type Vault } from "../../lib/vaultActions";
import { checkedAddress, sui } from "../../lib/vaultPolicy";
import { Address, Pending } from "../ui";
import { VaultActions } from "./VaultActions";
import { VaultCapacity } from "./VaultCapacity";

type WalletRead = ReturnType<typeof useChainBalances>;

function Observation({ at, now }: { at: number; now: number }) {
  return <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()} className="fine-print">
    {observedAge(at, now)} · {new Date(at).toLocaleTimeString()}
  </time>;
}

function WalletBalances({ wallet, read, now }: { wallet: string | null; read: WalletRead; now: number }) {
  const native = read.balances.find(b => b.isSui);
  const others = read.balances.filter(b => !b.isSui);
  const pending = useCitadel(s => s.walletPending);
  return <section className="panel">
    <div className="panel-head">
      <h2>Connected wallet</h2>
      {wallet && <button className="btn btn-sm" disabled={read.loading || pending} onClick={() => void read.refresh()}>
        <RefreshCw/> Refresh wallet
      </button>}
    </div>
    <div className="panel-body stack">
      {!wallet ? <p className="muted">Connect a Sui Testnet wallet to see balances and prepare vault actions. You can inspect the public vault without one.</p> : <>
        <Address address={wallet} full/>
        {read.loading ? <Pending>Reading Testnet balances</Pending> :
          read.error || !read.checkedAt ? <p className="alert-banner" role="alert">
            {read.error ?? "No wallet balance has been verified. Check your connection and refresh."}
          </p> : <>
            {read.balances.length === 0 ? <p className="empty">No positive balances found on Testnet.</p> :
              <div className="payment-amount">{native ? sui(native.amount) : "0"} <small>SUI</small></div>}
            <Observation at={read.checkedAt} now={now}/>
            {others.length > 0 && <details className="inset-details">
              <summary>Other coins ({others.length})</summary>
              <p>Raw units only. Token names and decimal places have not been verified.</p>
              {others.map(b => <div key={b.coinType}><span className="mono">{b.coinType}</span><strong className="treasury-raw">{b.amount} base units</strong></div>)}
            </details>}
          </>}
      </>}
    </div>
  </section>;
}

function AgentGrants({ read, now }: { read: ReturnType<typeof useVaultGrants>; now: number }) {
  const pending = useCitadel(s => s.walletPending);
  const [filter, setFilter] = useState("");
  const [visible, setVisible] = useState(5);
  const entries = read.list?.grants;
  const match = filter.trim().toLowerCase().replace(/^0x/, "");
  const filtered = entries?.filter(g => g.agent.slice(2).includes(match)) ?? [];
  return <section className="panel">
    <div className="panel-head">
      <h2>Agent grants</h2>
      <button className="btn btn-sm" disabled={read.loading || pending} onClick={() => void read.refresh()}>
        <RefreshCw/> {read.error ? "Retry grants" : entries ? "Refresh grants" : "Read grants"}
      </button>
    </div>
    <div className="panel-body stack">
      {read.loading ? <Pending>Checking Testnet grants</Pending> :
        read.error ? <p className="alert-banner" role="alert">{read.error}</p> :
        !entries ? <p className="muted">See which addresses have spending access on this Testnet vault. Local guardian permissions are separate.</p> : <>
          <div className="split-title">
            <strong role="status">{entries.length === 0 ? "No agent grants found" :
              entries.filter(g => g.enabled).length + " enabled · " + entries.length + " total"}</strong>
            <Observation at={read.checkedAt} now={now}/>
          </div>
          {!!entries.length && <>
            <p className="notice">These published grant fields do not prove daily enforcement or expiry. Local source changes require owner execution and track grant spending separately. They have not been deployed.</p>
            {(entries.length > 5 || filter) && <label className="field"><span>Find an agent address</span>
              <input spellCheck={false} value={filter} placeholder="Address or part of it"
                onChange={e => { setFilter(e.target.value); setVisible(5); }}/>
            </label>}
            {filtered.length === 0 && <p className="muted">No grant matches this address.</p>}
            <ul className="treasury-list">
              {filtered.slice(0, visible).map(grant => <li key={grant.agent} className="treasury-recipient">
                <div className="split-title">
                  <span className={"pill " + (grant.enabled ? "pill-allowed" : "")}>{grant.enabled ? "Enabled" : "Disabled"}</span>
                  <small>Granted {new Date(Number(grant.grantedAt)).toLocaleString()}</small>
                </div>
                <Address address={grant.agent} full/>
                <dl className="compact-list">
                  <div><dt>Per-transfer cap</dt><dd>{sui(grant.perTxCap)} SUI</dd></div>
                  <div><dt>Recorded daily cap</dt><dd>{sui(grant.dailyCap)} SUI</dd></div>
                </dl>
              </li>)}
            </ul>
            {filtered.length > visible && <button className="btn" onClick={() => setVisible(visible + 5)}>
              Show more grants ({filtered.length - visible} remaining)
            </button>}
          </>}
        </>}
    </div>
  </section>;
}

function VaultFigures({ vault, at, now }: { vault: Vault; at: number; now: number }) {
  const wallet = useCitadel(s => s.walletAddress);
  const window = vaultWindow(vault, now);
  return <>
    <div>
      <div className="split-title">
        <span className="micro">Vault balance</span>
        <span className={"pill " + (vault.paused ? "pill-blocked" : "pill-allowed")}>{vault.paused ? "Paused" : "Active"}</span>
      </div>
      <div className="payment-amount">{sui(vault.balance)} <small>SUI</small></div>
      <Observation at={at} now={now}/>
    </div>
    <dl className="compact-list">
      <div><dt>Per transfer</dt><dd>{sui(vault.perTxLimit)} SUI</dd></div>
      <div><dt>Fixed 24-hour limit</dt><dd>{sui(vault.dailyLimit)} SUI</dd></div>
      <div><dt>Stored spend counter</dt><dd>{sui(vault.spentToday)} SUI</dd></div>
    </dl>
    <div className="treasury-window">
      <strong>Fixed vault window</strong>
      <small>{!window ? "Window timing unavailable. Check this device’s clock." :
        window.eligible ? "The stored window has elapsed by this device’s clock. The counter resets on the next successful spend." :
          "The next successful spend at or after " + new Date(window.resetAt).toLocaleString() + " starts a new window."}</small>
      <small>Local limits roll forward as individual transfers reach 24 hours. This vault uses one shared counter.</small>
    </div>
    <div className="address-block">
      <div className="split-title">
        <span className="micro">Vault owner</span>
        {wallet && <strong>{isOwner(vault, wallet) ? "Your account" : "Another account"}</strong>}
      </div>
      <Address address={vault.owner} full/>
    </div>
  </>;
}

export function TestnetVault() {
  const { walletAddress, vaultId, setVaultId, walletPending, storageError } = useCitadel();
  const [input, setInput] = useState("");
  const [candidate, setCandidate] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const selected = normalizeSuiAddress(vaultId);
  const requested = candidate || selected;
  const demo = requested === normalizeSuiAddress(DEMO_VAULT_ID);
  const read = useVaultState(requested);
  const balances = useChainBalances(walletAddress);
  const grants = useVaultGrants(selected);
  const now = useNow(5_000);
  const clock = Math.max(now, read.checkedAt, balances.checkedAt, grants.checkedAt);

  function preview(value: string) {
    setError("");
    try {
      const id = checkedAddress(value);
      if (id === selected) throw new Error("This vault is already selected.");
      setInput(id);
      setCandidate(id);
    } catch (e) {
      setCandidate("");
      setError(e instanceof Error ? e.message : "Check the vault object ID.");
    }
  }

  function closeEditor() {
    setInput(""); setCandidate(""); setEditing(false); setError("");
  }

  function select() {
    if (!ledgerCurrent() || useCitadel.getState().walletPending) return;
    if (candidate !== requested || read.loading || !read.state || !recentCheck(read.checkedAt, Date.now()) ||
      normalizeSuiAddress(read.state.id) !== candidate || useCitadel.getState().vaultId !== vaultId) {
      setError("Refresh the preview and check the object ID before selecting it.");
      return;
    }
    setVaultId(candidate);
    closeEditor();
  }

  return <div className="stack treasury-column">
    <div className="micro"><Landmark size={16}/> Sui Testnet · shared assets</div>
    <section className="panel">
      <div className="panel-head">
        <h2 id="testnet-vault" tabIndex={-1}>Testnet vault</h2>
        <button className="btn btn-sm" disabled={read.loading || walletPending} onClick={() => void read.refresh()}>
          <RefreshCw/> Refresh vault
        </button>
      </div>
      <div className="panel-body stack">
        {editing && <form className="stack treasury-editor" onSubmit={e => { e.preventDefault(); preview(input); }}>
          <label className="field"><span>Vault object ID</span>
            <input value={input} spellCheck={false} autoComplete="off" className="mono" placeholder="0x…"
              onChange={e => { setInput(e.target.value); setError(""); setCandidate(""); }}/>
          </label>
          <small>Check a vault from this Citadel package. A preview leaves your current selection and local limits unchanged.</small>
          <div className="actions">
            <button className="btn btn-sm" disabled={!input.trim() || !!candidate}>Preview vault</button>
            {selected !== normalizeSuiAddress(DEMO_VAULT_ID) &&
              <button type="button" className="btn btn-sm" onClick={() => preview(DEMO_VAULT_ID)}>Preview default vault</button>}
            <button className="btn btn-sm btn-ghost" type="button" onClick={closeEditor}>Cancel</button>
          </div>
          {error && <p role="alert" className="alert-banner">{error}</p>}
        </form>}
        <div>
          <div className="split-title">
            <span className="micro">{candidate ? "Preview only" : "Selected vault"}{demo && " · Default"}</span>
            {!editing && <button className="text-action" disabled={walletPending} onClick={() => setEditing(true)}>Change vault</button>}
          </div>
          <Address address={requested} full/>
        </div>
        {read.loading ? <Pending>Verifying vault on Sui Testnet</Pending> :
          read.error || !read.state ? <p className="alert-banner" role="alert">
            {read.error ?? "No verified vault data is available."}{candidate && " Your selection has not changed."}
          </p> : <>
            <VaultFigures vault={read.state} at={read.checkedAt} now={clock}/>
            {candidate && <>
              {!recentCheck(read.checkedAt, clock) && <p role="status" className="notice">Refresh the preview to select this vault.</p>}
              <button className="btn btn-primary" onClick={select}
                disabled={walletPending || !!storageError || !recentCheck(read.checkedAt, clock)}>Use this vault</button>
            </>}
          </>}
        {!editing && <VaultCapacity key={selected} vaultId={selected} vault={read} grants={grants}/>}
        <details className="inset-details">
          <summary>Testnet sources</summary>
          <p>Read from the configured Sui Testnet package. The published package may differ from the current local Move source.</p>
          <Address address={CITADEL_PACKAGE_ID} full/>
          <div><a href={explorerObjectUrl(requested)} target="_blank" rel="noreferrer">Inspect object on Suiscan <ArrowUpRight size={14}/></a></div>
        </details>
      </div>
    </section>
    {!editing && read.state && <AgentGrants key={selected} read={grants} now={clock}/>}
    <WalletBalances wallet={walletAddress} read={balances} now={clock}/>
    {editing ? <p className="notice">Finish or cancel the vault selection to prepare an action.</p> :
      <VaultActions key={selected + "/" + walletAddress} vault={read} balances={balances} grants={grants} now={clock}/>}
  </div>;
}
