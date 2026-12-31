import { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Pause, Play, Plus, ShieldCheck } from "lucide-react";
import {
  AGENT_IDS, shortAddress, type AgentGrant, type AgentId, type VaultPolicy,
} from "../../../../../packages/policy/src/index.ts";
import { guardianRoles } from "../../lib/agents";
import { useNow, useLocalWindow } from "../../lib/rehearsal";
import { ActivityBreakdown } from "../ActivityBreakdown";
import { localReview } from "../../lib/review";
import { ledgerCurrent, SAFE_ADDRESS, useCitadel } from "../../lib/store";
import { sampleAddress } from "../../lib/addresses";
import {
  addRecipient, editGuardian, guardianStatus, limitChanges, localLimits, recipientList, sui,
  type GuardianEdit, type Limits,
} from "../../lib/vaultPolicy";
import { Address, DecisionPill } from "../ui";

function useRules() {
  const { policy, walletPending, storageError } = useCitadel();
  const [message, setMessage] = useState<{ text: string; error: boolean; version: number }>();
  function save(change: () => Partial<VaultPolicy>, success: string) {
    const state = useCitadel.getState();
    if (state.walletPending || !ledgerCurrent()) return false;
    try {
      if (state.policy !== policy) throw new Error("The local rules changed. Check the latest values and try again.");
      state.updatePolicy(change());
      const latest = useCitadel.getState();
      if (latest.storageError) return false;
      setMessage({ text: success, error: false, version: latest.policy.updatedAt });
      return true;
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Check the local settings.", error: true, version: policy.updatedAt });
      return false;
    }
  }
  const feedback = !storageError && message && message.version === policy.updatedAt
    ? <p className={message.error ? "alert-banner" : "info-banner"} role={message.error ? "alert" : "status"}>{message.text}</p>
    : null;
  return { policy, disabled: !!storageError || walletPending, save, feedback, clear: () => setMessage(undefined) };
}

const labels: Record<keyof Limits, string> = {
  perTx: "Per transfer", daily: "Rolling 24 hours", approval: "Extra approval from",
};

function LimitsPanel() {
  const { policy, disabled, save, feedback, clear } = useRules();
  const ctx = useCitadel();
  const { review, setDistrict } = ctx;
  const now = useNow();
  const [edits, setEdits] = useState(() => localLimits(policy));
  const current = localLimits(policy);
  useEffect(() => {
    setEdits(localLimits(policy));
  }, [policy.maxPerTx.SUI, policy.dailyMax.SUI, policy.humanApprovalAbove.SUI]);
  const changed = (Object.keys(labels) as (keyof Limits)[]).some(k => edits[k] !== current[k]);
  const { spent, total:max, left, unavailable, used } = useLocalWindow();
  let preview: ReturnType<typeof limitChanges> | undefined;
  let error = "";
  try { preview = limitChanges(policy, edits); }
  catch (e) { error = e instanceof Error ? e.message : "Check the limits."; }
  const projected = preview && review && !unavailable &&
    localReview({ ...ctx, policy: { ...policy, ...preview } }, review.proposal, now);
  return <section className="panel">
    <div className="panel-head">
      <h2 id="local-limits" tabIndex={-1}>Local SUI limits</h2>
      <button className={"btn btn-sm " + (policy.paused ? "btn-primary" : "")} disabled={disabled}
        onClick={() => save(() => ({ paused: !policy.paused }), policy.paused ? "Local transfers resumed." : "Local transfers paused.")}>
        {policy.paused ? <Play/> : <Pause/>} {policy.paused ? "Resume local transfers" : "Pause local transfers"}
      </button>
    </div>
    <div className="panel-body stack">
      <div className="treasury-meter">
        <div className="micro">Browser allowance left</div>
        <div className="payment-amount">{unavailable ? "Unavailable" : <>{sui(left)} <small>SUI</small></>}</div>
        {!unavailable && <>
          <div className="progress" aria-hidden="true"><span style={{ width: used*100 + "%" }}/></div>
          <small>{sui(spent)} of {sui(max)} SUI spent in this browser over the last 24 hours.</small>
        </>}
      </div>
      <ActivityBreakdown/>
      <form className="stack" onSubmit={e => {
        e.preventDefault();
        if (changed) save(() => limitChanges(policy, edits), "Limits saved in this browser. The Testnet vault is unchanged.");
      }}>
        <div className="local-limit-fields">
          {(Object.keys(labels) as (keyof Limits)[]).map(key =>
            <label key={key} className="field">
              <span>{labels[key]} <span className="sr-only">in SUI</span></span>
              <input inputMode="decimal" autoComplete="off" value={edits[key]} disabled={disabled}
                onChange={e => { clear(); setEdits({ ...edits, [key]: e.target.value }); }}/>
            </label>)}
        </div>
        <small>All values are in SUI. Use 0 for extra approval on every transfer. Your wallet always signs.</small>
        {error && <p className="alert-banner" role="alert">{error}</p>}
        {preview && BigInt(preview.dailyMax.SUI) < spent && changed &&
          <p className="notice">You have already spent more than this new limit. Transfers will be blocked until earlier spending leaves the window.</p>}
        {projected && <div className="treasury-impact">
          <div className="split-title">
            <strong>{changed ? "With these edits" : "Current request"}</strong>
            <DecisionPill decision={projected.decision}/>
          </div>
          <small>{review.proposal.intent.summary ?? review.proposal.agentId + " · " + review.proposal.intent.action}</small>
          {projected.failures[0] && <p>{projected.failures[0].detail}</p>}
          {!changed && <button className="text-action" type="button" onClick={() => setDistrict("tribunal")}>Return to Tribunal <ArrowRight size={14}/></button>}
        </div>}
        <div className="actions">
          <button className="btn btn-primary" disabled={disabled || !changed || !!error}>Save local limits</button>
          {changed && <button className="btn" type="button" onClick={() => { clear(); setEdits(current); }}>Discard edits</button>}
        </div>
        {feedback}
      </form>
    </div>
  </section>;
}

