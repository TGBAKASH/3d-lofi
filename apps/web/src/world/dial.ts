import { DAY, type DecisionKind, type ProjectionFrame } from "../../../../packages/policy/src/index.ts";

export type Band = { start: number; end: number; result: DecisionKind };
export const DAY_ARC = Math.PI * 2;
export const dialColor: Record<DecisionKind, number> = {
  ALLOWED: 0x4de2ce, NEEDS_HUMAN_APPROVAL: 0xffb24c,
  INSUFFICIENT_INFORMATION: 0xb4c6d1, BLOCKED: 0xff6554, SIMULATION_FAILED: 0xff6554,
};

/** Collapse unrelated changes without losing the exact instant when this
 * request starts or stops fitting. The range control still exposes +24h. */
export function dialBands(frames: readonly ProjectionFrame[], selected: number): Band[] {
  const bands: Band[] = [];
  if (!frames.length) return bands;
  const start = frames[0]!.at;
  for (const frame of frames) {
    const offset = frame.at - start;
    const result = frame.rows[selected]?.decision.decision;
    if (offset >= DAY || !result || bands.at(-1)?.result === result) continue;
    if (bands.length) bands.at(-1)!.end = offset;
    bands.push({ start: offset, end: DAY, result });
  }
  return bands;
}

/** In the local XY plane of the Gate clock, twelve o'clock is now.
 * Round free selections to quarters, preferring a nearby actual event. */
export function pickTime(x: number, y: number, changes: readonly number[]) {
  const phase = Math.atan2(x, y) / DAY_ARC;
  const t = ((phase + 1) % 1) * DAY;
  const step = DAY / 96;
  let closest = Math.round(t / step) * step;
  let best = step / 2;
  for (const at of changes) {
    const d = Math.abs(at - t);
    if (d <= best) { best = d; closest = at; }
  }
  return closest;
}
