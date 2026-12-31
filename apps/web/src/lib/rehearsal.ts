import { useEffect, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import {
  compareStages, createSuiProposal, frameAt, MAX_REQUESTS,
  type AgentId, type StageComparison, type TransferDraft,
} from "../../../../packages/policy/src/index.ts";
import { activeSpend, openDistrict, useCitadel, type Review, type WorldMode } from "./store";
import { describeHandoff } from "./handoff";
import type { SavedPlan } from "./planFile";
import { createProjectionReader, jumpCursor, planInput, sameInputs, timeAt, type PreviewTime, type ProjectionSnapshot } from "./projection";
import { currentReview, historyAhead } from "./review";

const newDraft = (agent: AgentId, amount: string): TransferDraft => ({
  amount, agent, recipient: useCitadel.getState().policy.allowedRecipients[0] ?? "",
});

type PlanDraft = {
  requests: TransferDraft[];
  selected: number;
  sample: boolean;
  staged: boolean;
  cursor: PreviewTime;
  modified: boolean;
};

// Keep only the input fields, including incomplete text. Never capture an
// earlier undo, a forecast, a policy decision or any recorded activity.
function backup({ requests, selected, sample, staged, cursor, modified }: PlanDraft, action: "remove" | "reset" | "load") {
  return {
    action,
    draft: {
      requests: requests.map(({ agent, amount, recipient }) => ({ agent, amount, recipient })),
      selected, sample, staged, cursor: { offset: cursor.offset, pinnedAt: cursor.pinnedAt }, modified,
    },
  };
}

type PlanState = PlanDraft & {
  previous?: ReturnType<typeof backup>;
  undo(): void;
  dismissUndo(): void;
  select(index: number): void;
  chooseAgent(agent: AgentId): void;
  edit(patch: Partial<TransferDraft>): void;
  add(): void;
  remove(): void;
  move(by: -1 | 1): void;
  setSample(sample: boolean): void;
  setStaged(staged: boolean): void;
  setOffset(offset: number): void;
  jumpTo(when: number, now: number): void;
  reset(): void;
  load(plan: Pick<SavedPlan, "sample" | "requests">): void;
};

export const usePlan = create<PlanState>((set, get) => ({
  requests: [newDraft("GLACIER", "0.75")], selected: 0, cursor: { offset: 0 }, sample: true, modified: false, staged: false,
  undo: () => set(s => s.previous ? { ...s.previous.draft, previous: undefined } : s),
  dismissUndo: () => set({ previous: undefined }),
  select: index => { if (get().requests[index]) set({ selected: index }); },
  chooseAgent: agent => { if (!get().modified) set({ requests: [newDraft(agent, "0.75")] }); },
  edit: patch => set(s => ({
    requests: s.requests.map((d, i) => s.selected === i ? { ...d, ...patch } : d),
    modified: true, previous: undefined,
  })),
  add: () => {
    const { requests, selected } = get();
    if (requests.length >= MAX_REQUESTS) return;
    const draft = requests[selected]!;
    set({
      requests: [...requests, { ...draft, amount: requests.length === 1 ? "0.4" : "" }],
      selected: requests.length, modified: true, previous: undefined,
    });
  },
  remove: () => set(s => s.requests.length > 1 ? {
    requests: s.requests.filter((_, i) => i !== s.selected),
    selected: Math.min(s.selected, s.requests.length - 2),
    staged: s.staged && s.requests.length > 2,
    modified: true, previous: backup(s, "remove"),
  } : s),
  move: by => {
    const { requests, selected } = get();
    const next = selected + by;
    if (!requests[next]) return;
    const reordered = requests.slice();
    reordered[next] = requests[selected]!;
    reordered[selected] = requests[next]!;
    set({ requests: reordered, selected: next, modified: true, previous: undefined });
  },
  setSample: sample => { if (get().sample !== sample) set({ sample, cursor: { offset: 0 }, modified: true }); },
  setStaged: staged => set({ staged: staged && get().requests.length > 1 }),
  setOffset: offset => set({ cursor: { offset }, staged: false }),
  jumpTo: (when, now) => set({ cursor: jumpCursor(when, now, projectionInputs()), staged: false }),
  reset: () => set(s => ({
    requests: [newDraft("GLACIER", "0.75")], selected: 0, cursor: { offset: 0 }, sample: true, modified: false, staged: false,
    previous: s.modified ? backup(s, "reset") : s.previous,
  })),
  load: plan => set(s => ({
    requests: plan.requests, sample: plan.sample, cursor: { offset: 0 }, selected: 0, modified: true, staged: false,
    previous: s.modified ? backup(s, "load") : undefined,
  })),
}));

/** React to elapsed time and tab restoration without a continuously running animation. */
export function useNow(intervalMs = 10_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs]);
  return now;
}

function projectionInputs() {
  const { requests, sample } = usePlan.getState();
  const { policy, spendHistory, replayLog, storageError } = useCitadel.getState();
  return { requests, sample, policy, spendHistory, replayLog, unavailable: !!storageError };
}

const read = createProjectionReader();
let inputs = projectionInputs();
let at = Date.now();
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;
const snapshot = () => read(projectionInputs(), at);

