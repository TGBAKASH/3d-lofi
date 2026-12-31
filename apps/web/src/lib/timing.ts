import { DAY, type DecisionKind, type ProjectionFrame } from "../../../../packages/policy/src/index.ts";

/** Absolute epoch milliseconds. The start is always included. The final
 * instant is included only if the projection still fits at exactly +24h. */
export interface TimingInterval {
  start: number;
  end: number;
  endInclusive: boolean;
  requiresApproval: boolean;
}

export function containsTime(interval: TimingInterval, at: number) {
  return at >= interval.start && (at < interval.end || (interval.endInclusive && at === interval.end));
}

export interface RequestAllowance {
  /** MIST available immediately before and after the selected request. */
  before: bigint;
  after: bigint;
  /** Zero-based positions that consume allowance ahead of this request. */
  priorities: { index: number; amount: bigint }[];
}

export interface TimingChange extends RequestAllowance {
  at: number;
  counted: boolean;
  decision: DecisionKind;
  /** Gross MIST leaving the historical window, before the plan is applied. */
  released: bigint;
  allowanceChanged: boolean;
  rulesChanged: boolean;
  prioritiesChanged: boolean;
}

export interface TimingAnalysis extends RequestAllowance {
  now: number;
  horizon: number;
  requests: TimingInterval[][];
  plan: TimingInterval[];
  next?: TimingChange;
}

function allowance(frame: ProjectionFrame, selected: number): RequestAllowance {
  const { before, after } = frame.rows[selected]!;
  const priorities = frame.rows.slice(0, selected).flatMap((row, index) =>
    row.counted ? [{ index, amount: row.amount }] : []);
  return { before, after, priorities };
}

function extend(intervals: TimingInterval[], start: number, end: number, endInclusive: boolean, requiresApproval: boolean) {
  const last = intervals.at(-1);
  if (last && last.end === start && last.requiresApproval === requiresApproval) {
    last.end = end;
    last.endInclusive = endInclusive;
  } else {
    intervals.push({ start, end, endInclusive, requiresApproval });
  }
}

/** Read existing projection decisions in order. The cursor affects the
 * allowance and next change only. Intervals always span the full horizon. */
export function analyzeTiming(
  frames: readonly ProjectionFrame[], selected: number, at = frames[0]?.at,
): TimingAnalysis {
  const first = frames[0];
  if (!first || !Number.isInteger(selected) || !first.rows[selected]) {
    throw new RangeError("Select a request in a non-empty projection.");
  }
  const now = first.at;
  const horizon = now + DAY;
  if (at === undefined || !Number.isSafeInteger(at) || at < now || at > horizon) {
    throw new RangeError("Choose a time inside the 24-hour projection.");
  }

  const requests = first.rows.map((): TimingInterval[] => []);
  const plan: TimingInterval[] = [];
  let current = first;
  let next: TimingChange | undefined;
  for (const [i, frame] of frames.entries()) {
    const following = frames[i + 1];
    if (frame.rows.length !== requests.length || !Number.isSafeInteger(frame.at) ||
        frame.at > horizon || (following && following.at <= frame.at)) {
      throw new RangeError("Projection frames must be ordered, in range and share one request list.");
    }
    const end = following?.at ?? horizon;
    let requiresApproval = false;
    for (const [index, row] of frame.rows.entries()) {
      if (!row.counted) continue;
      requiresApproval ||= row.decision.requiresHumanApproval;
      extend(requests[index]!, frame.at, end, !following, row.decision.requiresHumanApproval);
    }
    if (frame.fits) extend(plan, frame.at, end, !following, requiresApproval);
    if (frame.at <= at) {
      current = frame;
    } else if (!next) {
      const previous = current.rows[selected]!;
      const row = frame.rows[selected]!;
      const failures = previous.decision.failedRuleIds;
      const allowanceChanged = row.before !== previous.before;
      const rulesChanged = row.counted !== previous.counted || row.decision.decision !== previous.decision.decision ||
        failures.length !== row.decision.failedRuleIds.length || failures.some(id => !row.decision.failedRuleIds.includes(id));
      // A change to a later request or a release entirely consumed by earlier
      // requests need not alter this request's available amount or policy result.
      if (!allowanceChanged && !rulesChanged) continue;
      const prioritiesChanged = current.rows.some((prior, j) => j < selected && prior.counted !== frame.rows[j]!.counted);
      next = {
        at: frame.at, ...allowance(frame, selected), counted: row.counted, decision: row.decision.decision,
        released: frame.released, allowanceChanged, rulesChanged, prioritiesChanged,
      };
    }
  }
  return { now, horizon, requests, plan, ...allowance(current, selected), next };
}
