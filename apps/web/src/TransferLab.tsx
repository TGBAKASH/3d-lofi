import { WindowChart, verdict } from './WindowChart';
import { useEffect, useRef, useState } from 'react';
import { formatAmount } from '../../../packages/policy/src/amounts.ts';
import { forecast } from '../../../packages/policy/src/forecast.ts';
import { SAFE_ADDRESS, useCitadel, type AgentId } from './lib/store';

const sui=(n:bigint|string)=>formatAmount(String(n),'SUI');
const hour=3600000;
export function TransferLab({agent,close}:{agent:AgentId;close:()=>void}){
  const {policy,spendHistory,replayLog}=useCitadel();
  const dialog=useRef<HTMLDialogElement>(null);
  const approved=policy.allowedRecipients[0]??SAFE_ADDRESS;
  const [recipient,setRecipient]=useState(approved);
  const [amount,setAmount]=useState('0.75');
  const [sample,setSample]=useState(true);
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>{clearInterval(timer);node.close();};
  },[]);
  const history=sample?[
    {asset:'SUI',amount:'800000000',at:now-22*hour,proposalId:'sample-a'},
    {asset:'SUI',amount:'650000000',at:now-16*hour,proposalId:'sample-b'},
  ]:spendHistory;
  let result, error;
  try{
    result=forecast({policy,agent,amount,recipient,spendHistory:history,replayLog:sample?[]:replayLog,now});
  }catch(e){error=String(e instanceof Error?e.message:e);}
  const first=result?.changes.find(c=>c.decision==='ALLOWED'||c.decision==='NEEDS_HUMAN_APPROVAL');
  const when=(at:number)=>at===now?'Now':sample&&Number.isInteger((at-now)/hour)?'+'+((at-now)/hour)+'h':new Date(at).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit',second:'2-digit'});
  return <dialog ref={dialog} className="transfer" aria-label="Transfer lab" onCancel={close} onClick={e=>{if(e.target===dialog.current)close();}}>
    <article>
      <button className="dismiss" aria-label="Close lab" onClick={close}>×</button>
      <div className="instrument"><i/> {agent} / SUI TESTNET</div>
      <h2>Transfer lab</h2>
      <p>Find the first time a transfer fits your rolling 24-hour limits. This local forecast skips network simulation and never signs.</p>
      <div className="switches">{['Sample history','This browser'].map((name,i)=><button key={name} aria-pressed={sample===(i===0)} onClick={()=>setSample(!i)}>{name}</button>)}</div>
      <label>Amount in SUI<input inputMode="decimal" maxLength={32} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
      <div className="limits">Per transfer {sui(policy.maxPerTx.SUI??'0')} · Daily {sui(policy.dailyMax.SUI??'0')} · Approval from {sui(policy.humanApprovalAbove.SUI??'0')}</div>
      <label>Recipient<input spellCheck={false} value={recipient} onChange={e=>setRecipient(e.target.value)}/></label>
      <div className="shortcuts"><button onClick={()=>setRecipient(approved)}>Treasury</button><button onClick={()=>setRecipient('0x'+'de'.repeat(32))}>Test another address</button></div>
      <div>
        {error && <p role="alert">{error}</p>}
        {result && <>
          <h3 aria-live="polite">{first?first.at===now?verdict(first.decision):'First opening '+when(first.at):'Blocked throughout the next 24h'}</h3>
          <p>{sui(result.current.spent)} SUI spent in {sample?'the sample':'this browser’s history'} over the last 24h. Forecast assumes no further spending or policy changes.</p>
          <WindowChart data={result}/>
          <details className="windows"><summary>All changes over 24 hours</summary>
          <table><thead><tr><th>Time</th><th>SUI left</th><th>Policy</th></tr></thead><tbody>
            {result.changes.map(c=><tr key={c.at===now?"current":c.at}><td>{when(c.at)}</td><td>{sui(c.left)}</td><td data-status={c.decision}>{verdict(c.decision)}</td></tr>)}
          </tbody></table></details>
          {result.current.failures.map(f=><details key={f.id}><summary>{f.title}</summary>{f.detail} (Amounts in MIST)</details>)}
        </>}
      </div>
    </article>
  </dialog>;
}
