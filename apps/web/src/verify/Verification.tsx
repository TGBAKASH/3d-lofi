import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, BookOpenCheck, ChevronRight, Clock3, FileClock, Fingerprint, LockKeyhole,
  Pause, Play, Plus, RefreshCw, ScanSearch, ShieldCheck, Wallet,
} from "lucide-react";
import { understand } from "../../../../packages/policy/src/rulebook.ts";
import { terminal, type ReviewCase, type Snapshot } from "../../../../packages/policy/src/lifecycle.ts";
import { shortAddress } from "../../../../packages/policy/src/canonical.ts";
import { useCitadel } from "../lib/store";
import { ACTIVE_NETWORK, NETWORK_LABEL, NETWORK_SHORT } from "../lib/sui";
import { proposedReview } from "../lib/reviewLink";
import { Brand } from "../components/Brand";
import { CopyText, Pending } from "../components/ui";
import { WalletButton } from "../components/WalletButton";
import { phaseLabel } from "../world/reviewSignals";
import { BudgetSummary, RuleEditor, sui, when } from "./RuleEditor";
import { ByteInspector } from "./ByteInspector";
import { Advisory, displayAmount, Effects, Findings, GraphEvidence, illustrative, Plan, RulingReport, Timeline } from "./CaseEvidence";
import { useVerification, type VerificationService } from "./useVerification";
import "./verification.css";

const tabs=[
  ["review","Review",ShieldCheck],["bytes","Inspect bytes",ScanSearch],["rules","Rulebook",BookOpenCheck],["audit","Audit",FileClock],
] as const;
type Tab=typeof tabs[number][0];
type Props={service:VerificationService;go:(tab:Tab)=>void};
function Status({phase}:{phase:ReviewCase["phase"]}){
  return <span className="vf-status" data-phase={phase}>{phaseLabel[phase]}</span>;
}
function Login({service:s}:{service:VerificationService}){
  const ref=useRef<HTMLInputElement>(null);
  return <form className="vf-panel stack vf-login" onSubmit={e=>{
    e.preventDefault();
    if(ref.current){const value=ref.current.value.trim();ref.current.value="";s.login(value);}
  }}>
    <h2><LockKeyhole/> Team access</h2>
    <p>Sign in to the review service with your operator token. Leaving this workspace clears the session.</p>
    <label className="field"><span>Operator token</span>
      <input type="password" maxLength={64} ref={ref} autoComplete="off" required spellCheck={false} placeholder="Team token only"/></label>
    <button className="btn btn-primary" disabled={!!s.busy}>Open team journal <ArrowRight/></button>
    <small>Never enter recovery words or a private key here. You can inspect unsigned transaction bytes without signing in.</small>
  </form>;
}

