import {
  isExecutable, type PolicyDecision, type ProjectionFrame,
} from "../../../../packages/policy/src/index.ts";

export type LabInstant = {
  frame: ProjectionFrame;
  now: number;
  offset: number;
  pinned: boolean;
};

/** A blocked request consumes nothing, even if the amount would fit.
 * The shortfall is relative to the displayed allowance, floored at zero. */
export function allowanceResult(amount: bigint, before: bigint, decision: PolicyDecision) {
  return {
    before,
    after: isExecutable(decision) ? before - amount : before,
    shortfall: amount > before ? amount - before : 0n,
    decision: decision.decision,
    blockers: decision.failures.filter(r => r.status === "fail").map(r => r.title),
    approval: decision.failures.some(r => r.id === "HUMAN_APPROVAL" && r.status === "warn"),
  };
}

/** Presentation only. Copy the displayed instant and the actual local decision.
 * Leave out addresses, identifiers, rule evidence and the rest of the plan.
 * Compare order has two schedules, so its hidden slider must never supply a row. */
export function describeHandoff(
  selected: number, sample: boolean, instant: LabInstant | undefined,
  local: { amount: bigint; ceiling: bigint; spent: bigint; decision: PolicyDecision },
) {
  const { amount, ceiling, spent, decision } = local;
  const before = ceiling > spent ? ceiling - spent : 0n;
  const review = { ...allowanceResult(amount, before, decision), spent, at: decision.evaluatedAt };
  const row = instant?.frame.rows[selected];
  const forecast = instant && row ? {
    ...allowanceResult(row.amount, row.before, row.decision),
    spent: instant.frame.spent,
    offset: instant.offset,
    pinnedAt: instant.pinned ? instant.now + instant.offset : undefined,
    priorities: instant.frame.rows.slice(0, selected).flatMap((r, index) => r.counted ? [index + 1] : []),
    prioritySpend: instant.frame.left - row.before,
  } : undefined;
  return { number: selected + 1, sample, forecast, review };
}