function Recipients() {
  const { policy, disabled, save, feedback, clear } = useRules();
  const [recipient, setRecipient] = useState("");
  const [remove, setRemove] = useState("");
  const recipients = recipientList(policy.allowedRecipients);
  const primary = recipients[0];
  const setList = (list: string[], message: string) => {
    if (save(() => ({ allowedRecipients: list }), message)) setRemove("");
  };
  return <section className="panel">
    <div className="panel-head"><h2 id="local-recipients" tabIndex={-1}>Approved recipients</h2><span className="micro">{recipients.length} local</span></div>
    <div className="panel-body stack">
      <p className="muted">“Treasury” in a new instruction means the first address below. Changing it leaves existing drafts intact.</p>
      {!recipients.length && <p className="empty">No approved recipients. All local transfers are blocked until you add one.</p>}
      <ul className="treasury-list">{recipients.map(address =>
        <li className="treasury-recipient" key={address}>
          <div className="split-title">
            <div className="actions">
              {address === primary && <strong>Treasury</strong>}
              {sampleAddress(address) && <span className="pill pill-approval">Sample address</span>}
            </div>
            <div className="actions">
              {address !== primary && <button className="text-action" disabled={disabled}
                onClick={() => setList([address, ...recipients.filter(a => a !== address)], "Treasury address updated for new instructions.")}>Make treasury</button>}
              <button className="text-action" disabled={disabled} aria-label={"Remove " + shortAddress(address)}
                onClick={() => { clear(); setRemove(address); }}>Remove</button>
            </div>
          </div>
          <Address address={address} full/>
          {sampleAddress(address) && <small>For rehearsals and simulation only. Wallet signing is disabled for this address.</small>}
          {remove === address && <div className="notice">
            <p>{recipients.length === 1 ? "This removes the last recipient and blocks all local transfers." :
              address === primary ? "The next address will become the treasury for new instructions." : "Future transfers to this recipient will be blocked."}</p>
            <div className="actions">
              <button className="btn btn-sm btn-danger" disabled={disabled}
                onClick={() => setList(recipients.filter(a => a !== address), "Recipient removed from this browser.")}>Confirm removal</button>
              <button className="btn btn-sm" onClick={() => setRemove("")}>Cancel</button>
            </div>
          </div>}
        </li>)}</ul>
      <form className="treasury-add" onSubmit={e => {
        e.preventDefault();
        if (save(() => ({ allowedRecipients: addRecipient(policy, recipient) }), "Recipient approved in this browser.")) {
          setRecipient(""); setRemove("");
        }
      }}>
        <label className="field"><span>Recipient address</span>
          <input className="mono" disabled={disabled} spellCheck={false} autoComplete="off" value={recipient} placeholder="0x…"
            onChange={e => { clear(); setRecipient(e.target.value); }}/>
        </label>
        <button className="btn" disabled={disabled || !recipient.trim()}><Plus/> Add recipient</button>
      </form>
      {!recipients.includes(SAFE_ADDRESS) && <div>
        <button className="text-action" disabled={disabled} onClick={() => { clear(); setRecipient(SAFE_ADDRESS); }}>
          Fill sample address
        </button>
        <small>For rehearsals. Use Add recipient to approve it in this browser.</small>
      </div>}
      {feedback}
    </div>
  </section>;
}