function ServiceHealth({view:v,stale}:{view:Snapshot;stale:boolean}){
  const h=v.health;
  return <section className="vf-panel stack vf-service" aria-label="System health">
    <h3><Activity/> System health</h3>
    <dl className="vf-facts">
      <div><dt>Journal integrity</dt><dd>{stale?"Refresh needed":"Verified"}</dd></div>
      <div><dt>{NETWORK_LABEL} provider</dt><dd>{stale?"Unknown":h.chain==="unchecked"?"Not checked":h.chain==="current"?"Recent read":h.chain==="stale"?"Stale":"Unavailable"}</dd></div>
      <div><dt>Rulebook</dt><dd>v{v.policy.version} · {v.policy.paused?"Paused":v.now<v.policy.validFrom?"Scheduled":v.now>=v.policy.expiresAt?"Expired":"Active"}</dd></div>
    </dl>
    <small>{h.observedAt?"Last successful provider read · "+when(h.observedAt):"Network checks run only when required for a payment."}</small>
    <small>{v.mode==="local"?"Local service · Anyone with trusted access to this computer can edit this rulebook. Its shared limits are separate from browser rehearsals.":"Team service · Only the original maker can advance an approved queue payment."}</small>
  </section>;
}
function Start({service:s,go}:Props){
  const walletAddress=useCitadel(st=>st.walletAddress);
  const seed=proposedReview();
  const v=s.view!;
  const [instruction,setInstruction]=useState(seed?.instruction??"");
  const [sender,setSender]=useState(seed?.sender??walletAddress??"");
  const [reference,setReference]=useState(seed?.reference??"");
  const [attempt,setAttempt]=useState(false);
  const [retry]=useState(()=>new Map<string,string>());
  const plan=understand(instruction,sender.trim().toLowerCase(),reference,v.policy);
  const ready="intent" in plan;
  const showHelp=attempt||!!(instruction&&sender&&reference);
  const team=v.mode==="team";
  const canCreate=v.actor.role==="maker";
  const disabled=!!s.busy||s.stale||!canCreate;
  async function create(e:FormEvent){
    e.preventDefault();setAttempt(true);
    if(!ready||disabled)return;
    const text=JSON.stringify([v.policy.version,plan.instruction,plan.intent.sender,reference]);
    const key=retry.get(text)??crypto.randomUUID();
    retry.set(text,key);
    await s.execute({action:"create",sender:plan.intent.sender,key,instruction:plan.instruction,policy:v.policy.version,reference},"Recording the payment plan");
  }
  return <div className="vf-columns">
    <div className="stack">
      <form className="vf-panel stack" onSubmit={create} aria-label="New transfer" noValidate>
        <div className="split-title"><h2>Plan a payment</h2><span className="micro">{NETWORK_LABEL}</span></div>
        <p>Enter a single transfer. Check the plan here before saving it to the journal.</p>
        {team&&<p className="notice">{canCreate?"Use the exact reference, amount and recipient from a payment you initiated and the team approved.":"This role can inspect records. Only a maker may start a payment."} <a href="#control">Approval queue</a></p>}
        <fieldset disabled={!canCreate||!!s.busy} className="stack">
          <label className="field"><span>Payment instruction</span>
            <textarea value={instruction} autoComplete="off" spellCheck={false} rows={2}
              placeholder="Send <amount> SUI to <recipient or 0x…>" onChange={e=>setInstruction(e.target.value)}/></label>
          <small>Use a directory name or exact Sui address. Leave out private keys, recovery phrases and personal notes.</small>
          <div className="field">
            <div className="split-title"><label htmlFor="vf-sender">Public sender address</label>
              {walletAddress&&<button type="button" className="text-action" onClick={()=>setSender(walletAddress)}>Use connected account</button>}</div>
            <input id="vf-sender" value={sender} onChange={e=>setSender(e.target.value)} placeholder="0x… · full Sui address" autoComplete="off" spellCheck={false}/>
          </div>
          <label className="field"><span>Payment reference</span>
            <input value={reference} onChange={e=>setReference(e.target.value.replace(/[a-z]/g,n=>n.toUpperCase()))} autoComplete="off" spellCheck={false} placeholder="REF-001"/></label>
          <small>Use a unique reference for this payment. An existing reference cannot be spent twice.</small>
        </fieldset>
        {!ready&&showHelp&&<p className="notice" role="alert">{plan.clarification}</p>}
        {ready&&<Plan intent={plan.intent}/>}
        <div className="split-title"><button type="submit" className="btn btn-primary" disabled={disabled}>Create draft <ArrowRight/></button>
          <button type="button" className="text-action" onClick={()=>go("rules")}>Manage recipient permissions <ChevronRight size={15}/></button></div>
        <small>Creating a draft saves the instruction and addresses. On-chain checks run in the next step. A matching wallet is required only for signing.</small>
      </form>
      <button className="vf-inspect-link" onClick={()=>go("bytes")}><ScanSearch/>
        <span>Explore the 3D transaction inspector<small>Decode raw Base64 BCS transaction bytes or verify a private review JSON export.</small></span><ArrowUpRight/></button>
    </div>
    <aside className="stack">
      <BudgetSummary budget={v.budget} policy={v.policy}/>
      <ServiceHealth view={v} stale={s.stale}/>
    </aside>
  </div>;
}

