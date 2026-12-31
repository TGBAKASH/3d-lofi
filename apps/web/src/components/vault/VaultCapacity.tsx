import { useMemo, useState } from "react";
import { MAX_U64, shortAddress } from "../../../../../packages/policy/src/index.ts";
import { useNow } from "../../lib/rehearsal";
import {
  compareVaultPayment, paymentCapacity, type LimitName, type PaymentCapacity, type VaultObservations,
} from "../../lib/vaultCapacity";
import { sui } from "../../lib/vaultPolicy";
import "./vaultCapacity.css";

const labels: Record<LimitName, string> = {
  balance: "Vault balance", perTransfer: "Vault transfer limit", shared: "Shared allowance", agent: "Agent transfer cap",
};
const units = (n: bigint) => sui(n) + " SUI";
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace("T", " ") + " UTC";
type Comparison = NonNullable<ReturnType<typeof compareVaultPayment>>;

function Ceilings({ cap }: { cap: PaymentCapacity }) {
  const inactive = cap.paused || cap.agent?.enabled === false;
  return <dl className="vault-ceilings">
    {(["stored", "reset"] as const).map(basis => <div key={basis}>
      <dt>{basis === "stored" ? "With stored spend" : "In a new period"}</dt>
      <dd>{units(cap[basis])}</dd>
      <dd>{inactive ? "Spending disabled" :
        cap.limits.filter(l => l[basis] === cap[basis]).map(l => labels[l.name]).join(" · ")}</dd>
    </div>)}
  </dl>;
}

function Result({ cap, payment }: { cap: PaymentCapacity; payment: Comparison }) {
  const blocked = cap.paused || cap.agent?.enabled === false;
  const status = blocked ? "Spending disabled" : payment.stored ? cap.agent ? "Within legacy bounds only" : "Fits both periods" :
    payment.reset ? "Fits only in a new period" : "Exceeds the limits";
  return <div className="capacity-result" data-state={payment.stored ? "fits" : payment.reset ? "conditional" : "blocked"}>
    <div className="split-title"><strong>{status}</strong><span>{payment.amount.toString()} MIST</span></div>
    {payment.gaps.map(gap => <p key={gap.name}>
      {labels[gap.name]} is short by {units(gap.shortBy)}{gap.shortBy === 1n && " (1 MIST)"}.
    </p>)}
    {payment.balanceAfter !== null && <dl className="compact-list">
      <div><dt>Balance after payment</dt><dd>{units(payment.balanceAfter)}</dd></div>
      {payment.storedAfter !== null && <div><dt>Allowance left in stored period</dt><dd>{units(payment.storedAfter)}</dd></div>}
      <div><dt>Allowance left in a new period</dt><dd>{units(payment.resetAfter!)}</dd></div>
    </dl>}
    {!payment.reset && !blocked && <small>A period reset alone cannot cover this amount.</small>}
  </div>;
}

function Estimate({ data }: { data: VaultObservations }) {
  const [executor, setExecutor] = useState<string | null>(null);
  const [value, setValue] = useState("");
  // Keep the visible result current without polling. Also sample the clock
  // immediately on each input or observation change between timer ticks.
  useNow(1000);
  const cap = paymentCapacity(data, executor, Date.now());
  const payment = cap.status === "measured" ? compareVaultPayment(cap, value) : null;
  const invalid = cap.status === "measured" && value.length > 0 && !payment;
  const grants = data.grants.list?.vaultId === data.vaultId ? data.grants.list.grants : undefined;
  const options = useMemo(() => grants?.map((g, index) =>
    <option key={g.agent} value={g.agent}>Agent {index + 1} · {shortAddress(g.agent, 4)} · {g.enabled ? "Enabled" : "Disabled"}</option>
  ), [grants]);
  return <div className="capacity-body">
    <p>Hypothetical upper bounds from the published vault fields. Recorded grant data alone cannot prove permission to execute or remaining agent capacity. Browser limits are separate.</p>
    <label className="field"><span>Vault payment path</span>
      <select value={executor ?? ""} onChange={e => setExecutor(e.target.value || null)}>
        <option value="">Owner withdrawal</option>
        {executor && !grants?.some(g => g.agent === executor) &&
          <option value={executor}>Previously selected agent</option>}
        {options}
      </select>
    </label>
    {executor ? <div>
      <div className="mono">{executor}</div>
      <small>Legacy estimate only. The local design also requires an unexpired proposal, a current grant revision, remaining agent allowance and owner execution.</small>
      {cap.status === "measured" && cap.agent && <small>Agent limit {units(BigInt(cap.agent.perTxCap))} per payment.
        The recorded daily cap of {units(BigInt(cap.agent.dailyCap))} is excluded here because spend and expiry metadata are unavailable.</small>}
    </div> : !grants?.length && <small>{grants ? "No grants were found for this vault." :
      "To compare an agent, use the Agent grants section below."}</small>}
    <label className="field"><span>Vault payment in SUI</span>
      <input type="text" inputMode="decimal" value={value} placeholder="Enter an amount" autoComplete="off"
        spellCheck={false} aria-invalid={invalid} aria-describedby={invalid ? "capacity-input-error" : undefined}
        onChange={e => setValue(e.target.value)}/>
    </label>
    {invalid && <small role="alert" id="capacity-input-error">Enter a positive decimal up to 18,446,744,073.709551615 SUI with at most nine decimal places.</small>}
    {cap.status === "unknown" ? <p className="notice" role="status">{cap.message}</p> : <>
      <div className="actions">
        <button type="button" className="text-action" disabled={cap.stored === 0n}
          onClick={() => setValue(sui(cap.stored))}>Use stored maximum</button>
        {cap.reset !== cap.stored && <button type="button" className="text-action"
          onClick={() => setValue(sui(cap.reset))}>Use reset maximum</button>}
        <button type="button" className="text-action" disabled={!payment || payment.amount === MAX_U64}
          onClick={() => payment && setValue(sui(payment.amount + 1n))}>Add 1 MIST</button>
      </div>
      <div role="status" aria-atomic="true">
        {cap.paused && <p className="capacity-stop">Vault paused. Neither payment path can spend.</p>}
        {cap.agent?.enabled === false && <p className="capacity-stop">This grant is disabled.</p>}
        {payment && <Result cap={cap} payment={payment}/>}
      </div>
      <div>
        <h3>{executor?"Legacy upper bound":"Maximum single payment"}</h3>
        <Ceilings cap={cap}/>
        <p>{units(cap.allowance)} of {units(cap.periodLimit)} remains against the stored spend counter.</p>
      </div>
      <p>The next successful spend at or after <time dateTime={new Date(cap.resetAt).toISOString()}>{stamp(cap.resetAt)}</time> starts
        a fresh 24 hours. {cap.elapsed ? "That time has passed on this device." : "That time is still ahead on this device."} Sui’s clock decides.</p>
      <small>Assumes no other activity. No account, proposal or gas check. No funds are reserved and nothing is submitted.</small>
    </>}
  </div>;
}

export function VaultCapacity(data: VaultObservations) {
  const [open, setOpen] = useState(false);
  return <details className="inset-details vault-capacity" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Rehearse a vault payment</summary>
    {open && <Estimate data={data}/>}
  </details>;
}