function subscribeTime(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    const tick = () => {
      if (document.hidden) return;
      at = Date.now();
      for (const notify of listeners) notify();
    };
    const onEdit = () => {
      const next = projectionInputs();
      if (!sameInputs(inputs, next) || inputs.spendHistory !== next.spendHistory ||
          inputs.replayLog !== next.replayLog || inputs.unavailable !== next.unavailable) {
        inputs = next;
        tick();
      }
    };
    const unplan = usePlan.subscribe(onEdit);
    const unledger = useCitadel.subscribe(onEdit);
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    stop = () => {
      unplan(); unledger(); clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
    inputs = projectionInputs();
    tick();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stop?.(); stop = undefined; }
  };
}

export function useProjection() {
  const selected = usePlan(s => s.selected);
  const cursor = usePlan(s => s.cursor);
  const result = useSyncExternalStore(subscribeTime, snapshot);
  const { now } = result;
  const offset = timeAt(cursor, now);
  const pinned = cursor.pinnedAt !== undefined && cursor.pinnedAt === now + offset && offset > 0;
  const frame = result.plan && frameAt(result.plan.frames, now + offset);
  return { ...result, frame, row: frame?.rows[selected], offset, pinned };
}

type Stages = { comparison: StageComparison; error?: undefined } | { comparison?: undefined; error: string };
let inputSnapshot: ProjectionSnapshot | undefined;
let stagedSnapshot: Stages;

// Create the comparison on demand. A slider move, a different selected row or
// another mounted view should never re-run the two policy walks.
function stages() {
  const current = snapshot();
  if (current === inputSnapshot) return stagedSnapshot;
  inputSnapshot = current;
  if (!current.plan) return stagedSnapshot = { error: current.error ?? "Check the transfer details." };
  try {
    return stagedSnapshot = { comparison: compareStages(planInput(projectionInputs(), current.now)) };
  } catch (e) {
    return stagedSnapshot = { error: e instanceof Error ? e.message : "Check the transfer details." };
  }
}

const hiddenStages: Stages = { error: "" };
const skipStages = () => hiddenStages;
export function useStages(active = true) {
  return useSyncExternalStore(subscribeTime, active ? stages : skipStages);
}

export function adjacentRequest(by: -1 | 1) {
  const { requests, selected, select } = usePlan.getState();
  select((selected + by + requests.length) % requests.length);
}

const historyClock = () => historyAhead(useCitadel.getState(), at);
/** Re-render only when a recorded timestamp crosses the current clock. */
export function useActivityAhead() {
  return useSyncExternalStore(subscribeTime,historyClock);
}

const reviewStale = () => {
  const ctx = useCitadel.getState();
  return !!ctx.review && !currentReview(ctx, ctx.review, at);
};

/** Only an actual change in validity should wake the paused 3D scene.
 * The review and ledger selectors in useCouncilReview also trigger a
 * synchronous snapshot read when the user switches to another review. */
export function useReviewStale() {
  return useSyncExternalStore(subscribeTime, reviewStale);
}

function spentSnapshot() {
  const state = useCitadel.getState();
  if (state.storageError || historyAhead(state,at)) return null;
  return activeSpend(state.spendHistory,at);
}

/** Sidebar, limits editor and 3D gauge change on the very same expiry.
 * A stable bigint value leaves the paused Three scene idle between events. */
export function useLocalWindow() {
  const total = useCitadel(s=>BigInt(s.policy.dailyMax.SUI ?? "0"));
  const paused = useCitadel(s=>s.policy.paused);
  const recorded = useSyncExternalStore(subscribeTime,spentSnapshot);
  const spent = recorded ?? 0n;
  const left = total > spent ? total-spent : 0n;
  const used = total > spent ? Number(spent*1_000_000n/total)/1_000_000 : 1;
  return { total, paused, unavailable: recorded === null, spent, left, used };
}

// The comparison lives only as long as this exact review. Rechecks, archived
// records and other proposals cannot inherit a plan or its forecast.
const handoffs = new WeakMap<Review, ReturnType<typeof describeHandoff>>();
export const handoffFor = (review: Review) => handoffs.get(review);

/** Copy only the selected draft into a new local review. The visible forecast
 * is for display after inspection and never enters the policy or ledger. */
export function reviewSelected(mode: WorldMode, projection: ReturnType<typeof useProjection>) {
  const { selected, requests, sample, staged } = usePlan.getState();
  const { policy, inspect, spendHistory } = useCitadel.getState();
  const proposal = createSuiProposal(requests[selected]!, {
    id: "plan-" + crypto.randomUUID(), nonce: crypto.randomUUID(), createdAt: Date.now(), vaultId: policy.vaultId,
  });
  const notes = [`Request ${selected + 1} from the ${sample ? "sample" : "browser"} rehearsal. Checked alone against this browser’s recorded activity now.`];
  inspect(proposal, notes, "lab");
  const { review, storageError } = useCitadel.getState();
  const { frame, now, offset, pinned } = projection;
  if (review?.proposal.id === proposal.id && review.source === "lab" && !storageError && frame) {
    handoffs.set(review, describeHandoff(selected, sample, staged ? undefined : { frame, now, offset, pinned }, {
      amount: BigInt(proposal.declared.amount!),
      ceiling: BigInt(policy.dailyMax.SUI ?? "0"),
      spent: activeSpend(spendHistory, review.decision.evaluatedAt),
      decision: review.decision,
    }));
  }
  openDistrict(mode, "tribunal");
}
