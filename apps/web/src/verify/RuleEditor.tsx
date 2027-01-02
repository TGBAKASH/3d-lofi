import { useState, type FormEvent } from "react";
import { Clock3, Pause, Play, Plus, Save, Trash2 } from "lucide-react";
import { formatAmount, toBaseUnits } from "../../../../packages/policy/src/amounts.ts";
import { fullAddress, mist, validRules, type Rulebook, type Budget } from "../../../../packages/policy/src/rulebook.ts";
import { normalizeSuiAddress, isValidSuiAddress } from "../../../../packages/policy/src/canonical.ts";
import { CopyText } from "../components/ui";
import { NETWORK_SHORT } from "../lib/sui";
import type { VerificationService } from "./useVerification";
export const sui=(n:string)=>formatAmount(n,"SUI")+" SUI";
export const when=(ms:number)=>new Date(ms).toISOString().slice(0,19).replace("T"," ")+" UTC";
const coinFields={
  perTransfer:"Per payment",daily:"Daily cap · UTC",rolling:"Rolling cap",approvalAt:"Extra acknowledgment from",gasCap:"Maximum gas budget",
};
const timeFields={rollingMs:"Rolling period",frequencyMs:"Frequency period",duplicateMs:"Duplicate protection"};
const amountKeys=Object.keys(coinFields) as (keyof typeof coinFields)[];
const periodKeys=Object.keys(timeFields) as (keyof typeof timeFields)[];
const validNumber=(value:string)=>/^[1-9]\d{0,9}$/.test(value);
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,23);
const toMs=(s:string)=>new Date(s+"Z").getTime();
function permitted(value:string) {
  const a=value.trim();
  return isValidSuiAddress(a)?normalizeSuiAddress(a):"";
}
export function BudgetSummary({budget,policy}:{budget:Budget;policy:Rulebook}){
  return <section className="vf-meter" aria-label="Available spending">
    <div className="split-title"><span className="micro">Available before gas</span><span className="vf-mono">v{policy.version}</span></div>
    <div className="vf-number">{formatAmount(budget.available,"SUI")} <span>SUI</span></div>
    {(["daily","rolling","frequency"] as const).map((key,index)=>{
      const l=budget[key];
      const n=(v:string)=>String(Math.min(100,Number(BigInt(v)*10000n/BigInt(l.cap))/100))+"%";
      return <div className="vf-bar" key={key}>
        <div><span>{["UTC day",String(policy.rollingMs/3600000)+"h rolling","Requests"][index]}</span>
          <b>{key==="frequency"?l.available+" / "+l.cap:formatAmount(l.available,"SUI")+" / "+formatAmount(l.cap,"SUI")}</b>
        </div>
        <div className="vf-track"><i style={{width:n(l.settled)}}/><i style={{width:n(l.held)}}/><i style={{width:n(l.pending)}}/></div>
      </div>;
    })}
    <div className="vf-legend"><span>Settled</span><span>Reserved</span><span>Pending</span></div>
    <dl className="vf-facts">
      <div><dt>Single payment</dt><dd>{sui(policy.perTransfer)}</dd></div>
      <div><dt>Reserved</dt><dd>{sui(budget.reserved)}</dd></div>
      <div><dt>Wallet pending</dt><dd>{sui(budget.pending)}</dd></div>
    </dl>
    <small>Principal only. Unresolved wallet requests stay reserved across resets.</small>
    <details><summary>Window details</summary>
      <p>UTC day resets at {when(budget.utcReset)}. The rolling period counts the previous {policy.rollingMs/1000} seconds.</p>
      <p>{sui(budget.daily.settled)} settled today · {sui(budget.rolling.settled)} settled in the rolling window.</p>
      <p>Up to {policy.maxCount} requests every {policy.frequencyMs/1000} seconds.</p>
      {budget.rolling.nextRelease && <p>Next scheduled rolling release at {when(budget.rolling.nextRelease)}, assuming existing holds expire unchanged.</p>}
    </details>
  </section>;
}
export function RuleEditor({service}:{service:VerificationService}){
  const {view,busy,execute,stale}=service;
  const {policy:p,history,actor,mode}=view!;
  const editable=mode==="local" || actor.role==="treasury";
  const [draft,setDraft]=useState(()=>structuredClone(p));
  const [values,setValues]=useState<Record<string,string>>(()=>Object.fromEntries([
    ...amountKeys.map(k=>[k,formatAmount(p[k],"SUI")]),
    ...periodKeys.map(k=>[k,String(p[k]/1000)]),["maxCount",String(p.maxCount)],
  ]));
  const [entry,setEntry]=useState({name:"",address:"",from:iso(p.validFrom),until:iso(p.expiresAt)});
  const [blocked,setBlocked]=useState("");
  const [error,setError]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  function update(fields:Partial<Rulebook>){setDraft({...draft,...fields});setConfirmed(false);setError("");}
  function field(key:string,value:string){setValues({...values,[key]:value});setError("");setConfirmed(false);}
  function add(){
    const address=permitted(entry.address);
    const next={...draft,recipients:[...draft.recipients,{address,name:entry.name.trim(),from:toMs(entry.from),until:toMs(entry.until)}]};
    if(!validRules(next))return setError("Check the name, permission times and address. Names and addresses must be unique. Use simple names without instructions.");
    update(next);setEntry({...entry,name:"",address:""});
  }
  function deny(){
    const address=permitted(blocked);
    if(!fullAddress(address)||draft.denied.includes(address))return setError("Enter a new, nonzero Sui address to restrict.");
    update({denied:[...draft.denied,address]});setBlocked("");
  }
  async function save(e:FormEvent){
    e.preventDefault();
    if(!editable || !confirmed || busy || stale)return;
    if(entry.address||entry.name||blocked)return setError("Add or clear the unsaved address before publishing.");
    const next={...draft,version:p.version+1};
    for(const k of amountKeys){
      const n=toBaseUnits(values[k]!,"SUI");
      if(!mist(n))return setError("Enter a positive SUI amount with at most nine fractional digits for "+coinFields[k]+".");
      next[k]=n;
    }
    for(const k of periodKeys){
      if(!validNumber(values[k]!))return setError("Use positive whole seconds for each period.");
      next[k]=Number(values[k])*1000;
    }
    next.maxCount=Number(values.maxCount);
    if(!validNumber(values.maxCount!) || !validRules(next))return setError("Use 1–10,000 requests per period, periods of 1 second to 31 days, and valid UTC dates.");
    await execute({action:"rules",version:p.version,policy:next},"Saving rulebook and invalidating old reviews");
  }
  const pause=()=>execute({action:"rules",version:p.version,policy:{...p,version:p.version+1,paused:!p.paused}},"Changing transfer pause");
  const times=(label:string,ms:number,onChange:(n:number)=>void)=><label className="field"><span>{label} · UTC</span>
    <input type="datetime-local" step=".001" value={Number.isFinite(ms)?iso(ms):""} onChange={e=>onChange(toMs(e.target.value))}/></label>;
  return <div className="vf-columns">
    <form className="stack" onSubmit={save}>
      <section className="vf-panel stack">
        <div className="split-title"><h2>Rulebook v{p.version}</h2><button type="button" disabled={!editable||!!busy||stale}
          className={"btn "+(p.paused?"btn-primary":"btn-danger")} onClick={()=>void pause()}>
          {p.paused?<Play/>:<Pause/>}{p.paused?"Resume payments":"Emergency pause"}</button></div>
        <p>{p.paused?"The service is paused.":"Applies to verified transfers through this service."} A pause immediately invalidates unsigned reviews. Wallet handoffs keep their holds. Publishing or pausing clears unsaved edits.</p>
        {!editable&&<p className="notice">Only Treasury may revise this team’s rulebook.</p>}
        <fieldset disabled={!editable||!!busy} className="vf-grid">
          {amountKeys.map(k=><label className="field" key={k}><span>{coinFields[k]} · SUI</span>
            <input inputMode="decimal" value={values[k]} onChange={e=>field(k,e.target.value)}/></label>)}
          <label className="field"><span>Requests per period</span>
            <input inputMode="numeric" value={values.maxCount} onChange={e=>field("maxCount",e.target.value)}/></label>
          {periodKeys.map(k=><label className="field" key={k}><span>{timeFields[k]} · seconds</span>
            <input inputMode="numeric" value={values[k]} onChange={e=>field(k,e.target.value)}/></label>)}
        </fieldset>
        <fieldset disabled={!editable||!!busy} className="vf-grid">
          {times("Effective from",draft.validFrom,n=>update({validFrom:n}))}
          {times("Expires",draft.expiresAt,n=>update({expiresAt:n}))}
        </fieldset>
        <div className="vf-scope"><span>{NETWORK_SHORT}</span><span>Native SUI</span><span>Direct transfer</span><span>No Move calls</span></div>
        <small>Only these operations can reach signing. Setting a higher limit never enables a package or another network.</small>
      </section>
      <section className="vf-panel stack">
        <h2>Recipient permissions</h2>
        {draft.recipients.map((r,k)=><div key={r.address} className="vf-address">
          <div className="split-title"><strong>{r.name}</strong>
            <button type="button" disabled={!editable||!!busy} className="text-action" aria-label={"Remove "+r.name}
              onClick={()=>update({recipients:draft.recipients.filter((_,j)=>j!==k)})}><Trash2 size={15}/> Remove</button></div>
          <CopyText text={r.address}/>
          <small>{draft.denied.includes(r.address)?"Restricted · ":r.from>service.clock?"Not active yet · ":r.until<=service.clock?"Expired · ":""}
            {when(r.from)} to {when(r.until)}</small>
        </div>)}
        {!draft.recipients.length&&<p className="notice">No addresses are permitted.</p>}
        {editable && <fieldset className="stack" disabled={!!busy}>
          <label className="field"><span>Recipient name</span><input value={entry.name} autoComplete="off" maxLength={64} onChange={e=>setEntry({...entry,name:e.target.value})}/></label>
          <label className="field"><span>New recipient address</span><input value={entry.address} autoComplete="off" placeholder="0x…" spellCheck={false} onChange={e=>setEntry({...entry,address:e.target.value})}/></label>
          <div className="vf-grid">
            {times("Permission starts",toMs(entry.from),n=>setEntry({...entry,from:Number.isFinite(n)?iso(n):""}))}
            {times("Permission ends",toMs(entry.until),n=>setEntry({...entry,until:Number.isFinite(n)?iso(n):""}))}
          </div>
          <button type="button" className="btn" onClick={add}><Plus/>Add permission</button>
        </fieldset>}
        <h3>Restricted addresses</h3>
        <small>A restriction takes priority over any permission and applies to both sender and recipient.</small>
        {draft.denied.map(a=><div key={a} className="vf-address"><CopyText text={a}/><button type="button" className="text-action"
          disabled={!editable||!!busy} onClick={()=>update({denied:draft.denied.filter(v=>v!==a)})}>Remove restriction</button></div>)}
        {editable&&<div className="vf-inline"><input aria-label="Restricted address" placeholder="0x…" spellCheck={false} value={blocked} onChange={e=>setBlocked(e.target.value)}/>
          <button className="btn" type="button" onClick={deny}>Restrict</button></div>}
      </section>
      {editable&&<section className="vf-panel stack">
        {error&&<p role="alert" className="alert-banner">{error}</p>}
        <label className="consent"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
          I checked these limits and full addresses. Publishing v{p.version+1} expires outstanding unsigned reviews.</label>
        <button className="btn btn-primary" disabled={!confirmed||!!busy||stale}><Save/>Publish rulebook v{p.version+1}</button>
      </section>}
    </form>
    <div className="stack">
      <BudgetSummary budget={view!.budget} policy={p}/>
      <div className="vf-panel"><h3><Clock3 size={16}/> Revision history</h3>
        {history.map(r=><details key={r.policy.version}><summary>v{r.policy.version} · {r.by} · {r.policy.paused?"Paused":"Published"}</summary>
          <small>{when(r.at)}</small><pre>{JSON.stringify(r.policy,null,2)}</pre></details>)}
        <small>Latest 50 revisions. Older rulebooks remain in the journal.</small>
      </div>
    </div>
  </div>;
}
