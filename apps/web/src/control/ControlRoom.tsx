import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight,
  Clock3, Download, History, LockKeyhole, LogOut, Plus, RefreshCw, Search, X,
} from "lucide-react";
import { formatAmount, toBaseUnits } from "../../../../packages/policy/src/amounts.ts";
import type { Action, Actor, ControlEvent, ControlSnapshot, Mandate, Payment, Role } from "../../../../packages/policy/src/mandate.ts";
import { reviewPayment } from "../lib/reviewLink";
import { Brand } from "../components/Brand";
import { downloadJson } from "../lib/planFile";
import { useControl } from "./useControl";
import { RegisterReview } from "./RegisterReview";
import { reconcileRegister, type RegisterReport, type RegisterRow } from "./register";
import "./control.css";

type Service = ReturnType<typeof useControl>;
type Session = { data: ControlSnapshot; control: Service };
const role: Record<Role, string> = { maker:"Maker", risk:"Risk", treasury:"Treasury", auditor:"Auditor" };
const status: Record<Payment["status"], string> = {
  pending:"Pending", approved:"Approved", withdrawn:"Withdrawn",
  rejected:"Rejected", expired:"Expired", invalidated:"Invalidated",
};
const eventName: Record<ControlEvent["action"], string> = {
  submit:"Submitted", approve:"Approved", reject:"Rejected", withdraw:"Withdrawn", expire:"Expired", invalidate:"Invalidated",
};
const active = (p: Payment) => p.status === "pending" || p.status === "approved";
const unsafeText = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const singleLine = "Use one line without control characters.";
const total = (list: Payment[]) => list.reduce((sum,p) => sum + BigInt(p.amount), 0n);
const available = (data: ControlSnapshot) => BigInt(data.mandate.limit) - BigInt(data.held);
const amount = (n: bigint | string) => {
  const [whole, decimals] = formatAmount(String(n), "SUI").split(".");
  return whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (decimals ? "." + decimals : "");
};
const date = (ms: number) => new Date(ms).toISOString().replace("T"," ").slice(0,19) + " UTC";
const duration = (ms: number) => ms % 3_600_000 === 0 ? ms / 3_600_000 + " h" :
  ms % 60_000 === 0 ? ms / 60_000 + " min" : ms / 1000 + " s";
const nameOf = (m: Mandate, p: Payment) => m.recipients.find(r => r.address === p.recipient)?.name ??
  p.recipient.slice(0,8) + "…" + p.recipient.slice(-6);
const nextRole = (p: Payment) => p.status === "pending" ? p.required[p.approvals.length] : undefined;
function reviewer(p: Payment, a: Actor) {
  return nextRole(p) === a.role && p.maker.id !== a.id && !p.approvals.some(person => person.id === a.id);
}
function mine(p: Payment, a: Actor) {
  return a.role === "maker" ? p.maker.id === a.id : reviewer(p,a);
}