function Approval({service:s,review:c}:{service:VerificationService;review:ReviewCase}){
  const v=s.view!;
  const [agreed,setAgreed]=useState(false);
  const [extra,setExtra]=useState(false);
  const [send,setSend]=useState(false);
  const walletAddress=useCitadel(st=>st.walletAddress);
  const pause=useCitadel(st=>st.policy.paused);
  const issue=useCitadel(st=>st.storageError);
  const pending=useCitadel(st=>st.walletPending);
  const mine=v.actor.id===c.actor&&v.actor.role==="maker";
  const digest=c.inspection?.digest;
  const current={id:c.id,version:c.version};
  const blocked=!!s.busy||s.stale;
  const stale=s.expired||c.policyVersion!==v.policy.version;
  const canAct=mine&&!blocked&&!stale&&!pause&&!issue&&!v.policy.paused&&!pending;
  const eligible=!illustrative(c.intent);
  const canWallet=canAct&&eligible&&walletAddress===c.intent.sender;
  const left=Math.max(0,Math.ceil((c.expiresAt-s.clock)/1000));
  const active=!terminal(c.phase);
  const waiting=c.hold==="pending";
  const approve=c.phase==="AWAITING_APPROVAL"&&digest&&mine&&eligible;
  const threshold=c.ruling?.extraApproval;
  return <section className="vf-panel stack vf-approval" aria-label="Review controls" tabIndex={-1}>
    <div className="split-title">
      <h2>{active?"Next step":"Review closed"}</h2>
      {active&&<span className="vf-left" data-urgent={left<=30}><Clock3 size={15}/>{left>0?left+"s left":"Time elapsed"}</span>}
    </div>
    {active&&<small>Review ends {when(c.expiresAt)} · {c.hold==="held"?"Principal reserved":waiting?"Wallet hold retained":"No reservation"}</small>}
    {active&&stale&&<p className="alert-banner">This review expired or the policy changed. Refresh to check the current record.</p>}
    {active&&!mine&&<p className="notice">Only {c.actor} can advance this payment.</p>}
    {active&&mine&&(pause||issue)&&<p className="notice">{issue??"Transfers are paused in this browser."} <a href="#ops/treasury">Check local settings</a></p>}
    {c.phase==="DRAFT"&&mine&&<>
      <p>Check the addresses above. The service will inspect the exact transaction, reserve eligible principal and simulate it on {NETWORK_SHORT}.</p>
      <button className="btn btn-primary" disabled={blocked||stale} onClick={()=>void s.execute({action:"check",...current},"Inspecting the payment and running a "+NETWORK_SHORT+" simulation")}>
        <ShieldCheck/> Inspect and simulate</button></>}
    {["ANALYSING","POLICY_CHECK","SIMULATING"].includes(c.phase)&&<p>Checks are in progress. Refresh to read the latest journal entry.</p>}
    {approve&&<>
      <label className="consent"><input type="checkbox" checked={agreed} disabled={!canAct} onChange={e=>setAgreed(e.target.checked)}/>
        I checked the sender, full recipient address, amount, gas cap and simulation for this digest.</label>
      {threshold&&<label className="consent"><input type="checkbox" checked={extra} disabled={!canAct} onChange={e=>setExtra(e.target.checked)}/>
        I accept the combined recipient exposure at or above {sui(v.policy.approvalAt)}.</label>}
      <button className="btn btn-primary" disabled={!canAct||!agreed||!!threshold&&!extra} onClick={()=>void s.execute({
        action:"approve",...current,digest,reviewed:true,extra,
      },"Recording your approval")}><Fingerprint/>Approve exact payment</button>
      <small>Approval records consent to these bytes. The wallet prompt is a separate step.</small></>}
    {c.phase==="APPROVED"&&mine&&!waiting&&<>
      <p>Compare the wallet’s independent preview with this digest and the full addresses before signing. Decline if anything differs.</p>
      {walletAddress!==c.intent.sender&&<p className="notice">Connect the sender’s {NETWORK_SHORT} wallet to continue.</p>}
      <button className="btn btn-primary" disabled={!canWallet} onClick={()=>void s.wallet(c)}><Wallet/>Review and sign in wallet</button>
      <small>The wallet keeps your key. Citadel checks the returned signature and holds it in memory until you separately choose to submit. Leaving the page discards it.</small></>}
    {c.phase==="SIGNED"&&s.signatureReady&&mine&&<>
      <label className="consent"><input type="checkbox" checked={send} onChange={e=>setSend(e.target.checked)} disabled={!canWallet}/>
        Submit this signed {displayAmount(c.intent)} payment once on {NETWORK_LABEL}. Execution may spend gas.</label>
      <button className="btn btn-primary" disabled={!canWallet||!send} onClick={()=>void s.submit(c)}>Submit signed transaction <ArrowRight/></button></>}
    {waiting&&<>
      <p className="notice">{c.declinedAt?"Your wallet declined. Further submission is blocked. ":c.phase==="SIGNED"&&!s.signatureReady?"The signature is unavailable in this tab. ":""}Wallet handoff recorded. No repeat submission. The hold remains until the checkpoint or expired coin references resolve it.</p>
      {v.actor.role!=="auditor"&&<button className="btn" disabled={blocked} onClick={()=>void s.execute({action:"reconcile",...current},"Checking the exact digest on "+NETWORK_SHORT)}><RefreshCw/>Check checkpoint</button>}</>}
    {active&&mine&&!waiting&&<button className="btn btn-sm" disabled={blocked} onClick={()=>void s.execute({action:"cancel",...current},"Cancelling this review")}>Cancel review</button>}
    {!active&&<button className="btn" disabled={blocked} onClick={()=>s.newReview()}><Plus/>Start another payment</button>}
  </section>;
}

