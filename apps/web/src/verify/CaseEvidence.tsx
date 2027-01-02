import { useState } from "react";
import { Box, CheckCircle2, CircleAlert, Download, History, ShieldCheck, UserRoundCheck } from "lucide-react";
import type { ReviewCase, Snapshot } from "../../../../packages/policy/src/lifecycle.ts";
import type { PtbEffects } from "../../../../packages/policy/src/ptbTypes.ts";
import { formatAmount } from "../../../../packages/policy/src/amounts.ts";
import { LAB_ADDRESSES, type Intent } from "../../../../packages/policy/src/rulebook.ts";
import { reviewText, reviewFingerprint } from "../../../../packages/policy/src/reviewFile.ts";
import { questions, separateDisclosure } from "../../../../packages/policy/src/reviewAdvice.ts";
import type { VerificationService } from "./useVerification";
import { CopyText } from "../components/ui";
import { useCitadel } from "../lib/store";
import { phaseLabel, findingLabel } from "../world/reviewSignals";
import { TransactionGraph } from "./TransactionGraph";
import { Technical } from "./ByteInspector";
import { sui, when } from "./RuleEditor";
import { NETWORK_SHORT } from "../lib/sui";

export const displayAmount=(i:Intent)=>formatAmount(i.amount,i.asset)+" "+i.asset;
export const illustrative=(i:Intent)=>LAB_ADDRESSES.includes(i.sender)||LAB_ADDRESSES.includes(i.recipient);
export function Plan({intent:i,review:c}:{intent:Intent;review?:ReviewCase}){
  const t=c?.inspection;
  return <section className="vf-plan" aria-label="Payment comparison">
    <div className="vf-grid">
      <div><span className="micro">Planned transfer</span><strong>{displayAmount(i)}</strong></div>
      <div><span className="micro">Decoded payment</span><strong>{t?.amount && t.asset?formatAmount(t.amount,t.asset)+" "+t.asset:t?"Unresolved":c?.phase==="FAILED"?"Not built":"Awaiting build"}</strong></div>
    </div>
    <div className="vf-address"><b>From · {i.network}</b><CopyText text={i.sender}/></div>
    <div className="vf-address"><b>To{i.alias?" · "+i.alias:""}</b><CopyText text={i.recipient}/></div>
    {t&&<div className="vf-address">
      <b>Decoded recipient</b>{t.recipient?<CopyText text={t.recipient}/>:<small>No single resolved recipient.</small>}
      {t.sender!==i.sender&&<p className="alert-banner">Different sender · {t.sender??"Unresolved"}</p>}
      <p className={t.ok?"vf-clear":"vf-blocked"}>{t.ok?"Exact sender, recipient and amount match.":t.issues[0]?.message??"No exact match."}</p>
      <small>{t.commands.map(cmd=>cmd.kind).join(" → ")} · {t.moveCalls.length} Move calls</small>
      {t.digest&&<><b>Transaction digest</b><CopyText text={t.digest}/></>}
    </div>}
    {illustrative(i)&&<p className="notice">Reserved test address detected. Approval and signing are disabled.</p>}
    {c?.queue&&<p className="notice">Team approval · {c.queue.reviewers.join(", ")} · valid until {when(c.queue.expiresAt)}. The queue grants no wallet access.</p>}
  </section>;
}

