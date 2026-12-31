import {
  DAY, DraftError, projectTransfers,
  type PlanInput, type ProjectionFrame, type SpendRecord,
} from "../../../../packages/policy/src/index.ts";

export type ProjectionInput = Omit<PlanInput, "now"> & { sample: boolean; unavailable: boolean };
export type TransferPlan = ReturnType<typeof projectTransfers>;
export type ProjectionSnapshot = {
  now: number;
  plan?: TransferPlan;
  error?: string;
  index?: number;
  field?: "amount" | "recipient";
};

/** Scrubbing previews a duration from now. Jumping to a recorded payment
 * or grant expiry previews an exact instant, even as the clock advances.
 * A pinned instant becomes "Now" once it has passed. */
export type PreviewTime = { offset: number; pinnedAt?: number };

export function timeAt(cursor: PreviewTime, now: number) {
  const remaining = cursor.pinnedAt === undefined ? cursor.offset : cursor.pinnedAt - now;
  if (!Number.isFinite(remaining)) return 0;
  return Math.min(DAY, Math.max(0, Math.round(remaining)));
}

export function jumpCursor(when: number, now: number, input: Pick<ProjectionInput, "sample" | "policy">): PreviewTime {
  const offset = timeAt({ offset: when - now }, now);
  const fixed = !input.sample || input.policy.agents.some(g => g.expiresAt === when);
  return { offset, pinnedAt: fixed && offset > 0 ? now + offset : undefined };
}

export function sampleHistory(now: number): SpendRecord[] {
  const hour = DAY / 24;
  return [
    { asset: "SUI", amount: "800000000", at: now - 22 * hour, proposalId: "sample-a" },
    { asset: "SUI", amount: "650000000", at: now - 16 * hour, proposalId: "sample-b" },
  ];
}

/** Instant and staged estimates always start with the same activity source. */
export function planInput(input: ProjectionInput, now: number): PlanInput {
  if (!input.sample && input.unavailable) {
    throw new Error("Saved history is unavailable. Choose sample history to rehearse.");
  }
  return {
    policy: input.policy, now, requests: input.requests,
    spendHistory: input.sample ? sampleHistory(now) : input.spendHistory,
    replayLog: input.sample ? [] : input.replayLog,
  };
}

export function sameInputs(a: ProjectionInput, b: ProjectionInput) {
  return a.requests === b.requests && a.policy === b.policy && a.sample === b.sample &&
    (a.sample || (a.spendHistory === b.spendHistory && a.replayLog === b.replayLog && a.unavailable === b.unavailable));
}

function rebase(plan: TransferPlan, now: number): TransferPlan {
  // Between two absolute boundaries, only the initial position moves.
  // Keep each projected decision's evaluation time consistent with its frame.
  const current: ProjectionFrame = { ...plan.current, at: now, rows: plan.current.rows.map(row => ({
    ...row, decision: { ...row.decision, evaluatedAt: now },
  })) };
  return { ...plan, current, frames: [current, ...plan.frames.slice(1)], firstFit: current.fits ? current : plan.firstFit };
}

/** One projection shared by the chart, the 3D dial and the map controls.
 * Reuse the complete policy pass until an input changes, a historical record
 * leaves the rolling window, or a guardian expiry crosses a relevant boundary. */
export function createProjectionReader(project = projectTransfers) {
  let prior: ProjectionInput | undefined;
  let snapshot: ProjectionSnapshot | undefined;
  let until = 0;
  let lastClock = 0;
  return function read(input: ProjectionInput, now: number): ProjectionSnapshot {
    if (snapshot && prior && sameInputs(prior, input) && now >= lastClock && (now === lastClock || now < until)) {
      lastClock = now;
      if (!input.sample && snapshot.plan && snapshot.now !== now) snapshot = { now, plan: rebase(snapshot.plan, now) };
      return snapshot;
    }
    prior = { ...input };
    lastClock = now;
    until = Infinity;
    try {
      if (!input.sample) {
        if (input.unavailable) throw new Error("Saved history is unavailable. Choose sample history to rehearse.");
        const future = [...input.spendHistory, ...input.replayLog].filter(r => r.at > now);
        if (future.length > 0) {
          until = future.reduce((t, r) => Math.min(t,r.at), Infinity);
          throw new Error("Some recorded activity is ahead of this device’s clock. Check the time or use sample history.");
        }
      }
      const plan = project(planInput(input, now));
      if (!input.sample && plan.frames[1]) until = plan.frames[1].at;
      for (const grant of input.policy.agents) {
        const expiry = grant.expiresAt;
        if (!expiry || expiry <= now || !input.requests.some(r => r.agent === grant.agentId)) continue;
        // A grant outside today's forecast can move onto the rightmost edge.
        // In sample mode releases are relative and grant dates are absolute.
        if (expiry > now + DAY) until = Math.min(until, expiry - DAY);
        else if (input.sample) until = now;
      }
      return snapshot = { plan, now };
    } catch (e) {
      return snapshot = {
        now, error: e instanceof Error ? e.message : "Check the transfer details.",
        field: e instanceof DraftError ? e.field : undefined,
        index: e instanceof DraftError ? e.index : undefined,
      };
    }
  };
}