function GuardianRow({ id, grant, now }: { id: AgentId; grant?: AgentGrant; now: number }) {
  const { policy, disabled, save, feedback, clear } = useRules();
  const status = guardianStatus(grant, now);
  const current = grant?.maxPerTx?.SUI;
  const [amount, setAmount] = useState(current ? sui(current) : "");
  const [open, setOpen] = useState(false);
  useEffect(() => { setAmount(current ? sui(current) : ""); }, [current]);
  function apply(change: GuardianEdit, message: string) {
    save(() => ({ agents: editGuardian(policy, id, change, Date.now()) }), message);
  }
  return <div className="guardian-row" data-expanded={open}>
    <button aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className={"agent-chip agent-" + id}>{id.slice(0, 2)}</span>
      <span><strong>{id}</strong><small>{guardianRoles[id]}{current ? " · " + sui(current) + " SUI cap" : ""}</small></span>
      <span className={"pill " + (status === "Enabled" ? "pill-allowed" : "")}>{status}</span>
      <ChevronDown size={17}/>
    </button>
    {open && <div className="stack treasury-guardian">
      {grant?.expiresAt !== undefined && <small>Grant expiry · {new Date(grant.expiresAt).toLocaleString()}</small>}
      {grant?.allowedAssets && <small>Assets · {grant.allowedAssets.join(", ") || "None"}</small>}
      {grant?.allowedRecipients && <small>Restricted recipients · {grant.allowedRecipients.map(r => shortAddress(r)).join(", ") || "None"}</small>}
      <div className="actions">
        {status === "Revoked" ?
          <button className="btn btn-sm" disabled={disabled} onClick={() => apply({ kind: "restore" }, "Restored with access disabled.")}>Restore disabled</button> :
          <>
            {status !== "Expired" && <button className="btn btn-sm" disabled={disabled}
              onClick={() => status === "Enabled" ? apply({ kind: "disable" }, id + " disabled locally.") : apply({ kind: "enable" }, id + " enabled locally.")}>
              {status === "Enabled" ? "Disable" : "Enable"} {id}
            </button>}
            {grant && <button className="btn btn-danger btn-sm" disabled={disabled}
              onClick={() => apply({ kind: "revoke" }, id + " access revoked locally.")}>Revoke locally</button>}
          </>}
      </div>
      {grant && !grant.revoked && <form className="treasury-add" onSubmit={e => {
        e.preventDefault(); apply({ kind: "limit", amount }, "Guardian limit saved.");
      }}>
        <label className="field"><span>{id} cap per transfer (SUI)</span>
          <input value={amount} disabled={disabled} inputMode="decimal" onChange={e => { clear(); setAmount(e.target.value); }}
            placeholder={"Use local limit · " + sui(policy.maxPerTx.SUI ?? "0")}/>
        </label>
        <button className="btn" disabled={disabled || amount === (current ? sui(current) : "")}>
          {amount.trim() ? "Save cap" : "Use local limit"}
        </button>
      </form>}
      {feedback}
    </div>}
  </div>;
}

export function LocalPolicy() {
  const policy = useCitadel(s => s.policy);
  const now = useNow();
  return <div className="stack treasury-column">
    <div className="micro"><ShieldCheck size={16}/> This browser · local rules</div>
    <LimitsPanel/>
    <Recipients/>
    <section className="panel">
      <div className="panel-head"><h2 id="local-guardians" tabIndex={-1}>Guardian permissions</h2></div>
      <div className="panel-body">
        <p className="muted">Control who can propose transfers here. Each guardian can have a lower SUI cap. These settings grant no Testnet permissions.</p>
        {AGENT_IDS.map(id => <GuardianRow key={id} id={id} now={now} grant={policy.agents.find(g => g.agentId === id)}/>)}
      </div>
    </section>
  </div>;
}