function Current({service:s}:Props){
  const v=s.view!,c=v.selected!;
  const bad=c.phase==="FAILED"||c.finality?.ok===false||c.simulation?.ok===false;
  return <div className="stack">
    <section className="vf-panel vf-summary stack" aria-label="Selected payment">
      <div className="split-title"><h2>{c.intent.reference}</h2>{c.declinedAt&&c.hold==="pending"?<span className="vf-status">Wallet declined</span>:<Status phase={c.phase}/>}</div>
      <p className={bad?"alert-banner":c.phase==="CONFIRMED"?"info-banner":"notice"} role="status">{c.reason}</p>
      <div className="split-title"><small>Operator {c.actor} · v{c.policyVersion} · {when(c.createdAt)}</small>
        {v.mode==="local"&&<a href="#citadel/tribunal" className="vf-link">See the guardians <ArrowUpRight size={15}/></a>}</div>
      {!terminal(c.phase)&&<button className="btn btn-sm vf-jump" onClick={()=>{
        const panel=document.querySelector<HTMLElement>(".vf-approval");
        panel?.focus({preventScroll:true});panel?.scrollIntoView({block:"start"});
      }}><Clock3 size={15}/>Review controls · {Math.max(0,Math.ceil((c.expiresAt-s.clock)/1000))}s left</button>}
    </section>
    <div className="vf-columns">
      <div className="stack">
        <section className="vf-panel stack"><h2>Instruction and transaction</h2><p className="vf-quote">{c.instruction}</p><Plan intent={c.intent} review={c}/>
          {c.observation&&<details><summary>Network and balance evidence</summary>
            <p>{NETWORK_SHORT} · Epoch {c.observation.epoch} · Checkpoint {c.observation.checkpoint}</p>
            <p>Checkpoint time · {when(c.observation.checkpointAt)}</p>
            <p>Owned SUI coin balance · {sui(c.observation.balance)} at {when(c.observation.observedAt)}</p>
            <p>Reference gas price · {c.observation.referenceGasPrice} MIST</p><CopyText text={c.observation.chainId}/>
          </details>}
        </section>
        {c.finality&&<Effects fx={c.finality} review={c}/>}
        {c.simulation&&<Effects fx={c.simulation} review={c}/>}
        <RulingReport review={c}/>
        <Findings review={c} local={v.mode==="local"}/>
        <Advisory key={JSON.stringify([c.id,c.version,v.disclosure])} service={s}/>
      </div>
      <aside className="stack">
        <Approval key={c.id+"-"+c.version} service={s} review={c}/>
        <BudgetSummary policy={v.policy} budget={v.budget}/>
        <ServiceHealth view={v} stale={s.stale}/>
      </aside>
    </div>
    <GraphEvidence review={c} key={c.id+"-"+!!c.finality}/>
    <Timeline review={c} view={v}/>
  </div>;
}

function Audit({service:s,go}:Props){
  const v=s.view!;
  const [filter,setFilter]=useState("");
  const [active,setActive]=useState(false);
  const rows=v.cases.filter(c=>(!active||!terminal(c.phase))&&[c.intent.reference,c.intent.recipient,c.intent.sender,c.id,c.actor,c.phase].some(
    field=>field.toLowerCase().includes(filter.trim().toLowerCase())));
  const show=async(id:string)=>{
    if(await s.execute({action:"select",id},"Opening verified evidence"))go("review");
  };
  return <div className="vf-columns"><section className="vf-panel stack">
    <div className="split-title"><h2>Review journal</h2><span className="micro">{rows.length} visible</span></div>
    <p>Open a payment to inspect its timeline, policy and effects. The latest 120 records and all active reviews are listed here.</p>
    <input type="search" aria-label="Filter reviews" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Reference, address, operator or status"/>
    <label className="consent"><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/>Only outstanding requests</label>
    {!rows.length&&<div className="empty">{v.cases.length?"No matching reviews.":"No reviews have been recorded."}</div>}
    <div>{rows.map(c=><button className="vf-record" key={c.id} disabled={!!s.busy} onClick={()=>void show(c.id)}>
      <div><strong>{c.intent.reference}</strong> · {displayAmount(c.intent)}<small>{shortAddress(c.intent.recipient)} · {when(c.updatedAt)}</small></div>
      <Status phase={c.phase}/><ChevronRight size={17}/>
    </button>)}</div>
    <details><summary>Find an older review by ID</summary>
      <form className="vf-inline" onSubmit={e=>{
        e.preventDefault();const id=new FormData(e.currentTarget).get("id");
        if(typeof id==="string")void show(id.trim());
      }}><input aria-label="Review ID" name="id" required pattern="[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}"/>
        <button className="btn" disabled={!!s.busy}>Open</button></form></details>
    <small>Current journal head</small><CopyText text={v.digestHead}/>
  </section><aside className="stack"><BudgetSummary budget={v.budget} policy={v.policy}/><ServiceHealth view={v} stale={s.stale}/></aside></div>;
}

