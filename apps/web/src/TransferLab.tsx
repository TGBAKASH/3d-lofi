import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown, ArrowRight, ArrowUp, BadgeCheck, Box, ChevronRight, CircleAlert,
  Clock3, Plus, RotateCcw, Trash2, Undo2, X,
} from "lucide-react";
import {
  AGENT_IDS, MAX_REQUESTS, MAX_DRAFT_AMOUNT, MAX_DRAFT_RECIPIENT, shortAddress, type ProjectionFrame,
} from "../../../packages/policy/src/index.ts";
import { PlanLibrary } from "./components/PlanLibrary";
import { LedgerRecovery } from "./components/LedgerRecovery";
import { TimingBands } from "./components/TimingBands";
import { OrderComparison } from "./components/OrderComparison";
import { AllowanceLine } from "./components/ReviewHandoff";
import { allowanceResult } from "./lib/handoff";
import { analyzeTiming } from "./lib/timing";
import { WindowChart, localTime, sui, timeLabel, verdict } from "./WindowChart";
import { reviewSelected, usePlan, useProjection, useActivityAhead } from "./lib/rehearsal";
import { ActivityBreakdown } from "./components/ActivityBreakdown";
import { openDistrict, useCitadel, type AgentId, type WorldMode } from "./lib/store";
import { ALTERNATE_RECIPIENT, sampleAddress } from "./lib/addresses";

