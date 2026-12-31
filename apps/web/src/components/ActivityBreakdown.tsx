import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, History } from "lucide-react";
import { formatAmount } from "../../../../packages/policy/src/index.ts";
import { activityPage, createActivityReader, type ActivityGroup } from "../lib/activity";
import { useNow } from "../lib/rehearsal";
import { useCitadel } from "../lib/store";
import "../activity.css";

type Navigation = { close?: () => void };
const sui = (amount: bigint) => formatAmount(String(amount), "SUI") + " SUI";

function LocalTime({ at }: { at: number }) {
  const date = new Date(at);
  return <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    second: "2-digit", fractionalSecondDigits: 3, timeZoneName: "short",
  })}</time>;
}

function Group({ group, number, close }: Navigation & { group: ActivityGroup; number: number }) {
  const { legs, evidenceId } = group;
  function openRecord() {
    if (!evidenceId) return;
    const state = useCitadel.getState();
    state.selectEvidence(evidenceId);
    state.setDistrict("archive");
    close?.();
  }
  return <li tabIndex={-1}>
    <div className="split-title">
      <strong>{sui(group.amount)}</strong>
      {evidenceId ? <button type="button" className="text-action" onClick={openRecord}>
        Open in Archive<span className="sr-only"> for group {number}</span><ArrowRight size={13}/>
      </button> : <small>No unique Archive match</small>}
    </div>
    <small>Recorded <LocalTime at={group.at}/></small>
    <small>Leaves the window <LocalTime at={group.expiresAt}/></small>
    {legs.length > 1 && <details>
      <summary>{legs.length} SUI amounts</summary>
      <ol>{legs.map((leg, index) => <li key={index}>{sui(leg)}</li>)}</ol>
    </details>}
  </li>;
}

const ActivityRows = memo(function ActivityRows({ groups, close }: Navigation & { groups: ActivityGroup[] }) {
  const [requested, setRequested] = useState(1);
  const list = useRef<HTMLOListElement>(null);
  const { page, pages, start, rows } = activityPage(groups, requested);
  useEffect(() => { if (page !== requested) setRequested(page); }, [page, requested]);
  function turnPage(to: number) {
    setRequested(to);
    // A page can be taller than the lab on a phone. Return to its first
    // entry on explicit navigation only, never when a spend ages out.
    requestAnimationFrame(() => {
      const first = list.current?.firstElementChild;
      if (first instanceof HTMLElement) {
        first.focus({ preventScroll: true });
        first.scrollIntoView({ block: "nearest" });
      }
    });
  }
  return <>
    <small>Grouped by proposal and time, soonest to leave first.</small>
    <ol ref={list} className="activity-rows" start={start + 1} aria-label="Recorded SUI spending">
      {rows.map((group, i) => <Group key={group.at + ":" + group.proposalId}
        group={group} number={start + i + 1} close={close}/>)}
    </ol>
    {pages > 1 && <div className="split-title activity-pages">
      <button type="button" className="btn btn-sm" disabled={page === 1}
        onClick={() => turnPage(page - 1)}>Previous</button>
      <small role="status">Page {page} of {pages}</small>
      <button type="button" className="btn btn-sm" disabled={page === pages}
        onClick={() => turnPage(page + 1)}>Next</button>
    </div>}
  </>;
});

const messages = {
  unavailable: "Saved spending history is unavailable. The total for this browser is unknown.",
  clock: "Some recorded activity is ahead of this device’s clock. Check the time to see your spending.",
  empty: "No SUI spending recorded in this browser in the last 24 hours. Simulations and examples don’t count.",
};

function ActivityContent({ close }: Navigation) {
  const spendHistory = useCitadel(s => s.spendHistory);
  const replayLog = useCitadel(s => s.replayLog);
  const evidence = useCitadel(s => s.evidence);
  const storageError = useCitadel(s => s.storageError);
  const read = useMemo(() => createActivityReader(storageError ? null : { spendHistory, replayLog, evidence }),
    [storageError, spendHistory, replayLog, evidence]);
  // A cross-tab payment can arrive between ticks. Read the current clock
  // on such updates too, to avoid a false future-date warning.
  const tick = useNow(1000);
  const activity = useMemo(() => read(Date.now()), [read, tick]);
  if (activity.status !== "active") return <p role="status" className={activity.status === "empty" ? "muted" : "notice"}>
    {messages[activity.status]}
  </p>;
  return <div>
    <div className="activity-total" role="status">
      <strong>{sui(activity.total)} recorded in this browser</strong>
      <p>{sui(activity.next.amount)} leaves the window at <LocalTime at={activity.next.at}/>.</p>
    </div>
    <ActivityRows groups={activity.groups} close={close}/>
  </div>;
}

/** Closed panels do not subscribe to the ledger or run a clock. */
export function ActivityBreakdown({ close }: Navigation) {
  const [open, setOpen] = useState(false);
  return <details className="inset-details activity-breakdown" onToggle={e => {
    if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
  }}>
    <summary><History size={15} aria-hidden="true"/> SUI activity · Last 24 hours</summary>
    {open && <ActivityContent close={close}/>}
  </details>;
}