export function Effects({fx,review:c}:{fx:PtbEffects;review:ReviewCase}){
  const simulated=fx.phase==="simulation";
  const sender=fx.balances.find(b=>b.address===c.intent.sender);
  const recipient=fx.balances.find(b=>b.address===c.intent.recipient);
  const label=simulated?NETWORK_SHORT+" simulation":"Checkpoint result";
  return <section className="vf-panel stack" aria-label={label}>
    <div className="split-title"><h2>{label}</h2>
      <span className={"pill "+(fx.ok?"pill-allowed":"pill-blocked")}>{fx.ok?"Matched":fx.verified&&fx.status==="failed"?"Failed":fx.verified?"Diverged":"Unverified"}</span></div>
    {!!fx.issues.length&&<div className="alert-banner">{fx.issues.map((i,k)=><p key={k}>{i.message}</p>)}</div>}
    <dl className="vf-facts">
      <div><dt>Sender change with fees</dt><dd>{sender?sui(sender.amount):"Unknown"}</dd></div>
      <div><dt>Recipient change</dt><dd>{recipient?sui(recipient.amount):fx.verified&&fx.status==="failed"?"No payment":"Unknown"}</dd></div>
      <div><dt>{simulated?"Estimated":"Final"} net fee</dt><dd>{fx.fee!==null?sui(fx.fee):"Unknown"}</dd></div>
      <div><dt>Gas budget</dt><dd>{c.inspection?.gasBudget?sui(c.inspection.gasBudget):"Unknown"}</dd></div>
      <div><dt>Object changes</dt><dd>{fx.objects.length}</dd></div>
      {fx.checkpoint&&<div><dt>Checkpoint</dt><dd>{fx.checkpoint}</dd></div>}
      {!simulated&&<div><dt>Matches dry run</dt><dd>{fx.matchesSimulation===null?"Unknown":fx.matchesSimulation?"Yes":"No"}</dd></div>}
    </dl>
    {fx.objects.length>0&&<details>
      <summary>Ownership and object versions</summary>
      {fx.objects.map((o,k)=><div className="vf-address" key={o.objectId+k}>
        <strong>{o.role} · {o.operation==="None"?"updated":o.operation}</strong>
        <CopyText text={o.objectId}/>
        <p>From {o.inputOwner??o.inputOwnerKind??"no prior owner"} · v{o.inputVersion??"—"}</p>
        <p>To {o.outputOwner??o.outputOwnerKind??"no new owner"} · v{o.outputVersion??"—"}</p>
      </div>)}
    </details>}
    {fx.gas&&<details><summary>Fee components in MIST</summary>
      <p>Computation {fx.gas.computationCost} + storage {fx.gas.storageCost} − rebate {fx.gas.storageRebate}. The nonrefundable storage fee of {fx.gas.nonRefundableStorageFee} is already reflected in that calculation.</p></details>}
    {fx.membership&&<details><summary>Checkpoint inclusion · {fx.membership.position+1} of {fx.membership.count}</summary>
      <div className="vf-address">
        <p>The transaction and effects appear together in the separately read {NETWORK_SHORT} checkpoint. The client checked the raw summary and contents against their digests. It relies on the fullnode for validator certification.</p>
        <strong>Checkpoint digest</strong><CopyText text={fx.membership.checkpointDigest}/>
        <strong>Contents digest · v{fx.membership.version}</strong><CopyText text={fx.membership.contentsDigest}/>
        <strong>Effects digest</strong><CopyText text={fx.membership.effectsDigest}/>
      </div>
    </details>}
    {simulated?<small>Simulated {c.simulatedAt?when(c.simulatedAt):"at an unknown time"}. The result can change before execution. A dry run cannot guarantee safety, success or final fees.</small>:
      fx.timestampMs&&<small>Observed checkpoint time · {when(fx.timestampMs)}</small>}
  </section>;
}

const decisions={ALLOW:"Within limits",DENY:"Denied",INSUFFICIENT_DATA:"Missing evidence",REQUIRE_HUMAN_APPROVAL:"Extra review required"};
export function RulingReport({review:c}:{review:ReviewCase}){
  const r=c.ruling;
  if(!r)return null;
  return <section className="vf-panel stack" aria-label="Rulebook findings">
    <div className="split-title"><h2><ShieldCheck/> Rulebook v{r.policyVersion}</h2><strong>{decisions[r.decision]}</strong></div>
    <p>{r.explanation}</p>
    {r.rules.filter(v=>v.mark==="fail"||v.mark==="missing").map(v=><p key={v.id} className={v.mark==="fail"?"alert-banner":"notice"}><b>{v.id}</b> · {v.detail}</p>)}
    <details><summary>All {r.rules.length} checks · {r.passed.length} passed</summary>
      {r.rules.map(v=><div className="vf-rule" key={v.id} data-mark={v.mark}>
        {v.mark==="pass"?<CheckCircle2/>:<CircleAlert/>}
        <div><strong>{v.id} · {v.mark}</strong><p>{v.detail}</p>
          {v.evidence.length>0&&<small className="vf-mono">{v.evidence.join(" · ")}</small>}</div></div>)}
      <small>Amounts in the evidence use base units. Times use milliseconds since the Unix epoch.</small>
    </details>
    <small>{when(r.at)} · A positive rulebook decision still requires human approval and separate wallet consent.</small>
  </section>;
}