export function Verification(){
  const s=useVerification();
  const [tab,setTab]=useState<Tab>(()=>tabs.find(([key])=>location.hash==="#verify/"+key)?.[0]??"review");
  const {view:v,busy,problem}=s;
  const main=useRef<HTMLElement>(null);
  const motion=useCitadel(st=>st.motion);
  const setMotion=useCitadel(st=>st.setMotion);
  const currentId=tab==="review"?v?.selected?.id:null;
  useLayoutEffect(()=>{main.current?.scrollTo({top:0});},[tab,currentId]);
  const go=(next:Tab)=>{setTab(next);if(location.hash!=="#verify")history.replaceState(null,"","#verify");};
  return <main className="vf" data-motion={motion} ref={main} aria-label="Verified transfers">
    <header className="vf-head"><div className="vf-inner">
      <a href="#home" aria-label="Home"><Brand/></a>
      <nav aria-label="Workspaces"><a href="#ops/gate">Operations</a><a href="#citadel/tribunal">3D Citadel</a><a href="#risk">Sale Desk</a><a href="#control">Approval queue</a></nav>
      <div className="actions">
        <button className="icon-button" onClick={()=>setMotion(!motion)} aria-label={motion?"Pause motion":"Resume motion"}>{motion?<Pause/>:<Play/>}</button>
        <WalletButton/>
      </div>
    </div></header>
    <div className="vf-inner vf-main stack">
      <div className="split-title vf-title">
        <div><span className="micro"><i className="stripes"/> {NETWORK_LABEL} · {v?.mode==="team"?v.actor.name+" / "+v.actor.role:v?.mode==="local"?"Local journal":"Review service"}</span>
          <h1>Verified transfers</h1></div>
        <div className="actions">
          {!!v?.selected&&<button className="btn" disabled={!!busy||s.signatureReady} onClick={()=>{s.newReview();go("review");}}><Plus/>New review</button>}
          {!s.locked&&<button className="btn" disabled={!!busy} onClick={()=>void s.refresh()}><RefreshCw/>Refresh</button>}
          {v?.mode==="team"&&<button className="btn" onClick={s.logout}>Sign out</button>}
        </div>
      </div>
      <nav aria-label="Review workspace" className="vf-tabs">
        {tabs.map(([key,label,Icon])=><button key={key} aria-current={tab===key?"page":undefined}
          onClick={()=>go(key)} disabled={s.signatureReady&&key!=="review"}><Icon/>{label}</button>)}
      </nav>
      {v?.policy.paused&&<p className="alert-banner">Emergency pause is active. The service has stopped new approvals and submissions.</p>}
      {busy&&<div className="vf-busy"><Pending>{busy}</Pending></div>}
      {problem&&<div className="alert-banner" role="alert">{problem}{s.stale&&!s.locked&&<p>Refresh the journal to recover the latest verified state.</p>}</div>}
      {s.signatureReady&&<p className="notice">This signature exists only in this tab. Leaving this page discards the signature and keeps the budget hold.</p>}
      <div key={tab} className="vf-content">
        {tab==="bytes"?<ByteInspector/>:s.locked?<Login service={s}/>:v?
          tab==="rules"?<RuleEditor service={s} key={v.policy.version}/>:tab==="audit"?<Audit service={s} go={go}/>:
          v.selected?<Current service={s} go={go}/>:<Start service={s} go={go}/>:!busy&&
          <p className="notice">The journal is unavailable. Unsigned bytes can still be inspected in this browser.</p>}
      </div>
    </div>
  </main>;
}
