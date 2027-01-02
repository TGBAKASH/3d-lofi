import { useEffect, useRef, useState } from "react";
import { CircleCheck, RefreshCw, Search } from "lucide-react";
import { DAY, formatAmount } from "../../../../packages/policy/src/index.ts";
import { readTransferReceipt } from "../lib/chain";
import { receiptTarget, reconciliationIssue } from "../lib/receiptHistory";
import { useCitadel, type EvidenceRecord } from "../lib/store";
import type { NodeReceipt, ReceiptProblem, ReceiptRead } from "../lib/transferReceipt";
import { Address, Pending } from "./ui";
import { NETWORK_LABEL, NETWORK_SHORT } from "../lib/sui";
import "../testnet-receipt.css";

const explanations: Record<ReceiptProblem, string> = {
  incomplete: NETWORK_SHORT + " returned an incomplete receipt. The effects, fee, time and checkpoint are all required.",
  different: "The returned transaction did not match the reviewed digest, sender, commands or amount.",
  balances: "The balance changes and network fee do not match this direct payment.",
  missing: "This node has no matching receipt yet. It can take time to index a transaction.",
  unavailable: "The " + NETWORK_SHORT + " node did not return a usable response. Check your connection and try the lookup again.",
};
const money = (mist: string) => formatAmount(mist, "SUI") + " SUI";
const when = (ms: number) => new Date(ms).toLocaleString(undefined, {
  dateStyle: "medium", timeStyle: "long",
});

function Observed({ read, record }: { read: NodeReceipt; record: EvidenceRecord }) {
  const state = useCitadel();
  const paid = read.status === "success";
  const localSuccess = record.kind === "execution";
  const inconsistent = (localSuccess && !paid) || ((record.walletFailed || record.nodeRead?.status === "failed") && paid);
  const previous = record.nodeRead;
  const changed = previous && (previous.checkpoint !== read.checkpoint || previous.timestampMs !== read.timestampMs ||
    previous.status !== read.status || previous.fee !== read.fee);
  const now = Date.now();
  const expired = read.timestampMs <= now - DAY;
  const issue = reconciliationIssue(state, record, read, now);
  const [saveProblem, setSaveProblem] = useState(false);
  function save() {
    const latest = useCitadel.getState();
    if (latest.district !== "archive" || latest.selectedEvidence !== record.id || latest.home ||
        latest.archiveEvents || latest.desk || document.hidden || !latest.saveReceipt(record, read)) {
      setSaveProblem(true);
    }
  }
  return <>
    <strong className="receipt-conclusion" data-paid={paid} role="status">
      {paid ? NETWORK_SHORT + " confirms the payment" : NETWORK_SHORT + " reports a failed transfer"}
    </strong>
    <p>{paid ? "The transaction, effects and balance changes match the reviewed payment." :
      "The payment failed. Only the sender’s network cost changed the balance."}</p>
    <dl className="receipt-values">
      <div><dt>Recipient received</dt><dd>{paid ? money(read.amount) : "0 SUI"}</dd></div>
      <div><dt>{read.fee.startsWith("-") ? "Net storage credit" : "Net fee"}</dt><dd>{money(read.fee.replace(/^-/, ""))}</dd></div>
      <div><dt>Sender change</dt><dd>{BigInt(read.senderChange) > 0n ? "+" : ""}{money(read.senderChange)}</dd></div>
      <div><dt>Checkpoint</dt><dd>{read.checkpoint}</dd></div>
      <div><dt>{NETWORK_SHORT} time</dt><dd>{when(read.timestampMs)}</dd></div>
    </dl>
    <details className="receipt-parties"><summary>Check full addresses</summary>
      <small>Sender from {NETWORK_SHORT}</small><Address address={read.sender} full/>
      <small>Reviewed recipient</small><Address address={read.recipient} full/>
    </details>
    {changed || inconsistent ? <p className="alert-banner" role="alert">This differs from the saved result. Local history was left unchanged. Compare the digest and addresses with your wallet before another payment.</p> :
      previous ? <p className="receipt-saved"><CircleCheck size={16}/> Matches the saved {NETWORK_SHORT} result.</p> :
      localSuccess ? <p>This lookup leaves the original browser record and spending time unchanged.</p> :
      issue ? <p className="notice">{issue}</p> :
      state.storageError || saveProblem ? <p className="notice" role="alert">Could not confirm a save in this browser. Keep a copy of the digest. Resolve any history issue before checking again.</p> :
      <div className="receipt-recover">
        <p>{!paid ? "Save the failed result with this request. No payment will count toward your limit." :
          expired ? "This payment is over 24 hours old. Save it to the Archive without reducing today’s allowance." :
          "Count " + money(read.amount) + " once from the " + NETWORK_SHORT + " time. Gas is excluded. This changes only your browser history."}</p>
        <button type="button" className="btn btn-primary" disabled={state.walletPending} onClick={save}>
          {paid ? expired ? "Save historical payment" : "Record payment in this browser" : "Save failed result"}
        </button>
      </div>}
  </>;
}

export function TestnetReceipt({ record }: { record: EvidenceRecord }) {
  const [reading, setReading] = useState(false);
  const [check, setCheck] = useState<{ result: ReceiptRead; source: EvidenceRecord }>();
  const request = useRef<AbortController | null>(null);
  const target = receiptTarget(record);
  const pending = useCitadel(s => s.walletPending);
  const saved = record.nodeRead;
  const result = check?.source === record ? check.result : undefined;
  useEffect(() => {
    setReading(false);
    return () => { request.current?.abort(); request.current = null; };
  }, [record]);
  async function lookup() {
    if (!target || request.current || useCitadel.getState().walletPending) return;
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    setCheck(undefined);
    try {
      const response = await readTransferReceipt(target, controller.signal);
      if (!controller.signal.aborted) setCheck({ result: response, source: record });
    } finally {
      if (request.current === controller) { request.current = null; setReading(false); }
    }
  }
  if (!target) return <p className="notice">This record has no verifiable direct SUI transfer and digest to look up.</p>;
  return <section className="receipt-check" aria-label={NETWORK_SHORT + " receipt"}>
    <strong>{NETWORK_SHORT} receipt</strong>
    {saved && <div className="receipt-prior" role="status">
      <strong>Saved in this browser · {saved.status === "success" ? "Payment recorded" : "Failed transfer"}</strong>
      <small>Checkpoint {saved.checkpoint} · {when(saved.timestampMs)}</small>
      <small>{saved.fee.startsWith("-") ? "Net credit" : "Net fee"} {money(saved.fee.replace(/^-/, ""))} · Checked {when(saved.checkedAt)}</small>
    </div>}
    <small>Send only the digest to {NETWORK_LABEL}. This read never opens your wallet or submits a payment.</small>
    <button type="button" className="btn" disabled={reading || pending} onClick={() => void lookup()}>
      {reading ? <Pending>Checking {NETWORK_SHORT}</Pending> : result ? <><RefreshCw/> Check again</> : <><Search/> Check on {NETWORK_SHORT}</>}
    </button>
    {result?.status === "unknown" ? <div className="notice" role="status">
      <strong>Outcome unverified</strong><p>{explanations[result.reason]}</p>
      <p>History is unchanged. Check wallet activity before attempting another payment.</p>
    </div> : result && <Observed read={result} record={record}/>}
  </section>;
}