export function Findings({review:c,local}:{review:ReviewCase;local:boolean}){
  const council=c.council;
  const exposure=council?.exposure;
  return <section className="vf-panel stack" aria-label="Specialist findings">
    <div className="split-title"><h2>Five specialists</h2>
      {local&&<a href="#citadel/tribunal" className="vf-link"><Box size={16}/> View in Citadel</a>}</div>
    {!council?<p>Findings appear after the analysis starts. Each specialist checks a different part of the request.</p>:<>
      <small>Deterministic, advisory checks. Only the rulebook and verified evidence can advance this request.</small>
      <div>{council.findings.map(f=><article className="vf-finding" key={f.role} data-finding={f.signal}>
        <span className={"agent-chip agent-"+f.role}>{f.role.slice(0,2)}</span>
        <div><div className="split-title"><strong>{f.title}</strong><b>{findingLabel[f.signal]}</b></div>
          <p>{f.summary}</p>
          <details><summary>{f.role} · Evidence</summary>{f.evidence.map((e,k)=><small className="vf-mono" key={k}>{e}</small>)}</details>
        </div>
      </article>)}</div>
      {council.disagreements.map((d,k)=><p className="notice" key={k}>{d}</p>)}
      {exposure&&c.intent.asset==="SUI"&&<dl className="vf-facts">
        <div><dt>Maximum debit</dt><dd>{exposure.maximumDebit?sui(exposure.maximumDebit):"Unknown"}</dd></div>
        <div><dt>Payment share of coin balance</dt><dd>{exposure.shareBps===null?"Unknown":(exposure.shareBps/100).toFixed(2)+"%"}</dd></div>
        <div><dt>Balance after maximum debit</dt><dd>{exposure.balanceAfterMax===null?"Unknown":sui(exposure.balanceAfterMax)}</dd></div>
      </dl>}
    </>}
    <small>Planning a sale? <a href="#risk">Check market depth and execution risk</a>.</small>
  </section>;
}

export function GraphEvidence({review:c}:{review:ReviewCase}){
  const [final,setFinal]=useState(!!c.finality);
  const motion=useCitadel(s=>s.motion);
  const report=c.inspection;
  if(!report?.decoded)return null;
  return <>
    {c.finality&&<div className="switches" aria-label="Compare effects">
      <button aria-pressed={!final} onClick={()=>setFinal(false)}>Simulation</button>
      <button aria-pressed={final} onClick={()=>setFinal(true)}>Final effects</button></div>}
    <TransactionGraph report={report} effects={final?c.finality:c.simulation} motion={motion}/>
    <Technical report={report}/>
  </>;
}