function Requests({ frame }: { frame?: ProjectionFrame }) {
  const { requests, selected, select, add, remove, move, previous, undo, dismissUndo } = usePlan();
  const multiple = requests.length > 1;
  const list = useRef<HTMLOListElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const undoNote = useId();
  const nextFocus = useRef<"undo" | "row" | null>(null);
  useLayoutEffect(() => {
    if (!nextFocus.current) return;
    const target = nextFocus.current === "undo" ? action.current :
      list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    nextFocus.current = null;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [previous]);
  useEffect(() => {
    const container = list.current;
    const child = container?.children[selected];
    if (!container || !child) return;
    const box = container.getBoundingClientRect(), row = child.getBoundingClientRect();
    if (row.top < box.top) container.scrollTop += row.top - box.top;
    else if (row.bottom > box.bottom) container.scrollTop += row.bottom - box.bottom;
  }, [selected, requests]);
  return <section aria-label="Request priority" className="request-list">
    <div className="split-title">
      <span className="micro">Request order</span>
      <button className="text-action" disabled={requests.length >= MAX_REQUESTS} onClick={add}><Plus size={15}/> Add request</button>
    </div>
    {previous && <div className="draft-undo">
      <span id={undoNote} role="status">{previous.action === "remove" ? `Request ${previous.draft.selected+1} removed` :
        previous.action === "reset" ? "Draft reset" : "Draft replaced"}</span>
      <button ref={action} aria-describedby={undoNote} onClick={() => { nextFocus.current = "row"; undo(); }}>
        <Undo2 size={15}/> Undo
      </button>
      <button aria-label="Dismiss undo" onClick={() => { nextFocus.current = "row"; dismissUndo(); }}><X size={15}/></button>
    </div>}
    <ol ref={list}>
      {requests.map((draft, i) => {
        const row = frame?.rows[i];
        return <li key={i} data-active={i === selected}>
          <button className="request-row" aria-pressed={i === selected} aria-label={`Edit request ${i + 1}`} onClick={() => select(i)}>
            <span className="order-no">{String(i + 1).padStart(2, "0")}</span>
            <span><strong>{draft.amount.length > MAX_DRAFT_AMOUNT ? "Check amount" : (draft.amount || "—") + " SUI"}</strong>
              <small>{draft.agent} · {draft.recipient.length > MAX_DRAFT_RECIPIENT ? "Check recipient" : draft.recipient ? shortAddress(draft.recipient, 4) : "No recipient"}</small>
            </span>
            {row && <span className="row-result" data-status={row.decision.decision}>
              {row.counted ? row.decision.requiresHumanApproval ? "Approval" : "Fits" : "Blocked"}
            </span>}
          </button>
        </li>;
      })}
    </ol>
    {multiple && <div className="order-tools">
      <button onClick={() => move(-1)} disabled={!selected}><ArrowUp/> Earlier</button>
      <button onClick={() => move(1)} disabled={selected === requests.length - 1}><ArrowDown/> Later</button>
      <button onClick={() => { nextFocus.current = "undo"; remove(); }}><Trash2/> Remove</button>
    </div>}
  </section>;
}

function Forecast({ projection }: { projection: ReturnType<typeof useProjection> }) {
  const { plan, frame, row, error, index, now, offset, pinned } = projection;
  const { selected, sample, jumpTo, select, staged, setStaged } = usePlan();
  if (!plan || !frame || !row) return <section className="forecast-error" role="alert" tabIndex={-1}>
    <CircleAlert size={25}/>
    <h3>{index === undefined ? "Check your history" : `Check request ${index + 1}`}</h3>
    <p>{error}</p>
    {index !== undefined && index !== selected &&
      <button className="btn" onClick={() => select(index)}>Edit request {index + 1}</button>}
  </section>;
  const { firstFit, current, frames, ceiling } = plan;
  const multiple = frame.rows.length > 1;
  const modes = multiple && <div className="switches forecast-modes" role="group" aria-label="Forecast method">
    <button aria-pressed={!staged} onClick={() => setStaged(false)}>At one time</button>
    <button aria-pressed={staged} onClick={() => setStaged(true)}>Compare order</button>
  </div>;
  if (multiple && staged) return <section className="forecast-view" aria-label="Spending forecast" tabIndex={-1}>
    {modes}
    <OrderComparison/>
  </section>;
  const selectedFit = frames.find(f => f.rows[selected]!.counted);
  const first = multiple ? firstFit : selectedFit;
  const moment = (at:number) => at === now ? "Now" : sample ? timeLabel(at-now) : localTime(at,true);
  const opening = first ? first.at === now ? multiple ? "All requests fit now" : verdict(first.rows[selected]!.decision.decision)
    : `${multiple ? "All requests fit at " : "First opening "}${moment(first.at)}`
    : multiple ? "No shared opening in 24h" : "Blocked throughout the next 24h";
  const count = frame.rows.filter(r => r.counted).length;
  const timing = analyzeTiming(frames, selected, now + offset);
  const { next } = timing;
  const losingRoom = next && next.before < row.before && next.prioritiesChanged;
  return <section className="forecast-view" aria-label="Spending forecast" tabIndex={-1}>
    {modes}
    <header>
      <div className="micro"><Clock3 size={15}/> Rolling 24 hours</div>
      <h3 aria-live="polite">{opening}</h3>
      <p>{sui(current.spent)} of {sui(ceiling)} SUI spent in {sample ? "the example" : "this browser"} over the last 24 hours.</p>
      {first && first.at > now && <button className="text-action" onClick={() => jumpTo(first.at, now)}>
        Jump to opening <ArrowRight size={15}/>
      </button>}
    </header>
    <WindowChart frames={frames} frame={frame} ceiling={ceiling} offset={offset} pinned={pinned}/>
    {losingRoom && <p className="notice" role="status">
      At {moment(next.at)}, higher-priority requests leave {sui(next.before)} SUI for #{selected + 1}.
      {row.counted && !next.counted && " This request stops fitting at that point."}
    </p>}
    <TimingBands timing={timing} frame={frame} offset={offset}/>
    <div className="projection-sum">
      <div><small>Requests that fit</small><strong>{count} / {frame.rows.length}</strong></div>
      <div><small>Would use</small><strong>{sui(frame.projected)} SUI</strong></div>
      <div><small>Left after plan</small><strong>{sui(frame.remaining)} SUI</strong></div>
    </div>
    <div className="projection-why">
      <strong>{row.counted ? <BadgeCheck size={17}/> : <CircleAlert size={17}/>}
        Request {selected + 1} · {pinned ? localTime(now + offset,true) : timeLabel(offset)}
      </strong>
      <AllowanceLine result={allowanceResult(row.amount, row.before, row.decision)}/>
      {row.decision.failures.map(f => <p key={f.id}>{f.detail}</p>)}
      {!row.decision.failures.length && <p>Fits the local rules. Wallet funds and network fees are unchecked.</p>}
      {timing.priorities.length > 0 &&
        <p>{timing.priorities.map(p => "#" + (p.index+1)).join(", ")} would use {sui(frame.left - row.before)} SUI first.</p>}
      {multiple && selectedFit && selectedFit.at > now &&
        <button className="text-action" onClick={() => jumpTo(selectedFit.at, now)}>First fit for #{selected + 1} · {moment(selectedFit.at)}</button>}
      {next && <button className="text-action" onClick={() => jumpTo(next.at, now)}>
        {moment(next.at)} · {next.released ? sui(next.released) + " SUI leaves the window" : "Next policy change"} <ChevronRight size={14}/>
      </button>}
    </div>
    <p className="fine-print">Each time is a separate estimate. Requests are checked in order, assuming required approvals. Blocked requests use no allowance. Nothing is reserved or sent.</p>
  </section>;
}

export function PlanWorkspace({ mode, close }: { mode: WorldMode; close?: () => void }) {
  const { requests, selected, edit, sample, setSample, reset, modified, load, select, staged } = usePlan();
  const policy = useCitadel(s => s.policy);
  const storageError = useCitadel(s => s.storageError);
  const projection = useProjection();
  const draft = requests[selected]!;
  const primary = policy.allowedRecipients[0];
  const demo = draft.recipient.length <= MAX_DRAFT_RECIPIENT && sampleAddress(draft.recipient);
  const invalid = projection.index === selected ? projection.field : undefined;
  const ahead = useActivityAhead();
  const canReview = Boolean(projection.plan) && !storageError && !ahead;
  const grid = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState(false);
  const Title = mode === "ops" && !close ? "h1" : "h2";
  const goTo = (section: "draft" | "forecast") => {
    const target = section === "forecast" ? grid.current?.lastElementChild : grid.current?.firstElementChild;
    if (!(target instanceof HTMLElement)) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  };
  useEffect(() => {
    const node = grid.current;
    const root = node?.closest(".ops-main,.transfer,.district-panel");
    if (!node || !root) return;
    const update = () => {
      const forecast = node.lastElementChild;
      if (!forecast) return;
      const box = root.getBoundingClientRect();
      const bar = node.parentElement?.querySelector(".lab-actions");
      const covered = bar && getComputedStyle(bar).position === "sticky" ? bar.clientHeight : 0;
      setReading(forecast.getBoundingClientRect().top < box.top + (box.height - covered) * .45);
    };
    const watcher = new ResizeObserver(update);
    watcher.observe(root);
    watcher.observe(node);
    root.addEventListener("scroll", update, { passive:true });
    return () => { root.removeEventListener("scroll", update); watcher.disconnect(); };
  }, []);
  return <div className="lab-content">
    <header className="lab-heading">
      <div><span className="micro"><i className="stripes"/> Local rehearsal</span>
        <Title>Transfer lab</Title>
      </div>
      <div className="lab-heading-actions">
        <button className="text-action" onClick={reset}><RotateCcw size={14}/> Reset example</button>
        <button className="text-action compact-jump" onClick={() => goTo("forecast")}><ArrowDown size={14}/> Forecast</button>
      </div>
    </header>
    <div className="lab-grid" ref={grid}>
      <div className="lab-inputs" role="region" aria-label="Edit requests" tabIndex={-1}>
        <div className="switches" role="group" aria-label="History source">
          <button aria-pressed={sample} onClick={() => setSample(true)}>Sample history</button>
          <button aria-pressed={!sample} onClick={() => setSample(false)} disabled={!!storageError}>This browser</button>
        </div>
        <p className="fine-print">{sample ? "Two example payments, 22 and 16 hours ago. Your local rules still apply."
          : "Only transfers recorded by Citadel in this browser. Other wallet activity is excluded."}</p>
        {!sample && <ActivityBreakdown close={close}/>}
        <Requests frame={staged ? undefined : projection.frame}/>
        {sample && !modified && demo && <button className="text-action example-pair" onClick={() => {
          load({ sample: true, requests: [{...draft, amount: "0.95"}, {...draft, amount: "0.5"}] });
          select(1);
        }}>Try a priority conflict <ArrowRight size={14}/></button>}
        <div className="draft-fields">
          <div className="field"><label htmlFor="lab-amount">Amount in SUI</label>
            <input id="lab-amount" inputMode="decimal" aria-invalid={invalid === "amount"} autoComplete="off"
              aria-describedby={invalid === "amount" ? "draft-input-error" : undefined}
              value={draft.amount} onChange={e => edit({ amount: e.target.value })}/>
          </div>
          <div className="field"><label htmlFor="lab-agent">Guardian</label>
            <select id="lab-agent" value={draft.agent} onChange={e => edit({ agent: e.target.value as AgentId })}>
              {AGENT_IDS.map(agent => <option key={agent}>{agent}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="lab-recipient">Recipient</label>
          <textarea id="lab-recipient" rows={2} aria-invalid={invalid === "recipient"} spellCheck={false} autoComplete="off"
            aria-describedby={invalid === "recipient" ? "draft-input-error" : undefined}
            placeholder="0x…" value={draft.recipient} onChange={e => edit({ recipient: e.target.value })}/>
        </div>
        {invalid && <small id="draft-input-error" className="draft-input-error">{projection.error}</small>}
        <div className="shortcuts">
          <button className="text-action" disabled={!primary} onClick={() => primary && edit({ recipient: primary })}>Treasury</button>
          <button className="text-action" onClick={() => edit({ recipient: ALTERNATE_RECIPIENT })}>Test another address</button>
        </div>
        {demo && <p className="fine-print">Sample address · Rehearsal and simulation only. Use your own approved recipient for wallet review.</p>}
        <div className="limit-strip">Per request {sui(policy.maxPerTx.SUI ?? "0")} · 24h {sui(policy.dailyMax.SUI ?? "0")} · Approval from {sui(policy.humanApprovalAbove.SUI ?? "0")} SUI</div>
        <PlanLibrary valid={!!projection.plan}/>
      </div>
      <Forecast projection={projection}/>
    </div>
    {close && <LedgerRecovery inline/>}
    <footer className="lab-actions">
      <p>{storageError ? "Review paused while saved activity is unavailable." :
        ahead ? "Review paused. Check this device’s clock against saved activity." :
        projection.index !== undefined ? `Check request ${projection.index + 1} to continue. ${projection.error}` :
        projection.error ?? `Review #${selected + 1} alone using this browser’s activity now.`}</p>
      <div className="actions">
        {mode !== "citadel" && <button className="btn lab-to-world" aria-label="View in 3D" title="View in 3D" onClick={() => { close?.(); openDistrict("citadel", "gate"); }}><Box/> <span>View in 3D</span></button>}
        <button className="btn lab-jump" onClick={() => goTo(reading ? "draft" : "forecast")}>
          {reading ? <><ArrowUp/>Edit #{selected + 1}</> : <><ArrowDown/>Forecast</>}
        </button>
        <button className="btn btn-primary" disabled={!canReview} onClick={() => {
          reviewSelected(mode, projection); close?.();
        }}>Review in Tribunal <ArrowRight/></button>
      </div>
    </footer>
  </div>;
}

export function TransferLab({ agent, close }: { agent: AgentId; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    usePlan.getState().chooseAgent(agent);
    node.showModal();
    return () => node.close();
  }, [agent]);
  return createPortal(<dialog ref={dialog} className="transfer" aria-label="Transfer lab" onCancel={close}
    onClick={e => { if (e.target === dialog.current) close(); }}>
    <article>
      <button autoFocus className="dismiss icon-button" aria-label="Close lab" onClick={close}><X/></button>
      <PlanWorkspace mode="ops" close={close}/>
    </article>
  </dialog>, document.body);
}