function Operator({data, control}: Session) {
  const {actor, actors, mode} = data;
  return <div className="cr-operator">
    <span className="cr-monogram" aria-hidden="true">{actor.name.split(/\s+/).slice(0,2).map(s=>s[0]).join("")}</span>
    {mode === "practice" ? <label>
      <span>Practice actor</span>
      <select aria-label="Practice actor" value={actor.id} disabled={control.busy}
        onChange={e=>control.switchActor(e.target.value)}>
        {(actors ?? [actor]).map(a=><option key={a.id} value={a.id}>{a.name} · {role[a.role]}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden="true"/>
    </label> : <>
      <div><span>Team · {role[actor.role]}</span><b>{actor.name}</b></div>
      <button onClick={control.logout}><LogOut size={15}/> Sign out</button>
    </>}
  </div>;
}

function Reservations({data}: {data: ControlSnapshot}) {
  const {mandate, payments} = data;
  const pending = total(payments.filter(p=>p.status==="pending"));
  const approved = total(payments.filter(p=>p.status==="approved"));
  const width = (value: bigint) => String(Number(value)/Number(mandate.limit)*100)+"%";
  return <section className="cr-reservations" aria-label="Reservations">
    <div className="cr-available">
      <span>Available capacity</span>
      <strong>{amount(available(data))} <small>SUI</small></strong>
      <p>of {amount(mandate.limit)} SUI mandate</p>
    </div>
    <div className="cr-meter">
      <div><span>Reserved</span><strong>{amount(data.held)} SUI</strong></div>
      <div className="cr-track" aria-hidden="true">
        <i style={{width:width(pending)}}/><i style={{width:width(approved)}}/>
      </div>
      <div className="cr-key"><span>Pending <b>{amount(pending)}</b></span><span>Approved <b>{amount(approved)}</b></span></div>
    </div>
    <div className="cr-term">
      <span>Per request</span><strong>{amount(mandate.perRequest)} <small>SUI</small></strong>
      <p>Hold for {duration(mandate.ttlMs)}</p>
    </div>
    <div className="cr-term">
      <span>Dual review from</span><strong>{amount(mandate.dualAt)} <small>SUI</small></strong>
      <p>Across holds per recipient</p>
    </div>
  </section>;
}

function Status({p}: {p:Payment}) {
  return <span className="cr-status" data-state={p.status}>{status[p.status]}</span>;
}

function Decision({p, data, control, notify}: Session & {p: Payment; notify: (text: string)=>void}) {
  const [note,setNote] = useState("");
  const count = note.trim().length;
  const hint = useId();
  const {actor} = data;
  const withdraw = active(p) && actor.role==="maker" && p.maker.id===actor.id;
  const next = nextRole(p);
  if (!withdraw && !reviewer(p,actor)) {
    return <p className="cr-explain">
      {next ? "Waiting for an independent " + role[next] + " reviewer." : active(p) ?
        "Review complete. Capacity stays reserved until expiry or withdrawal." : "Request closed. Its capacity has been released."}
      {actor.role==="auditor" && " Auditors have read-only access."}
    </p>;
  }
  const invalidLine = unsafeText.test(note.trim());
  const invalid = count<5 || count>240 || invalidLine;
  const disabled = invalid || control.busy;
  async function decide(action: Action) {
    if (disabled) return;
    if (await control.execute({action, id:p.id, version:p.version, note:note.trim()})) {
      notify(p.reference+" · "+(action==="approve" ? role[actor.role]+" approval recorded" : eventName[action]));
    }
  }
  return <div className="cr-decision">
    <label><span>Decision note <small id={hint} className={note && invalid?"cr-error":""}>
      {invalidLine ? singleLine : (count ? count+" / 240 · " : "")+"5–240 characters"}
    </small></span>
      <textarea aria-label="Decision note" aria-describedby={hint} rows={2} value={note}
        aria-invalid={!!note && invalid} autoComplete="off" placeholder="Record your reason for the audit trail"
        onChange={e=>setNote(e.target.value)}/>
    </label>
    <div className="cr-actions">
      {withdraw ? <button disabled={disabled} className="cr-negative" onClick={()=>void decide("withdraw")}>Withdraw</button> : <>
        <button disabled={disabled} className="cr-positive" onClick={()=>void decide("approve")}><Check size={16}/> Approve</button>
        <button disabled={disabled} className="cr-negative" onClick={()=>void decide("reject")}><X size={15}/> Reject</button>
      </>}
      <small>{withdraw ? "Releases the hold" : role[actor.role]+" review"} · v{p.version}</small>
    </div>
  </div>;
}

function Timeline({p, events}: {p: Payment; events: ControlEvent[]}) {
  const rows = events.filter(e=>e.id===p.id).sort((a,b)=>b.seq-a.seq);
  return <div className="cr-timeline">
    <h3><History size={17}/> Activity</h3>
    {rows.length < p.version && <small>Some earlier events are outside this snapshot.</small>}
    <ol>{rows.map(e=><li key={e.seq}>
      <div><strong>{eventName[e.action]} · {e.actor.name}</strong><small>#{e.seq} · v{e.version}</small></div>
      <p>{e.note}</p>
      <small><time dateTime={new Date(e.at).toISOString()}>{date(e.at)}</time> · {amount(e.heldAfter)} SUI reserved in total</small>
    </li>)}</ol>
    <details>
      <summary>Request identifiers</summary>
      <p>Payment ID · {p.id}</p><p>Mandate · {p.policy}</p>
    </details>
  </div>;
}

type Finding = RegisterReport["rows"][number];
function RegisterCheck({finding}: {finding: Finding}) {
  if (!finding.issues.length) return <p className="cr-notice">Register matches this reference, recipient and amount.</p>;
  const {issues, expected} = finding;
  return <div className="cr-alert" role="alert">
    <b>Register exception</b>
    {issues.includes("duplicate") && <p>{expected.length} rows share this reference.</p>}
    {issues.includes("unlisted") && <p>This request is missing from the register.</p>}
    {issues.includes("amount") && <p>The amount differs from the register.</p>}
    {issues.includes("recipient") && <p>The recipient differs from the register.</p>}
    <p>Check the source records before approving.</p>
  </div>;
}

function Detail({data, control, p, notify, finding}: Session & {p: Payment; notify: (text:string)=>void; finding?:Finding}) {
  const next = nextRole(p);
  return <>
    <div className="cr-reference"><h2>{p.reference}</h2><Status p={p}/></div>
    <div className="cr-total">{amount(p.amount)} <small>SUI</small></div>
    <p className="cr-purpose">{p.purpose}</p>
    <dl className="cr-facts">
      <div><dt>Recipient</dt><dd><b>{nameOf(data.mandate,p)}</b><code dir="ltr">{p.recipient}</code></dd></div>
      <div><dt>Maker</dt><dd>{p.maker.name}</dd></div>
      <div><dt>{active(p)?"Hold expires":"Original expiry"}</dt><dd>{date(p.expiresAt)}</dd></div>
    </dl>
    <div className="cr-route">
      <div><h3>Approval progress</h3><span>{p.approvals.length} of {p.required.length}</span></div>
      {p.reviewBasis && <p className="cr-basis">
        Recipient holds at submission · <b>{amount(p.reviewBasis.recipientHeldBefore)} + {amount(p.amount)} = {amount(BigInt(p.reviewBasis.recipientHeldBefore)+BigInt(p.amount))} SUI</b>
        <br/>Dual review threshold · {amount(p.reviewBasis.dualAt)} SUI
      </p>}
      <ol>{p.required.map((r,i)=>{
        const approved = p.approvals[i];
        const current = next===r;
        return <li key={r} data-step={approved?"done":current?"next":"later"}>
          <span aria-hidden="true">{approved ? <Check size={14}/> : i+1}</span>
          <div><b>{role[r]}</b><small>{approved?.name ?? (current?"Next reviewer":active(p)?"Waiting":"Closed")}</small></div>
        </li>;
      })}</ol>
    </div>
    {finding && <RegisterCheck finding={finding}/>}
    {data.mode==="team" && data.actor.role==="maker" && p.maker.id===data.actor.id && p.status==="approved" &&
      <button className="btn btn-primary" disabled={control.busy} onClick={()=>reviewPayment(p.recipient,p.amount,p.reference,undefined,p.maker.id)}>Open verified review <ArrowRight size={16}/></button>}
    <Decision key={JSON.stringify([data.actor.id,p.id,p.version,p.policy])} data={data} p={p} control={control} notify={notify}/>
    <Timeline p={p} events={data.events}/>
  </>;
}

function NewPayment({data,control,close}: Session & {close:(reference?: string)=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reference,setReference] = useState("");
  const [purpose,setPurpose] = useState("");
  const [recipient,setRecipient] = useState("");
  const [value,setValue] = useState("");
  const {mandate, payments} = data;
  const ref = reference.trim();
  const reason = purpose.trim();
  const units = value.length <= 40 ? toBaseUnits(value,"SUI") : null;
  const n = BigInt(units ?? 0);
  const open = payments.filter(active);
  const exposure = total(open.filter(p=>p.recipient===recipient));
  const dual = exposure+n >= BigInt(mandate.dualAt);
  const validRecipient = mandate.recipients.some(r=>r.address===recipient);
  const refError = !/^[A-Z0-9][A-Z0-9/_-]{2,39}$/.test(ref) ?
    "Use 3–40 characters. Start with A–Z or 0–9. Slashes, dashes and underscores are allowed." :
    payments.some(p=>p.reference===ref) ? "This reference is already in the queue." : "";
  const amountError = !units || n<=0n ? "Enter a positive SUI amount with up to 9 decimal places." :
    n>BigInt(mandate.perRequest) ? "Above the per-request limit of "+amount(mandate.perRequest)+" SUI." :
    n>available(data) ? "Only "+amount(available(data))+" SUI of capacity remains." :
    open.some(p=>p.recipient===recipient && p.amount===units) ? "This amount is already reserved for this recipient." : "";
  const invalidLine = unsafeText.test(reason);
  const invalidPurpose = reason.length<5 || reason.length>160 || invalidLine;
  const disabled = !!refError || !!amountError || !validRecipient || invalidPurpose || control.busy;
  useEffect(()=>{
    const node = dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  return <dialog ref={dialog} className="cr-dialog" aria-label="New payment" onCancel={e=>{e.preventDefault();if(!control.busy)close();}}>
    <form onSubmit={async e=>{
      e.preventDefault();
      if (disabled || !units) return;
      if (await control.execute({action:"submit", reference:ref, amount:units, purpose:reason, recipient})) close(ref);
    }}>
      <div><div className="cr-eyebrow">Maker · {data.actor.name}</div><h2>New payment</h2></div>
      <label>Business reference
        <input aria-label="Business reference" autoFocus autoComplete="off" spellCheck={false} placeholder="OPS-1049"
          value={reference} aria-invalid={!!reference && !!refError} onChange={e=>setReference(e.target.value.toUpperCase())}/>
        {reference && refError && <small className="cr-error">{refError}</small>}
      </label>
      <label>Recipient
        <select aria-label="Recipient" value={recipient} onChange={e=>setRecipient(e.target.value)}>
          <option value="" disabled>Select an approved recipient</option>
          {mandate.recipients.map(r=><option key={r.address} value={r.address}>{r.name} · {r.address.slice(-8)}</option>)}
        </select>
        {validRecipient && <code dir="ltr">{recipient}</code>}
      </label>
      <label>Amount in SUI
        <input aria-label="Amount in SUI" inputMode="decimal" autoComplete="off" value={value} placeholder="0.00"
          onChange={e=>setValue(e.target.value)} aria-invalid={!!value && !!amountError}/>
        <small className={value && amountError?"cr-error":""}>{value && amountError ? amountError :
          amount(mandate.perRequest)+" SUI per request · "+amount(available(data))+" SUI available"}</small>
      </label>
      <label><span>Purpose <small id="cr-purpose-hint" className={purpose && invalidPurpose?"cr-error":""}>
        {invalidLine ? singleLine : reason.length+" / 160 · 5 minimum"}
      </small></span>
        <textarea aria-label="Purpose" aria-describedby="cr-purpose-hint" autoComplete="off" rows={2} placeholder="What is this payment for?"
          value={purpose} onChange={e=>setPurpose(e.target.value)} aria-invalid={!!purpose && invalidPurpose}/>
      </label>
      <section className="cr-preview" aria-label="Reservation preview" aria-live="polite">
        <h3>Reservation preview</h3>
        {validRecipient && !amountError ? <>
          <p>Recipient holds · {amount(exposure)} + {amount(n)} = <b>{amount(exposure+n)} SUI</b></p>
          <p>Capacity after request · <b>{amount(available(data)-n)} SUI</b></p>
          <p>Review · <b>{dual ? "Risk → Treasury" : "Treasury"}</b></p>
        </> : <p>Select a recipient and amount to preview the review path.</p>}
        <small>Reserves capacity for {duration(mandate.ttlMs)}. The service rechecks limits on submission. No funds move.</small>
      </section>
      {control.error && <p className="cr-error" role="alert">{control.error}</p>}
      <div className="cr-actions">
        <button type="button" disabled={control.busy} onClick={()=>close()}>Cancel</button>
        <button className="cr-primary" disabled={disabled} type="submit">Submit for review <ArrowRight size={15}/></button>
      </div>
    </form>
  </dialog>;
}

function Workbench({data,control}: Session) {
  const {payments, actor, mandate} = data;
  const [query,setQuery] = useState("");
  const [filter,setFilter] = useState("all");
  const [selected,setSelected] = useState(()=>(payments.find(p=>mine(p,actor)) ?? payments[0])?.reference);
  const [creating,setCreating] = useState(false);
  const [registerRows,setRegisterRows] = useState<RegisterRow[] | null>(null);
  const report = useMemo(()=>registerRows && reconcileRegister(registerRows,data), [registerRows,data]);
  const [notice,setNotice] = useState<{text:string; id?:string; version?:number}>();
  const queue = useRef<HTMLElement>(null);
  const detail = useRef<HTMLElement>(null);
  const search = query.trim().toLowerCase();
  const matches = payments.filter(p=>(filter==="all" || (filter==="mine"?mine(p,actor):p.status===filter)) &&
    [p.reference,nameOf(mandate,p),p.maker.name,p.recipient,p.purpose,p.id].some(v=>v.toLowerCase().includes(search)));
  const p = payments.find(row=>row.reference===selected);
  const current = useRef(p);
  useEffect(()=>{
    if (current.current && current.current.id===p?.id && current.current.version!==p.version) {
      setNotice(last=>last?.id===p.id && last.version===p.version ? last :
        {text:p.reference+" changed to v"+p.version+". Check the latest activity before continuing."});
    }
    current.current=p;
  },[p]);
  const clear = ()=>{setQuery(""); setFilter("all");};
  function choose(reference: string) {
    setSelected(reference);
    setNotice(undefined);
    detail.current?.focus({preventScroll:true});
    detail.current?.scrollIntoView({block:window.matchMedia("(max-width: 900px)").matches?"start":"nearest"});
  }
  function back() {
    const node = queue.current?.querySelector<HTMLElement>("[aria-pressed=true]") ?? queue.current;
    node?.focus({preventScroll:true});
    node?.scrollIntoView({block:"nearest"});
  }
  return <>
    <Reservations data={data}/>
    <RegisterReview data={data} report={report} onRows={setRegisterRows} onOpen={choose}/>
    <div className="cr-workbench">
      <section className="cr-queue cr-card" ref={queue} aria-label="Payment queue" tabIndex={-1}>
        <div className="cr-queue-head">
          <div><h2>Payment queue</h2><span aria-live="polite">{matches.length} of {payments.length}</span></div>
          {actor.role==="maker" && <button className="cr-primary" disabled={control.busy}
            onClick={()=>setCreating(true)}><Plus size={16}/> New payment</button>}
        </div>
        <div className="cr-filters">
          <label><Search size={16} aria-hidden="true"/>
            <input type="search" aria-label="Search payments" autoComplete="off" placeholder="Search payments" value={query} onChange={e=>setQuery(e.target.value)}/>
          </label>
          <select aria-label="Payment status" value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="all">All statuses</option>
            {actor.role!=="auditor" && <option value="mine">{actor.role==="maker"?"My requests":"My reviews"}</option>}
            {Object.entries(status).map(([value,text])=><option key={value} value={value}>{text}</option>)}
          </select>
        </div>
        <div className="cr-columns" aria-hidden="true"><span>Reference / Payee</span><span>Amount · SUI</span><span>Status</span></div>
        <div className="cr-rows">
          {matches.map(row=>{
            const next = nextRole(row);
            return <button className="cr-row" key={row.id} aria-pressed={row.id===p?.id}
              aria-label={"Open "+row.reference} aria-describedby={"cr-row-"+row.id} disabled={control.busy}
              onClick={()=>choose(row.reference)}>
              <span id={"cr-row-"+row.id}>
                <span><b>{row.reference}</b><small>{nameOf(mandate,row)}</small></span>
                <strong>{amount(row.amount)}<small>SUI</small></strong>
                <span><Status p={row}/>{next && <small>{role[next]} next</small>}</span>
              </span>
              <ChevronRight size={16} aria-hidden="true"/>
            </button>;
          })}
          {!matches.length && <div className="cr-empty">
            <h3>{payments.length?"No matching payments":"No payments yet"}</h3>
            {payments.length ? <button onClick={clear}>Clear filters</button> : <p>A maker can submit a request for review.</p>}
          </div>}
        </div>
        <div className="cr-tail">
          <small>Active requests and the latest 500 entries. Approved requests keep their reservations until expiry or withdrawal.</small>
          <details>
            <summary>Mandate · {mandate.version}</summary>
            <p>Every payment needs Treasury review. If the recipient’s total active holds reach {amount(mandate.dualAt)} SUI, Risk reviews the new request first.</p>
            {mandate.recipients.map(r=><div key={r.address}><b>{r.name}</b><code dir="ltr">{r.address}</code></div>)}
          </details>
        </div>
      </section>
      <section className="cr-card cr-detail" aria-label="Payment details" ref={detail} tabIndex={-1}>
        <button className="cr-back" onClick={back}><ArrowLeft size={14}/> Back to queue</button>
        {control.error && !creating && <p className="cr-alert" role="alert">{control.error}</p>}
        {notice && <p className="cr-notice" role="status">{notice.text}</p>}
        {p ? <>
          {!matches.includes(p) && <button className="cr-outside" onClick={clear}>Outside current filters · Show in queue</button>}
          <Detail p={p} data={data} control={control}
            finding={report?.rows.find(row=>row.payment?.id===p.id)}
            notify={text=>setNotice({text,id:p.id,version:p.version+1})}/>
        </> : <div className="cr-empty">
          <h3>{selected?"Payment unavailable":"Select a payment"}</h3>
          <p>Open a payment in the queue to inspect its approvals and history.</p>
        </div>}
      </section>
    </div>
    {creating && actor.role==="maker" && <NewPayment key={mandate.version} data={data} control={control} close={reference=>{
      setCreating(false);
      if(reference) {clear();choose(reference);setNotice({text:reference+" submitted for review."});}
    }}/>}
  </>;
}

function Access({control}: {control:Service}) {
  const secret = useRef<HTMLInputElement>(null);
  return <section className="cr-card cr-access">
    <LockKeyhole size={25}/>
    {control.needsKey ? <form onSubmit={e=>{
      e.preventDefault();
      const field = secret.current;
      if (!field?.value.trim() || control.busy) return;
      control.login(field.value.trim());
      field.value="";
    }}>
      <h2>Team sign in</h2>
      <p>Use your operator token. It stays in memory for this session.</p>
      <label>Operator token<input ref={secret} type="password" required autoComplete="off" spellCheck={false}/></label>
      <button className="cr-primary" disabled={control.busy}>Sign in <ArrowRight size={16}/></button>
    </form> : <h2>{control.busy?"Loading reservations…":"Control service unavailable"}</h2>}
    {control.error && <p className="cr-alert" role="alert">{control.error}</p>}
    {control.legacyApi && window.location.hostname === "127.0.0.1" && window.location.port === "5173" &&
      <a href="http://127.0.0.1:5175/#control" rel="noreferrer">Open the separate practice preview on port 5175</a>}
    <a href="#home">Return home</a>
  </section>;
}

export function ControlRoom() {
  const control = useControl();
  const {data,busy} = control;
  return <div className="cr-screen">
    <header className="cr-header">
      <div className="cr-frame">
        <a href="#home" aria-label="Home"><Brand/></a>
        <nav aria-label="Citadel workspaces">
          <a href="#control" aria-current="page">Approval queue</a>
          <a href="#ops/gate">Transfer lab</a><a href="#risk">Execution desk</a>
        </nav>
        <div className="cr-secure"><LockKeyhole size={14}/> No signing</div>
      </div>
    </header>
    <main className="cr-main">
      <div className="cr-frame">
        <div className="cr-heading">
          <div>
            <div className="cr-eyebrow"><i className="stripes"/> {data?.mode==="practice"?"Practice · Role exercise":"Payment review"}</div>
            <h1>Approval queue</h1>
            <p>{data?.mode==="practice"?"Switch roles to rehearse a review. ":""}Submission reserves capacity. Approval cannot authorize a transfer.</p>
          </div>
          {data && <Operator data={data} control={control}/>}
        </div>
        <div className="cr-tools">
          <span><Clock3 size={14}/>{data?"Snapshot · "+date(data.now):"Local control service"}</span>
          <div className="cr-actions">
            <button onClick={control.refresh} disabled={busy}><RefreshCw size={14}/> Refresh</button>
            {data && <button onClick={()=>downloadJson("citadel-control.json",data)} disabled={busy}
              title="Private JSON including addresses and decision notes"><Download size={15}/> Export snapshot</button>}
          </div>
        </div>
        {data ? <Workbench key={data.actor.id} data={data} control={control}/> : <Access control={control}/>}
        {data && <footer className="cr-footer"><LockKeyhole size={14}/> Keep snapshots private. The JSON file includes recipient addresses, names and decision notes.</footer>}
      </div>
    </main>
  </div>;
}
