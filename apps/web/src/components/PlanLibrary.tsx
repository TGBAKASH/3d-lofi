import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Download, FolderOpen, Save, Trash2, Upload } from "lucide-react";
import { shortAddress } from "../../../../packages/policy/src/index.ts";
import {
  downloadJson, downloadRecovery, libraryState, PLAN_KEY, PLAN_LIMIT, PLAN_NAME_LIMIT, planTotal,
  readPlanFile, snapshotPlan, updateLibrary, type SavedPlan,
} from "../lib/planFile";
import { usePlan } from "../lib/rehearsal";
import "../plan-library.css";

type Preview = { plan: SavedPlan; source: "file" | "library" };
const count = (plan: SavedPlan) => plan.requests.length + (plan.requests.length === 1 ? " request" : " requests");

function PlanPreview({ preview, onLoad, onCancel, onExport }: {
  preview: Preview; onLoad: () => void; onCancel: () => void; onExport: () => void;
}) {
  const { plan, source } = preview;
  const [show, setShow] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    setShow(false);
    panel.current?.focus();
  }, [preview]);
  return <section className="preview-plan" ref={panel} tabIndex={-1} aria-label="Plan preview">
    <div>
      <span className="micro">{source === "file" ? "Imported file" : "Saved copy"} · {plan.sample ? "Sample history" : "This browser"}</span>
      <strong className="plan-title">{plan.name}</strong>
      <small>{count(plan)} · {planTotal(plan)} SUI total</small>
    </div>
    <ol>{plan.requests.map((draft, index) => <li key={index}>
      <strong>{draft.amount} SUI</strong> · {draft.agent}
      <span className="mono" dir="ltr">{show ? draft.recipient : shortAddress(draft.recipient)}</span>
    </li>)}</ol>
    <button className="text-action" aria-expanded={show} onClick={() => setShow(!show)}>
      {show ? "Shorten addresses" : "Show full addresses"}
    </button>
    <p>Loading replaces your current draft and checks the latest local rules. Your saved copies stay in place.</p>
    <div className="actions">
      <button className="btn btn-sm btn-primary" onClick={onLoad}>Load plan</button>
      <button className="btn btn-sm" onClick={onCancel}>Cancel</button>
      {source === "library" && <button className="text-action" onClick={onExport}>Export copy</button>}
    </div>
  </section>;
}

