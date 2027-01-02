import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWalletConnection } from "@mysten/dapp-kit-react";
import { RefreshCw, ScanSearch, X } from "lucide-react";
import {
  previewVaultCreation, previewVaultDeposit, type VaultSimulation, previewAgentGrant,
  previewAgentRevocation, previewVaultLimits, previewVaultPause, previewAgentToggle,
  type useChainBalances, type useVaultGrants, type useVaultState,
} from "../../lib/chain";
import { useNow } from "../../lib/rehearsal";
import { ledgerCurrent, useCitadel } from "../../lib/store";
import { ACTIVE_NETWORK, CITADEL_PACKAGE_ID, NETWORK_LABEL, NETWORK_SHORT, dAppKit } from "../../lib/sui";
import {
  actionLabels, assertCurrent, describeAction, isAgentAction, isOwner, prepareAction,
  REVIEW_MS, unavailable, type ActionContext, type ActionInput, type ActionKind, type ActionReview,
} from "../../lib/vaultActions";
import { sui } from "../../lib/vaultPolicy";
import { formatAmount } from "../../../../../packages/policy/src/amounts.ts";
import { TransactionGraph } from "../../verify/TransactionGraph";
import { Address, Pending } from "../ui";

type Props = {
  vault: ReturnType<typeof useVaultState>;
  balances: ReturnType<typeof useChainBalances>;
  grants: ReturnType<typeof useVaultGrants>;
  now: number;
};

const grantNotice = "The published package may grant broader rights than the local owner-only execution design. Its grant records cannot establish enforced expiry or remaining daily capacity. This screen only simulates.";

// Re-read directly before simulation and avoid stale offline queries.
async function freshReads({ balances, vault, grants }: Omit<Props, "now">, review: ActionReview) {
  let timer: number | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(NETWORK_SHORT + " refresh timed out.")), 12_000);
  });
  try {
    return await Promise.race([
      Promise.all([balances.refresh(), review.vault ? vault.refresh() : null,
        "agent" in review.action ? grants.refresh() : null]), deadline,
    ]);
  } finally { window.clearTimeout(timer); }
}

function simulateAction({ sender, vault, action }: ActionReview) {
  switch (action.kind) {
    case "create": return previewVaultCreation(sender);
    case "deposit": return previewVaultDeposit(sender, vault!.id, action.amount);
    case "pause": case "resume": return previewVaultPause(sender, vault!.id, action.kind === "pause");
    case "limits": return previewVaultLimits(sender, vault!.id, action.max, action.day);
    case "grant": return previewAgentGrant(sender, vault!.id, action.agent, action.max, action.day);
    case "disable": case "enable": return previewAgentToggle(sender, vault!.id, action.agent, action.kind === "enable");
    case "revoke": return previewAgentRevocation(sender, vault!.id, action.agent);
  }
}

function ReviewDialog({ review, busy, cancel, submit }: {
  review: ActionReview;
  busy: boolean;
  cancel: () => void;
  submit: (ack: boolean) => void;
}) {
  const [ack, setAck] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const now = useNow(1000);
  const { sender, vault, action, packageId, at, previousGrant } = review;
  const { method, effect } = describeAction(review);
  const left = Math.max(0, Math.ceil((at + REVIEW_MS - now) / 1000));
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="vault-dialog" aria-labelledby="vault-review-title"
    onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}>
    <div className="stack">
      <div className="split-title">
        <span className="micro">{NETWORK_LABEL} · simulation review</span>
        <button className="icon-button" disabled={busy} onClick={cancel} aria-label="Close review"><X/></button>
      </div>
      <h2 id="vault-review-title">{actionLabels[action.kind]}</h2>
      <p className="alert-banner">{effect}</p>
      <div className="address-block">
        <span className="micro">Simulated sender</span>
        <Address address={sender} full/>
        {vault && <>
          <span className="micro">Vault</span><Address address={vault.id} full/>
          <span className="micro">Vault owner</span><Address address={vault.owner} full/>
        </>}
        {"agent" in action && <><span className="micro">Agent address</span><Address address={action.agent} full/></>}
        <span className="micro">Package</span><Address address={packageId} full/>
        <span className="mono">citadel::{method}</span>
      </div>
      {action.kind === "deposit" &&
        <strong>Deposit {sui(action.amount)} SUI · {action.amount} MIST</strong>}
      {previousGrant && <dl className="compact-list">
        <div><dt>Current access</dt><dd>{previousGrant.enabled ? "Enabled" : "Disabled"}</dd></div>
        <div><dt>Per transfer</dt><dd>{sui(previousGrant.perTxCap)} SUI</dd></div>
        <div><dt>Recorded daily cap</dt><dd>{sui(previousGrant.dailyCap)} SUI</dd></div>
      </dl>}
      {"max" in action && <dl className="compact-list">
        <div><dt>Per transfer</dt><dd>
          {action.kind === "limits" && <>{sui(vault!.perTxLimit)} → </>}{sui(action.max)} SUI
        </dd></div>
        <div><dt>{action.kind === "grant" ? "Recorded daily cap" : "Fixed 24-hour limit"}</dt><dd>
          {action.kind === "limits" && <>{sui(vault!.dailyLimit)} → </>}{sui(action.day)} SUI
        </dd></div>
      </dl>}
      {(action.kind === "grant" || action.kind === "enable") && <p className="notice">{grantNotice}</p>}
      <p>Simulate this Move call on {NETWORK_SHORT}. The rulebook does not authorize privileged calls. No signature will be requested and no changes will be submitted.</p>
      <label className="consent"><input type="checkbox" checked={ack} disabled={busy || !left} onChange={e => setAck(e.target.checked)}/>
        I reviewed the account, action and its consequences on {NETWORK_LABEL}.
      </label>
      {busy ? <Pending>Checking the request and simulating on {NETWORK_SHORT}</Pending> :
        left ? <small>Review expires in {left}s</small> : <p className="alert-banner" role="alert">This review expired. Close it and prepare a new review.</p>}
      <div className="actions">
        <button className="btn btn-primary" disabled={!ack || busy || !left} onClick={() => submit(ack)}>
          <ScanSearch/> Simulate vault action
        </button>
        <button className="btn" disabled={busy} onClick={cancel}>Cancel</button>
      </div>
    </div>
  </dialog>;
}

