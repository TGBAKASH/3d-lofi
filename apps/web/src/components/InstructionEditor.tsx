import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { PencilLine, X } from "lucide-react";
import { AGENT_IDS, ASSETS } from "../../../../packages/policy/src/index.ts";
import { sampleAddress } from "../lib/addresses";
import {
  editableInstruction, previewEdit, revisedInstruction, type InstructionChange, type InstructionFields,
} from "../lib/instructionEdit";
import { useActivityAhead } from "../lib/rehearsal";
import { historyAhead } from "../lib/review";
import { addressRuns } from "../lib/reviewComparison";
import { ledgerCurrent, useCitadel, type Review } from "../lib/store";
import "../instruction-editor.css";

function Changes({ changes }: { changes: InstructionChange[] }) {
  return <div className="instruction-changes" role="status">
    <h4>What changed</h4>
    {!changes.length ? <p>Change a field to run a new check.</p> :
      changes.map(({ label, before, after }) => <div key={label}>
        <strong>{label}</strong>
        <dl>
          {([["Previous", before, after], ["New", after, before]] as const).map(([key, value, other]) =>
            <div key={key}>
              <dt>{key}</dt>
              <dd>{label !== "Recipient" ? value : <code dir="ltr">
                {addressRuns(value, other).map((run, i) => run.changed ? <mark key={i}>{run.text}</mark> : run.text)}
              </code>}</dd>
            </div>)}
        </dl>
      </div>)}
  </div>;
}

function EditDialog({ review, original, changed, close }: {
  review: Review; original: InstructionFields; changed: boolean; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { policy, walletPending, storageError } = useCitadel();
  const ahead = useActivityAhead();
  const [agent, setAgent] = useState(original.agent);
  const [recipient, setRecipient] = useState(original.recipient);
  const [asset, setAsset] = useState(original.asset);
  // Changing a unit must never silently reinterpret the previous amount.
  const [amounts, setAmounts] = useState<Record<string, string>>({ [original.asset]: original.amount });
  const amount = amounts[asset] ?? "";
  const fields = { agent, recipient, asset, amount };
  const preview = previewEdit(original, fields);
  const blocked = walletPending ? "Wait for the open wallet request to finish." :
    storageError ? "Recover this browser’s saved activity before revising a request." :
    ahead ? "Check this device’s clock before reviewing." :
    review.proposal.vaultId !== policy.vaultId ? "The local vault changed. Start a new instruction." : null;
  // Close before React removes the modal so the browser restores keyboard focus.
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const latest = useCitadel.getState();
    if (blocked || latest.walletPending || latest.review !== review ||
        latest.policy.vaultId !== review.proposal.vaultId || historyAhead(latest, Date.now()) || !ledgerCurrent()) return;
    const parsed = revisedInstruction(original, fields, latest.policy.vaultId);
    if (!parsed) return;
    latest.inspect(parsed.proposal, ["Revised instruction. Checked against current limits and this browser’s activity."], "instruction");
  }

  return <dialog className="instruction-dialog" aria-labelledby="edit-instruction-heading" ref={dialog} onCancel={close}>
    <form onSubmit={submit} className="stack">
      <header className="split-title">
        <div><span className="micro">Local review</span><h3 id="edit-instruction-heading">Edit request</h3></div>
        <button type="button" className="icon-button" aria-label="Close editor" onClick={close}><X/></button>
      </header>
      <p>This creates a separate review. Your lab plan stays unchanged. Simulations and approvals start over.</p>
      <div className="instruction-unit">
        <div className="field">
          <label htmlFor="edit-amount">Amount in {asset}</label>
          <input id="edit-amount" value={amount} inputMode="decimal" autoFocus autoComplete="off"
            aria-invalid={!!preview.amountError} aria-describedby={preview.amountError ? "edit-amount-help" : undefined}
            onChange={e => setAmounts({ ...amounts, [asset]: e.target.value })}/>
        </div>
        <div className="field">
          <label htmlFor="edit-asset">Asset</label>
          <select id="edit-asset" value={asset} onChange={e => setAsset(e.target.value)}>
            {Object.keys(ASSETS).map(symbol => <option key={symbol}>{symbol}</option>)}
          </select>
        </div>
      </div>
      {preview.amountError && <small role="alert" id="edit-amount-help">
        {asset !== original.asset && !amount ? `Enter the amount in ${asset}. There is no automatic conversion.` : preview.amountError}
      </small>}
      {asset !== "SUI" && <small>Local check only. Only SUI transfers can continue to simulation.</small>}
      <div className="field">
        <label htmlFor="edit-address">Recipient address</label>
        <textarea id="edit-address" spellCheck={false} dir="ltr" autoComplete="off" value={recipient} rows={3}
          aria-invalid={!preview.recipient} aria-describedby="edit-address-help" onChange={e => setRecipient(e.target.value)}/>
        <small id="edit-address-help" role={!preview.recipient ? "alert" : undefined}>
          {!preview.recipient ? "Use one 0x address with 1 to 64 hexadecimal digits." :
            sampleAddress(preview.recipient) ? "Reserved test address. Wallet signing is disabled for this recipient." :
            "The address stays fixed if your treasury list changes."}
        </small>
      </div>
      <div className="field">
        <label htmlFor="edit-agent">Guardian</label>
        <select id="edit-agent" value={agent} onChange={e => setAgent(e.target.value as typeof agent)}>
          {AGENT_IDS.map(id => <option key={id}>{id}</option>)}
        </select>
      </div>
      <Changes changes={preview.changes}/>
      {blocked ? <p className="alert-banner" role="alert">{blocked}</p> :
        changed && <p className="notice" role="status">Limits or activity changed. The new check will use the latest values.</p>}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={!!blocked || !preview.valid}>Check revised request</button>
        <button type="button" className="btn" onClick={close}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export function InstructionEditor({ review, changed }: { review: Review; changed: boolean }) {
  const [open, setOpen] = useState(false);
  const original = editableInstruction(review);
  if (!original) return null;
  return <>
    <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setOpen(true)}><PencilLine/> Edit request</button>
    {open && <EditDialog review={review} original={original} changed={changed} close={() => setOpen(false)}/>}
  </>;
}