export function PlanLibrary({ valid }: { valid: boolean }) {
  const { requests, sample, load } = usePlan();
  const [library, setLibrary] = useState(() => libraryState());
  const { plans, raw } = library;
  const [name, setName] = useState("");
  const longName = name.length > PLAN_NAME_LIMIT;
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<Preview | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDetailsElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const readId = useRef(0);
  const full = plans?.length === PLAN_LIMIT;
  const writable = !!plans && !!navigator.locks;
  const fallback = requests.length + (requests.length === 1 ? " request" : " requests") + " · " + new Date().toLocaleDateString();

  const refresh = useCallback(() => {
    const next = libraryState();
    if (next.raw === raw) return false;
    setLibrary(next);
    setRemoveId(null);
    setPending(current => current?.source === "library" ? null : current);
    setNotice(next.plans ? "Saved plans changed in another tab. Your draft is unchanged." : "");
    return true;
  }, [raw]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === PLAN_KEY || event.key === null) refresh();
    }
    function onVisible() { if (!document.hidden) refresh(); }
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    refresh();
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // Editing a request invalidates any earlier preview or in-flight file.
  useEffect(() => {
    ++readId.current;
    setPending(null);
    setRemoveId(null);
    setNotice("");
  }, [requests, sample]);

  function snapshot() {
    return snapshotPlan({ name: name.trim() || fallback, requests, sample });
  }

  async function edit(remove?: string) {
    if (saving || !library.plans) return;
    setSaving(true);
    try {
      const next = await updateLibrary(library, remove ? { remove } : { add: snapshot() });
      setLibrary(next);
      setRemoveId(null);
      setNotice(remove ? "Removed the saved copy." : "Saved a copy in this browser.");
    } catch (error) {
      refresh();
      setNotice(error instanceof Error && !(error instanceof DOMException) ? error.message :
        "Could not update saved plans. Export JSON to keep a private copy.");
    } finally { setSaving(false); }
  }

  function exportFile(copy?: SavedPlan) {
    try {
      if (copy && refresh()) return;
      downloadJson("citadel-plan.json", copy ?? snapshot());
      setNotice("Draft export requested. Keep the file private.");
    } catch { setNotice("Could not export this draft. Check the request details and try again."); }
  }

  async function readFile(source?: File) {
    if (!source) return;
    const id = ++readId.current;
    setPending(null);
    setRemoveId(null);
    setNotice("Reading plan…");
    try {
      const plan = await readPlanFile(source);
      if (id !== readId.current) return;
      setNotice("");
      setPending({ plan, source: "file" });
    } catch (error) {
      if (id === readId.current) setNotice(error instanceof Error ? error.message : "Could not open this plan.");
    }
  }

  function closePreview() {
    ++readId.current;
    setPending(null);
    setRemoveId(null);
    setNotice("");
  }

  function loadPreview() {
    if (!pending || (pending.source === "library" && refresh())) return;
    load(pending.plan);
    setName(pending.plan.name);
    closePreview();
    if (container.current) {
      container.current.open = false;
      const lab = container.current.closest(".lab-content");
      lab?.querySelector<HTMLInputElement>("#lab-amount")?.focus({ preventScroll: true });
      lab?.scrollIntoView({ block: "start" });
    }
  }

  return <details ref={container} className="plan-library"
    onToggle={e => { if (e.currentTarget.open) refresh(); else closePreview(); }}>
    <summary><Bookmark size={16}/> Saved plans &amp; files {plans?.length ? "(" + plans.length + ")" : ""}</summary>
    <div className="library-inner">
      <p>Copies stay in this browser. JSON includes full addresses, amounts, guardians, request order and history source. Spending records and approvals stay private.</p>
      <label className="library-name">
        <span className="split-title">Plan name {plans && <small aria-hidden="true">{plans.length} / {PLAN_LIMIT} saved</small>}</span>
        <input type="text" aria-invalid={longName} aria-describedby={longName ? "plan-name-error" : undefined} value={name} onChange={e => setName(e.target.value)}
          autoComplete="off" aria-label="Plan name" placeholder={fallback}/>
        {longName && <small role="alert" id="plan-name-error">Use at most {PLAN_NAME_LIMIT} characters for the plan name.</small>}
      </label>
      <div className="actions library-actions">
        <button className="btn btn-sm" disabled={!valid || longName || !writable || full || saving}
          onClick={() => void edit()}><Save/> Save a copy</button>
        <button className="btn btn-sm" disabled={!valid || longName}
          onClick={() => exportFile()}><Download/> Export JSON</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={e => {
          const source = e.target.files?.[0];
          e.target.value = "";
          void readFile(source);
        }}/>
        <button className="btn btn-sm" onClick={e => {
          origin.current = e.currentTarget;
          file.current?.click();
        }}><Upload/> Import</button>
      </div>
      {full && writable && <p className="notice">Library full. Open a copy to export it before removing it.</p>}
      {plans && !writable && <p className="notice">Saving across tabs is unavailable here. You can load saved copies and export JSON.</p>}
      {!plans && <div className="alert-banner" role="alert">
        {raw === undefined ? "Browser storage is unavailable. Use local files to keep your work." : <>
          Saved plans are unreadable. Changes are paused to preserve them. A recovery file may contain private data.
          <button className="text-action" onClick={() => {
            try { downloadRecovery(raw); }
            catch { refresh(); setNotice("Could not download this recovery file. Check the latest saved plans."); }
          }}><Download size={15}/> Download recovery file</button>
        </>}
      </div>}
      {notice && <p role="status" className="plan-notice">{notice}</p>}
      {pending && <PlanPreview preview={pending} onLoad={loadPreview} onExport={() => exportFile(pending.plan)}
        onCancel={() => { closePreview(); origin.current?.focus(); }}/>}
      {plans?.map(p => <div className="library-entry" key={p.id}>
        <button aria-expanded={pending?.source === "library" && pending.plan.id === p.id} onClick={e => {
          closePreview();
          if (refresh()) return;
          origin.current = e.currentTarget;
          setPending({ plan: p, source: "library" });
        }}>
          <FolderOpen size={16}/><span>{p.name}<small>{count(p)} · {new Date(p.createdAt).toLocaleString()}</small></span>
        </button>
        {removeId === p.id ? <div className="actions">
          <button className="btn btn-sm btn-danger" disabled={saving} onClick={() => void edit(p.id)}>Remove copy</button>
          <button className="btn btn-sm" disabled={saving} onClick={() => setRemoveId(null)}>Keep</button>
        </div> : <button className="icon-button" disabled={saving || !writable} aria-label={"Remove " + p.name}
          onClick={() => { closePreview(); if (!refresh()) setRemoveId(p.id); }}><Trash2 size={16}/></button>}
      </div>)}
    </div>
  </details>;
}
