import { useRef, useState } from "react";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase58, toBase64 } from "@mysten/sui/utils";
import { ScanSearch } from "lucide-react";
import { inspectPtb, PTB_MAX_BYTES, type PtbReport } from "../../../../packages/policy/src/ptb.ts";
import { checkReviewText, MAX_REVIEW_FILE, reviewFingerprint, type ReviewCheck } from "../../../../packages/policy/src/reviewFile.ts";
import { phaseLabel } from "../world/reviewSignals";
import { LAB_ADDRESSES, fullAddress, mist } from "../../../../packages/policy/src/rulebook.ts";
import { toBaseUnits } from "../../../../packages/policy/src/amounts.ts";
import { TransactionGraph } from "./TransactionGraph";
import { useCitadel } from "../lib/store";
import { CopyText } from "../components/ui";
import { sui } from "./RuleEditor";

export function Technical({report:r}:{report:PtbReport}){
  return <details className="vf-panel vf-details"><summary>Decoded transaction · {r.byteLength} bytes</summary>
    {r.digest&&<><span className="micro">Digest</span><CopyText text={r.digest}/></>}
    <p>Sender · {r.sender??"Unresolved"}</p><p>Gas owner · {r.gasOwner??"Unresolved"}</p>
    <p>Gas price · {r.gasPrice??"Unknown"} MIST · Gas budget {r.gasBudget?sui(r.gasBudget):"unavailable"}</p>
    <p>Expiration · {r.expiration?.kind??"Unknown"} {r.expiration?.maxEpoch}</p>
    <p>{r.inputs.length} inputs · {r.commands.length} commands · {r.moveCalls.length} Move calls · {r.gasPayments.length} gas coins</p>
    {r.commands.map(c=><div className="vf-address" key={c.index}><b>{c.index+1}. {c.kind}</b><p>{c.summary}</p>
      <small>{c.arguments.map(a=>a.role+" ← "+a.source+(a.result===null?"":"["+a.result+"]")).join(" · ")}</small></div>)}
    {r.moveCalls.map(c=><p key={c.index}>{c.target}</p>)}
    <pre>{JSON.stringify({inputs:r.inputs,gas:r.gasPayments,packages:r.packages,transfers:r.transfers},null,2)}</pre>
  </details>;
}
const exampleSender="0x"+"12".repeat(32);
function ReviewFileInspector(){
  const motion=useCitadel(s=>s.motion);
  const [error,setError]=useState("");
  const [record,setRecord]=useState<{result:ReviewCheck;hash:string}>();
  const [fingerprint,setFingerprint]=useState("");
  const ticket=useRef(0);
  const input=useRef<HTMLInputElement>(null);
  function clear(){
    ticket.current++;setError("");setRecord(undefined);setFingerprint("");
    if(input.current)input.current.value="";
  }
  async function choose(file?:File){
    const number=++ticket.current;
    setError("");setRecord(undefined);
    if(!file)return;
    if(!file.size||file.size>MAX_REVIEW_FILE){
      setError("Choose a nonempty private review JSON file up to 2 MiB.");return;
    }
    let text;
    try{text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());}
    catch{if(ticket.current===number)setError("Could not read the original JSON. Use a UTF-8 file.");return;}
    if(number!==ticket.current)return;
    try{
      const result=checkReviewText(text);
      const hash=await reviewFingerprint(text).catch(()=>"");
      if(ticket.current===number)setRecord({result,hash});
    }catch(e){if(ticket.current===number)setError(e instanceof Error?e.message:"Could not inspect this file.");}
  }
  const r=record?.result;
  const pin=fingerprint.trim().toLowerCase();
  const failed=record&&!!pin&&pin!==record.hash;
  return <div className="stack">
    <section className="vf-panel stack" aria-label="Check a private export">
      <div className="split-title"><h2>Check a private export</h2><span className="micro">This tab only</span></div>
      <p>Rebuild a direct SUI payment from the original review JSON. Compare its instruction, digest, recorded fees and ownership. The file stays in this tab and cannot start a payment.</p>
      <div className="vf-grid">
        <label className="field"><span>Private review JSON · up to 2 MiB</span>
          <input ref={input} type="file" accept=".json,application/json" onChange={e=>void choose(e.target.files?.[0])}/></label>
        <label className="field"><span>Saved SHA-256 fingerprint (optional)</span>
          <input autoComplete="off" spellCheck={false} placeholder="64 characters saved separately at export" value={fingerprint}
            maxLength={128} onChange={e=>setFingerprint(e.target.value)}/></label>
      </div>
      {error&&<p role="alert" className="alert-banner">{error}</p>}
      {record&&<div className="vf-address">
        <strong>File fingerprint · SHA-256</strong>
        {record.hash?<CopyText text={record.hash}/>:<p className="notice">A secure browser context is required to compare fingerprints.</p>}
        {failed?<p className="alert-banner" role="alert">The saved fingerprint does not match. Check the original file and its source.</p>:
          pin?<p className="vf-clear" role="status">Matches the saved fingerprint.</p>:
            <p className="notice">No saved fingerprint supplied. File origin is unverified.</p>}
      </div>}
      {r&&!failed&&<>
        <div className="split-title"><h3>Recorded review · {phaseLabel[r.phase]}</h3><small>Revision {r.version} · Rulebook v{r.policyVersion}</small></div>
        <p>Instruction and phase sequence agree with the file. {r.report?"The rebuilt transaction matches the recorded digest.":"No transaction was recorded."}</p>
        {r.report&&<>
          <div className="vf-address"><b>{sui(r.report.amount!)} · Sui Testnet</b>
            <p>Sender</p><CopyText text={r.report.sender!}/><p>Recipient</p><CopyText text={r.report.recipient!}/>
            <p>Rebuilt transaction digest</p><CopyText text={r.report.digest!}/></div>
          <dl className="vf-facts">
            <div><dt>Dry run arithmetic and ownership</dt><dd>{r.simulation}</dd></div>
            <div><dt>Checkpoint arithmetic and ownership</dt><dd>{r.finality}</dd></div>
          </dl>
        </>}
        <small>These local checks cannot authenticate the reviewer, spending history, policy or chain evidence. Use the original journal for a full policy replay. Recheck finality with the provider.</small>
      </>}
      {(record||error||fingerprint)&&<div className="actions"><button className="btn" onClick={clear}>Clear private file</button></div>}
    </section>
    {r?.report&&!failed&&<><TransactionGraph report={r.report} motion={motion}/><Technical report={r.report}/></>}
  </div>;
}

