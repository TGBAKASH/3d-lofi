import type { StageComparison, StageRow } from "../../../../packages/policy/src/index.ts";

/** Pick the first trade-off in original request order. A flexible sequence
 * can lose as well as gain a fit, even with the same total request count. */
export function orderTradeOff(plan: StageComparison, when: (at: number) => string) {
  const { strict, flexible } = plan;
  const gain = flexible.rows.find(row => {
    const prior = strict.rows[row.index]!;
    return row.at !== null && (prior.at === null || row.at < prior.at);
  });
  const loss = strict.rows.find(row => {
    const alternate = flexible.rows[row.index]!;
    return row.at !== null && (alternate.at === null || row.at < alternate.at);
  });
  const change = (row: StageRow, alternate: StageRow) => {
    const key = "#" + (row.index + 1);
    if (row.at === null) return key + " would fit " + (alternate.at === plan.now ? "now" : "at " + when(alternate.at!));
    if (alternate.at === null) return key + " would no longer fit within 24h";
    const label = (at: number) => at === plan.now ? "now" : when(at);
    return key + " moves from " + label(row.at) + " to " + label(alternate.at);
  };
  const points: string[] = [];
  if (gain) points.push(change(strict.rows[gain.index]!, gain));
  if (loss) points.push(change(loss, flexible.rows[loss.index]!));
  if (points.length) return "With flexible order, " + points.join(" and ") + ".";
  if (!strict.count) return "Neither approach finds a fit in the next 24 hours. Select a request to see why.";
  return "Both approaches fit the same requests at the same times.";
}

export function rowLabel(row: StageRow, when: (at: number) => string) {
  if (row.status === "fits") return when(row.at);
  if (row.status === "behind") return "Behind #" + (row.blockedBy + 1);
  if (row.status === "duplicate") return "Repeat of #" + (row.blockedBy + 1);
  return "Blocked";
}

export function explainStage(row: StageRow) {
  if (row.status === "behind") return "Waiting for #" + (row.blockedBy + 1) + ". Its position prevents a separate check at the end of this estimate.";
  if (row.status === "duplicate") return "Same amount and recipient as #" + (row.blockedBy + 1) + ". This estimate counts the payment only once.";
  if (row.status === "blocked") return row.decision.failures.filter(f => f.status === "fail").map(f => f.detail).join(" ");
  if (row.wait?.reason === "order") return "Initially waiting for #" + (row.wait.index + 1) + " in the list.";
  if (row.wait?.reason === "policy") {
    const failed = row.wait.decision.failedRuleIds;
    if (failed.includes("DAILY_LIMIT") && failed.includes("REPLAY_PROTECTION")) return "Initially held by both the spending limit and a duplicate check.";
    if (failed.includes("DAILY_LIMIT")) return "Initially over the rolling limit.";
    if (failed.includes("REPLAY_PROTECTION")) return "Initially held by a matching payment in the 24-hour window.";
  }
  return "";
}