const initial: ActionInput = { kind: "create", amount: "", agent: "", perTx: "", daily: "" };

export function VaultActions({ vault, balances, grants, now }: Props) {
  const { walletAddress, vaultId, walletPending, storageError } = useCitadel();
  const conn = useWalletConnection();
  const [selected, setSelected] = useState(false);
  const [input, setInput] = useState(initial);
  const [review, setReview] = useState<ActionReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<(VaultSimulation & { kind: ActionKind }) | null>(null);
  const motion = useCitadel(s => s.motion);
  const open = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const chainId = ("sui:" + ACTIVE_NETWORK) as "sui:mainnet" | "sui:testnet";
  const context: ActionContext = {
    sender: walletAddress,
    account: conn.isConnected && conn.account.chains.includes(chainId) ? conn.account.address : null,
    packageId: CITADEL_PACKAGE_ID, vaultId, vault: vault.state, vaultCheckedAt: vault.checkedAt,
    grantList: grants.list, grantsCheckedAt: grants.checkedAt,
    walletCheckedAt: balances.checkedAt,
    walletSui: balances.error ? null : balances.balances.find(b => b.isSui)?.amount ?? "0",
    exampleAddress: "0x" + "00".repeat(32),
  };
  const { kind } = input;
  const owner = isOwner(vault.state, walletAddress);
  const unavailableReason = unavailable(kind, context, now);
  const locked = !!storageError || walletPending || busy;
  const agentAction = isAgentAction(kind);
  const checking = balances.loading || vault.loading || (agentAction && grants.loading);
  function edit(fields: Partial<ActionInput>) {
    setInput({ ...input, ...fields });
    setError(""); setResult(null);
  }

  function prepare(e: FormEvent) {
    e.preventDefault();
    if (!selected || locked || checking || !ledgerCurrent()) return;
    setError(""); setResult(null);
    try { setReview(prepareAction(input, context, Date.now())); }
    catch (e) { setError(e instanceof Error ? e.message : "Check the action fields."); }
  }

  async function submit(ack: boolean) {
    if (!review || !ack || open.current || locked) return;
    open.current = true;
    setBusy(true);
    let checked = false;
    try {
      const tx = await (async () => {
        const [funds, object, agents] = await freshReads({ balances, vault, grants }, review);
        const latest = useCitadel.getState();
        const connection = dAppKit.stores.$connection.get();
        if (!mounted.current || document.hidden || latest.home || latest.district !== "treasury" ||
            latest.vaultId !== vaultId || !ledgerCurrent() || !funds.isSuccess ||
            (object && !object.isSuccess) || (agents && !agents.isSuccess) || !connection.isConnected ||
            !connection.account.chains.includes(chainId) ||
            dAppKit.stores.$currentNetwork.get() !== ACTIVE_NETWORK) {
          throw new Error("Unable to confirm current " + NETWORK_LABEL + " state.");
        }
        assertCurrent(review, input, {
          ...context, account: connection.account.address, sender: latest.walletAddress,
          vault: object?.data ?? null, vaultCheckedAt: object?.dataUpdatedAt ?? 0,
          grantList: agents?.data ?? null, grantsCheckedAt: agents?.dataUpdatedAt ?? 0,
          walletSui: funds.data.find(b => b.isSui)?.amount ?? "0", walletCheckedAt: funds.dataUpdatedAt,
        }, ack, Date.now());
        checked = true;
        return simulateAction(review);
      })();
      if (mounted.current) setResult({ ...tx, kind });
    } catch {
      setError(checked ? "The " + NETWORK_SHORT + " dry run could not be matched to the requested vault action. Nothing was submitted."
        : "Could not confirm the current account, vault and review. Refresh the balances and review again. No wallet prompt was requested.");
    } finally {
      setBusy(false); setReview(null); open.current = false;
    }
  }

  return <section className="panel">
    <div className="panel-head">
      <h2>Vault actions</h2>
      <span className="pill">{owner ? "Owner" : walletAddress ? "Connected" : "Read only"}</span>
    </div>
    <div className="panel-body stack">
      {!walletAddress ? <p className="muted">A {NETWORK_SHORT} wallet is required. Only the vault owner can change its limits, spending status or agent access.</p> :
        <form className="stack" onSubmit={prepare}>
          <p className="muted">Preview a privileged Move call using {NETWORK_SHORT} simulation. Only verified direct SUI payments have a signing route.</p>
          <label className="field"><span>Choose an action</span>
            <select disabled={locked} value={selected ? kind : ""} onChange={e => {
              setSelected(!!e.target.value);
              edit({ ...initial, kind: (e.target.value || "create") as ActionKind });
            }}>
              <option value="">Select an action…</option>
              {(Object.keys(actionLabels) as ActionKind[]).map(k =>
                <option key={k} value={k} disabled={k !== "create" && (!vault.state || (k !== "deposit" && !owner) ||
                  (k === "pause" && vault.state.paused) || (k === "resume" && !vault.state.paused))}>{actionLabels[k]}</option>)}
            </select>
          </label>
          {!owner && <small>Owner actions are unavailable. A deposit into someone else’s vault gives you no withdrawal rights.</small>}
          {selected && <>
            {kind === "create" && <p className="notice">This simulation uses your current account as the owner of a hypothetical shared vault.</p>}
            {kind === "deposit" && <label className="field"><span>Deposit amount (SUI)</span>
              <input inputMode="decimal" value={input.amount} disabled={locked} onChange={e => edit({ amount: e.target.value })}/>
            </label>}
            {agentAction && <>
              <label className="field"><span>Agent address</span><input value={input.agent} spellCheck={false}
                autoComplete="off" disabled={locked} placeholder="0x…" onChange={e => edit({ agent: e.target.value })}/></label>
              <small>Check the full address against Agent grants. Your wallet, vault and grant will be checked again before simulation.</small>
              {(kind === "grant" || kind === "enable") && <p className="alert-banner">{grantNotice}</p>}
            </>}
            {(kind === "limits" || kind === "grant") && <>
              <label className="field"><span>Per transfer (SUI)</span><input inputMode="decimal" value={input.perTx}
                disabled={locked} onChange={e => edit({ perTx: e.target.value })}/></label>
              <label className="field"><span>{kind === "grant" ? "Daily cap (SUI)" : "Fixed 24-hour limit (SUI)"}</span>
                <input inputMode="decimal" value={input.daily} disabled={locked} onChange={e => edit({ daily: e.target.value })}/></label>
            </>}
            {unavailableReason && <p className="notice" role="status">{unavailableReason}</p>}
            <div className="actions">
              <button className="btn btn-primary" disabled={locked || checking || !!unavailableReason}>Review action</button>
              {unavailableReason && <button className="btn" type="button" disabled={locked || checking}
                onClick={() => { void balances.refresh(); void vault.refresh(); if (agentAction) void grants.refresh(); }}>
                <RefreshCw/> {agentAction ? "Refresh wallet, vault and grants" : "Refresh wallet and vault"}
              </button>}
            </div>
          </>}
        </form>}
      {error && <p className="alert-banner" role="alert">{error}</p>}
      {review && <ReviewDialog review={review} busy={busy || walletPending} cancel={() => setReview(null)} submit={ack => void submit(ack)}/>}
      {result && <>
        <div className={result.status==="success"?"notice":"alert-banner"} role="status">
          <strong>{actionLabels[result.kind]} · {result.status==="success"?"Simulated":"Dry run failed"}</strong>
          <p>{result.report.moveCalls[0]?.target}</p>
          <p>Provider estimate · {formatAmount(result.fee,"SUI")} SUI net fee · {result.changedObjects} changed objects · {new Date(result.at).toISOString()}</p>
          <p>No submission. The graph below flags calls outside the direct payment policy. Move effects are unverified.</p>
        </div>
        <TransactionGraph report={result.report} motion={motion}/>
      </>}
    </div>
  </section>;
}