export function Advisory({service:s}:{service:VerificationService}){
  const [agreed,setAgreed]=useState(false);
  const [separate,setSeparate]=useState(false);
  const {selected:c,disclosure,advisory:a}=s.view!;
  if(!c || (!a&&!disclosure))return null;
  const target=a?.disclosure??(separate?separateDisclosure(disclosure!,c):disclosure!);
  const independent=!!target.separate;
  const pending=a?.status==="requested";
  return <section className="vf-panel stack" aria-label="Optional AI review">
    <div className="split-title"><h2>AI second opinion</h2><span className="micro">Advisory only</span></div>
    <p>{target.model} · {target.origin}</p>
    {!a&&<label className="field"><span>AI review format</span>
      <select value={separate?"separate":"combined"} disabled={!!s.busy} onChange={e=>{setSeparate(e.target.value==="separate");setAgreed(false);}}>
        <option value="combined">Combined · 1 request</option>
        <option value="separate">Separate specialists · up to 5 requests</option>
      </select>
    </label>}
    <small>{independent?
      "Each specialist sees only its own categories and rule labels. The same model gets a fresh context for each role. Each returns two questions.":
      "One model request prioritizes a question for each specialist."} No response can change a decision or act on a payment.</small>
    <details><summary>{a?"Authorized":"Preview"} evidence categories</summary>
      <pre>{JSON.stringify(target.separate??target.summary,null,2)}</pre></details>
    {a?<><small>Requested by {a.actor} · {when(a.requestedAt)} · revision {a.version}</small>
      {a.version!==c.version&&<p className="notice">This opinion concerns an earlier revision. Check the current evidence.</p>}
      {a.calls!==undefined&&<small>{a.calls} provider request{a.calls===1?"":"s"} · {independent?"Separate specialists":"Combined review"}</small>}
      {a.status==="reviewed"?<ol className="vf-timeline">{a.focus.map((f,index)=><li key={f.role}>
        <strong>{f.role} · {f.priority}</strong><p>{questions[f.topic]}</p><small>Evidence · {f.topic}</small>
        {a.followUps?.[index]&&<p className="vf-follow-up"><b>Also check</b> · {questions[a.followUps[index]!.topic]}</p>}
      </li>)}</ol>:<p className="notice">{pending?"Request recorded. No verified response yet.":a.status==="rejected"?
        "Discarded a response that failed the evidence checks.":a.status==="outdated"?
        "The review changed. The response was discarded.":"The provider could not return a usable response."} No automatic retry.</p>}
      </>:disclosure&&<>
      <p>Only the labels above and a fixed question list go to the provider. Addresses, amounts, instructions and wallet details stay private. Provider charges may apply.</p>
      <label className="consent"><input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>{independent?"Share these categories in up to five separate provider requests":"Share these categories once with this provider"}</label>
      <button className="btn" disabled={!agreed||s.stale||!!s.busy||s.expired||!window.isSecureContext}
        onClick={()=>void s.execute({action:"advice",id:c.id,version:c.version,consent:true,disclosure:target},independent?"Checking five separate specialist opinions":"Validating the provider’s priorities")}>
        Request AI second opinion</button>
    </>}
  </section>;
}

function exportRecord(c:ReviewCase,view:Snapshot){
  const text=reviewText(c,view);
  const url=URL.createObjectURL(new Blob([text],{type:"application/json"}));
  const a=document.createElement("a");
  a.href=url;a.download="citadel-review-"+c.id+".json";a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1500);
  return text;
}
export function Timeline({review:c,view}:{review:ReviewCase;view:Snapshot}){
  const [saved,setSaved]=useState<{id:string;version:number;hash:string;at:number}>();
  const [failure,setFailure]=useState("");
  async function save(){
    setFailure("");setSaved(undefined);
    let text;
    try{text=exportRecord(c,view);}
    catch{setFailure("Could not export this review. Refresh the journal before trying again.");return;}
    try{setSaved({id:c.id,version:c.version,hash:await reviewFingerprint(text),at:view.now});}
    catch{setFailure("File prepared. A secure browser context is required to compute the fingerprint.");}
  }
  return <section className="vf-panel stack" aria-label="Review timeline">
    <div className="split-title"><h2><History/> Audit trail</h2>
      <button className="btn btn-sm" onClick={()=>void save()}><Download/>Export private JSON</button></div>
    <small>Contains full addresses and policy evidence. Keep it private. No wallet credentials, signature or executable payload are included.</small>
    {failure&&<p className="alert-banner" role="alert">{failure}</p>}
    {saved?.id===c.id&&<div className="vf-address" role="status" aria-label="Export fingerprint">
      <strong>Export fingerprint · SHA-256</strong>
      <CopyText text={saved.hash}/>
      <small>Revision {saved.version} · {when(saved.at)}. Keep this value separately. Use Inspect bytes to compare the file later.</small>
    </div>}
    <ol className="vf-timeline">{c.timeline.map(e=><li key={e.version}>
      <div className="split-title"><strong>{phaseLabel[e.phase]} · {e.step}</strong><small>{when(e.at)}</small></div>
      <p>{e.message}</p><small>{e.actor} · revision {e.version} · rulebook v{e.policyVersion}</small>
    </li>)}</ol>
    {c.approval&&<p className="notice"><UserRoundCheck size={15}/> Approved by {c.approval.by} · {when(c.approval.at)} · {c.approval.digest}</p>}
    <details><summary>Technical evidence and journal head</summary>
      <p>The journal was checked against its stored head. A separate trusted copy is required to detect a complete database rollback.</p>
      <CopyText text={view.digestHead}/>
      <pre>{JSON.stringify(c,null,2)}</pre>
    </details>
  </section>;
}