export function ByteInspector(){
  const [file,setFile]=useState(false);
  return <div className="stack">
    <div className="switches" role="group" aria-label="Inspection source">
      <button aria-pressed={!file} onClick={()=>setFile(false)}>Unsigned bytes</button>
      <button aria-pressed={file} onClick={()=>setFile(true)}>Private review file</button>
    </div>
    {file?<ReviewFileInspector/>:<UnsignedInspector/>}
  </div>;
}

function UnsignedInspector(){
  const motion=useCitadel(s=>s.motion);
  const [data,setData]=useState("");
  const [sample,setSample]=useState(false);
  const [error,setError]=useState("");
  const [result,setResult]=useState<PtbReport>();
  const [sender,setSender]=useState("");
  const [recipient,setRecipient]=useState("");
  const [amount,setAmount]=useState("");
  const clear=()=>{setError("");setResult(undefined);};
  function decode(value:string,from:string,to:string,units:string){
    clear();
    try{
      const text=value.trim();
      if(!text || text.length>4*Math.ceil(PTB_MAX_BYTES/3))throw Error();
      const bytes=fromBase64(text);
      if(toBase64(bytes)!==text || bytes.byteLength>PTB_MAX_BYTES)throw Error();
      const mistValue=toBaseUnits(units,"SUI");
      if((from||to||units) && (!fullAddress(from)||!fullAddress(to)||!mist(mistValue)))
        return setError("Enter all three comparison fields with complete lowercase addresses and an exact SUI amount, or leave all three blank.");
      setResult(inspectPtb(bytes,from?{sender:from,recipient:to,amount:mistValue!,asset:"SUI",network:"testnet",decimals:9}:undefined));
    }catch{setError("Paste one complete Base64 TransactionData value up to 128 KiB.");}
  }
  async function example(changed:boolean){
    const tx=new Transaction();tx.setSender(exampleSender);tx.setExpiration({Epoch:"1"});
    tx.setGasPayment([{objectId:"0x44",digest:toBase58(new Uint8Array(32).fill(7)),version:"1"}]);
    tx.setGasBudget(10000000);tx.setGasPrice(1000);
    const [part]=tx.splitCoins(tx.gas,["250000000"]);
    tx.transferObjects([part!],LAB_ADDRESSES[changed?1:0]!);
    const raw=toBase64(await tx.build());
    setData(raw);setSender(exampleSender);setRecipient(LAB_ADDRESSES[0]!);setAmount("0.25");setSample(true);
    decode(raw,exampleSender,LAB_ADDRESSES[0]!,"0.25");
  }
  return <div className="stack">
    <section className="vf-panel stack">
      <div className="split-title"><h2>Inspect transaction bytes</h2><span className="micro">Private · This tab only</span></div>
      <p>Decode a complete Sui programmable transaction block (PTB) locally. Compare the actual outputs with a separate instruction. This tool cannot sign, submit or grant approval.</p>
      <div className="actions"><button className="btn" onClick={()=>void example(false)}>Load matching example</button>
        <button className="btn" onClick={()=>void example(true)}>Try a changed recipient</button></div>
      {sample&&<p className="notice">Illustrative unsigned bytes · Fictional gas references and addresses. No network observation.</p>}
      <label className="field"><span>Unsigned transaction · Base64 BCS</span>
        <textarea className="mono" autoComplete="off" spellCheck={false} rows={3} value={data} maxLength={180000}
          placeholder="Paste unsigned bytes only. Never enter wallet credentials." onChange={e=>{clear();setSample(false);setData(e.target.value);}}/></label>
      <div className="vf-grid"><label className="field"><span>Expected sender</span><input spellCheck={false} value={sender} onChange={e=>{clear();setSender(e.target.value);}}/></label>
        <label className="field"><span>Expected recipient</span><input spellCheck={false} value={recipient} onChange={e=>{clear();setRecipient(e.target.value);}}/></label></div>
      <div className="vf-inline"><input aria-label="Expected amount in SUI" placeholder="Expected amount in SUI" inputMode="decimal" value={amount}
        onChange={e=>{clear();setAmount(e.target.value);}}/><button className="btn btn-primary" disabled={!data.trim()} onClick={()=>decode(data,sender,recipient,amount)}><ScanSearch/>Inspect bytes</button></div>
      {error&&<p className="alert-banner" role="alert">{error}</p>}
      {result&&<div className={result.ok?"info-banner":"alert-banner"} role="status">
        <b>{result.ok?"Commands match the supplied instruction":"Transaction cannot be approved"}</b>
        {result.ok?<p>Chain, epoch, funding, limits and simulation are unverified.</p>:result.issues.slice(0,8).map((i,k)=><p key={k}>{i.message}</p>)}
      </div>}
    </section>
    {result?.decoded&&<><TransactionGraph report={result} motion={motion}/><Technical report={result}/></>}
  </div>;
}
