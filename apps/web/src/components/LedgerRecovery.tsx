import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, HardDrive, RefreshCw, X } from "lucide-react";
import type { RecoveryAction, RecoveryCopy, RecoveryReason, RecoveryStatus } from "../lib/ledgerRecovery";
import { recoveryCopy, retryRecovery, useCitadel } from "../lib/store";
import "../ledger-recovery.css";

const problems: Record<RecoveryReason, string> = {
  unreadable: "Citadel couldn’t read the saved rules or history. The original text is available below.",
  denied: "This browser blocked access to storage. Check the site’s storage permissions, then try again.",
  missing: "Previously saved history is missing. Citadel will wait for a valid copy before resuming.",
  conflict: "Another change was detected in browser storage. Citadel paused to keep the copies separate.",
  lost: "The browser copy is missing earlier records or has a conflicting policy. Keep both copies for review.",
  quota: "Browser storage is full. Free space elsewhere, keeping this site’s data intact, then retry saving.",
  write: "The browser couldn’t confirm the save. Check storage permissions and available space, then try again.",
  invalid: "The last edit failed validation. Citadel kept the previous version. Check saved history before trying again.",
};

const copies = {
  browser: { label: "Download browser data", file: "citadel-browser-history.txt", text: "Original text from the last storage check. It may be unreadable." },
  previous: { label: "Download earlier copy", file: "citadel-earlier-history.txt", text: "Original text captured earlier in this tab." },
  tab: { label: "Download tab copy", file: "citadel-unsaved-history.json", text: "Checked JSON including changes this tab couldn’t confirm as saved." },
};

function download(issue: RecoveryStatus, source: RecoveryCopy) {
  const raw = recoveryCopy(issue, source);
  if (raw === undefined) return false;
  const type = source === "tab" ? "application/json" : "text/plain;charset=utf-8";
  const url = URL.createObjectURL(new Blob([raw], { type }));
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = copies[source].file;
    link.click();
    return true;
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 2000); }
}

function RecoveryDialog({ issue, close, recovered }: {
  issue: RecoveryStatus;
  close: () => void;
  recovered: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const reason = useId();
  const [message, setMessage] = useState("");
  const busy = useCitadel(s => s.walletPending);
  const pending = issue.copies.includes("tab");
  // Close before React removes the dialog, while the browser can still
  // restore keyboard focus to the button in the previous dialog or page.
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function getCopy(which: RecoveryCopy) {
    try {
      setMessage(download(issue, which) ? "Download requested. Check your downloads and keep the file private."
        : "The available copies changed. Check the current options.");
    } catch { setMessage("The download couldn’t start. Check your browser’s download settings."); }
  }
  function retry(action: RecoveryAction) {
    if (retryRecovery(issue, action)) recovered();
    else setMessage(action === "save" ? "Saving is still paused. Keep this tab open."
      : "History is still unavailable. The check made no changes.");
  }
  return createPortal(<dialog ref={dialog} className="ledger-dialog" aria-labelledby={title} aria-describedby={reason}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
    <div className="stack">
      <div className="split-title">
        <span className="micro"><HardDrive size={16}/> This browser</span>
        <button type="button" className="icon-button" aria-label="Close recovery" onClick={close}><X/></button>
      </div>
      <h2 id={title}>Recover browser history</h2>
      <p id={reason} role="status" className="alert-banner">{problems[issue.reason]}</p>
      {pending && <p><strong>Keep this tab open.</strong> Closing or reloading can lose unsaved changes.
        Download a tab copy before leaving.</p>}
      {issue.copies.length > 0 ? <section aria-label="Private recovery files" className="ledger-copies">
        <p>Files can include addresses, transfers and local rules. Citadel saves them locally. Keep them private.</p>
        {issue.copies.map(which => <div key={which}>
          <button type="button" className="text-action" onClick={() => getCopy(which)}>
            <Download size={15}/> {copies[which].label}
          </button>
          <small>{copies[which].text}</small>
        </div>)}
      </section> : <p>No data is available for download in this tab.</p>}
      <small>Checking leaves saved data untouched. A successful recovery clears the current review.
        {issue.canRetrySave && " Retry saving writes this tab’s changes only if the browser copy still matches the original."}
        {pending && !issue.canRetrySave && " Different copies stay separate."}</small>
      {busy && <p role="status">Wait for the current wallet request to finish before retrying.</p>}
      <div className="actions">
        <button type="button" className={"btn" + (issue.canRetrySave ? "" : " btn-primary")}
          disabled={busy} onClick={() => retry("read")}><RefreshCw/> Check saved history</button>
        {issue.canRetrySave && <button type="button" className="btn btn-primary" disabled={busy}
          onClick={() => retry("save")}>Retry saving</button>}
      </div>
      {message && <p className="notice" role="status">{message}</p>}
    </div>
  </dialog>, document.body);
}

export function LedgerRecovery({ inline = false }: { inline?: boolean }) {
  const error = useCitadel(s => s.storageError);
  const issue = useCitadel(s => s.recovery);
  const [open, setOpen] = useState(false);
  const [restored, setRestored] = useState(false);
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (restored && !issue) dismiss.current?.focus({ preventScroll: true });
  }, [restored, issue]);
  const className = "ledger-notice" + (inline ? " ledger-inline" : "");
  if (!issue) return restored ? <div className={className + " ledger-restored"}>
    <span role="status">Browser history restored. Check requests again before continuing.</span>
    <button type="button" ref={dismiss} onClick={() => setRestored(false)}>Dismiss</button>
  </div> : null;
  return <>
    <div className={className}>
      <span role="alert">{error}</span>
      <button type="button" aria-haspopup="dialog" onClick={() => { setRestored(false); setOpen(true); }}>Recovery options</button>
    </div>
    {open && <RecoveryDialog issue={issue} close={() => setOpen(false)}
      recovered={() => { setOpen(false); setRestored(true); }}/>}
  </>;
}
