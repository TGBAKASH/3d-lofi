import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DAY, MAX_U64, createDefaultPolicy, createSuiProposal, frameAt, intentFingerprint, projectTransfers,
  type PlanInput, type TransferDraft,
} from "../../../packages/policy/src/index.ts";
import { analyzeTiming, containsTime } from "../src/lib/timing.ts";

const now = Date.UTC(2026, 11, 25, 12, 23, 57, 123);
const hour = DAY / 24;
const horizon = now + DAY;
const request = (amount: string, agent: TransferDraft["agent"] = "GLACIER"): TransferDraft =>
  ({ amount, agent, recipient: "0xabc" });
const spend = (amount: bigint, release: number) =>
  ({ asset: "SUI", amount: String(amount), at: now - DAY + release, proposalId: `payment-${release}` });

function plan(...requests: TransferDraft[]): PlanInput {
  const policy = createDefaultPolicy({ vaultId: "v", owner: "0x1", allowedRecipients: ["0xabc"], allowedPackages: [] });
  return { now, requests, policy, spendHistory: [], replayLog: [] };
}

test("a higher priority request can close an opening and a later release can restore it", () => {
  const p = plan(request("0.9"), request("0.4", "RIPPLE"));
  p.spendHistory = [spend(450_000_000n, hour), spend(950_000_000n, 3 * hour)];
  const { frames } = projectTransfers(p);
  const original = structuredClone(frames);
  const timing = analyzeTiming(frames, 1);
  assert.deepEqual(timing.requests, [
    [{ start: now + hour, end: horizon, endInclusive: true, requiresApproval: true }],
    [
      { start: now, end: now + hour, endInclusive: false, requiresApproval: false },
      { start: now + 3 * hour, end: horizon, endInclusive: true, requiresApproval: false },
    ],
  ]);
  assert.deepEqual(timing.plan, [
    { start: now + 3 * hour, end: horizon, endInclusive: true, requiresApproval: true },
  ]);
  assert.equal(timing.before, 600_000_000n);
  assert.equal(timing.after, 200_000_000n);
  assert.deepEqual(timing.priorities, []);
  assert.deepEqual(timing.next, {
    at: now + hour, before: 150_000_000n, after: 150_000_000n,
    counted: false, decision: "BLOCKED", released: 450_000_000n,
    allowanceChanged: true, rulesChanged: true, prioritiesChanged: true,
    priorities: [{ index: 0, amount: 900_000_000n }],
  });
  const inside = analyzeTiming(frames, 1, now + hour);
  assert.deepEqual(inside.priorities, timing.next!.priorities);
  assert.equal(inside.before, inside.after);
  assert.equal(inside.next?.at, now + 3 * hour);
  assert.equal(inside.next?.prioritiesChanged, false);
  assert.deepEqual(inside.requests, timing.requests);
  assert.deepEqual(frames, original);

  const reordered = projectTransfers({ ...p, requests: [...p.requests].reverse() });
  const first = analyzeTiming(reordered.frames, 0);
  assert.deepEqual(first.requests[0], [{ start: now, end: horizon, endInclusive: true, requiresApproval: false }]);
  assert.equal(first.next?.allowanceChanged, true);
  assert.equal(first.next?.rulesChanged, false);
  assert.equal(first.next?.after, 650_000_000n);
});

test("an opening at the exact horizon contains that instant only", () => {
  const p = plan(request("0.5"));
  p.spendHistory = [spend(1_600_000_000n, DAY)];
  const { frames } = projectTransfers(p);
  const timing = analyzeTiming(frames, 0, horizon - 1);
  assert.deepEqual(timing.plan, [{ start: horizon, end: horizon, endInclusive: true, requiresApproval: true }]);
  assert.deepEqual(timing.requests[0], timing.plan);
  assert.equal(containsTime(timing.plan[0]!, horizon - 1), false);
  assert.equal(containsTime(timing.plan[0]!, horizon), true);
  assert.equal(containsTime(timing.plan[0]!, horizon + 1), false);
  assert.equal(timing.next?.at, horizon);
  assert.equal(analyzeTiming(frames, 0, horizon).next, undefined);
});

test("a grant expiring at +24h excludes the last instant and only changes the rules", () => {
  const p = plan(request("0.25"));
  p.policy.agents[0]!.expiresAt = horizon;
  const { frames } = projectTransfers(p);
  const timing = analyzeTiming(frames, 0);
  assert.deepEqual(timing.plan, [{ start: now, end: horizon, endInclusive: false, requiresApproval: false }]);
  assert.equal(containsTime(timing.plan[0]!, horizon - 1), true);
  assert.equal(containsTime(timing.plan[0]!, horizon), false);
  assert.equal(timing.next?.allowanceChanged, false);
  assert.equal(timing.next?.rulesChanged, true);
  assert.equal(timing.next?.after, 2_000_000_000n);
});

test("irrelevant changes and releases absorbed by earlier requests are skipped", () => {
  const p = plan(request("0.5"), request("0.6", "ROUTER"), request("0.1", "SENTINEL"));
  p.policy.agents.find(g => g.agentId === "SENTINEL")!.expiresAt = now + 1;
  const prior = createSuiProposal(p.requests[0]!, { id: "a", nonce: "n", createdAt: now - DAY + 100, vaultId: "v" });
  p.replayLog = [{ at: prior.createdAt, proposalId: prior.id, nonce: prior.nonce, fingerprint: intentFingerprint(prior) }];
  p.spendHistory = [spend(500_000_000n, 100), spend(1_000_000_000n, 101)];
  const { frames } = projectTransfers(p);
  assert.deepEqual(frames.map(f => f.at - now), [0, 1, 100, 101]);
  const timing = analyzeTiming(frames, 1);
  assert.equal(timing.next?.at, now + 101);
  assert.equal(timing.next?.before, 1_500_000_000n);
  assert.equal(analyzeTiming(frames, 1, now + 100).priorities[0]!.index, 0);
  assert.equal(analyzeTiming(frames, 0).next?.at, now + 100);
  assert.equal(analyzeTiming(frames, 2).next?.at, now + 1);
});

test("a duplicate never counts and later blockers remain visible even with the same outcome", () => {
  const p = plan(request("0.25"), request("0.250", "ROUTER"));
  p.policy.agents.find(g => g.agentId === "ROUTER")!.expiresAt = now + 71;
  const { frames } = projectTransfers(p);
  const timing = analyzeTiming(frames, 1);
  assert.deepEqual(timing.requests[1], []);
  assert.deepEqual(timing.plan, []);
  assert.equal(timing.next?.at, now + 71);
  assert.equal(timing.next?.decision, "BLOCKED");
  assert.equal(timing.next?.rulesChanged, true);
  assert.equal(timing.next?.allowanceChanged, false);
  assert.equal(analyzeTiming(frames, 0).next, undefined);
});

test("the request and plan intervals agree with frames on either side of every event", () => {
  const p = plan(request("0.9"), request("0.1"), request("0.5", "RIPPLE"));
  p.policy.agents.find(g => g.agentId === "RIPPLE")!.expiresAt = now + hour + 1;
  p.spendHistory = [spend(1_000_000_000n, hour), spend(500_000_000n, DAY)];
  const { frames } = projectTransfers(p);
  const timing = analyzeTiming(frames, 2);
  assert.deepEqual(timing.plan, [{ start: now + hour, end: now + hour + 1, endInclusive: false, requiresApproval: true }]);
  for (const event of frames) {
    for (const at of [event.at - 1, event.at, event.at + 1]) {
      if (at < now || at > horizon) continue;
      const frame = frameAt(frames, at);
      assert.equal(timing.plan.some(i => containsTime(i, at)), frame.fits);
      frame.rows.forEach((row, j) => {
        assert.equal(timing.requests[j]!.some(i => containsTime(i, at)), row.counted);
      });
    }
  }
});

test("the selected allowance preserves one MIST even at the maximum Move amount", () => {
  const p = plan(request("18446744073.709551614"), request("0.000000001"));
  p.policy.dailyMax.SUI = p.policy.maxPerTx.SUI = String(MAX_U64);
  const timing = analyzeTiming(projectTransfers(p).frames, 1);
  assert.deepEqual(timing.priorities, [{ index: 0, amount: MAX_U64 - 1n }]);
  assert.equal(timing.before, 1n);
  assert.equal(timing.after, 0n);
});

test("empty, out-of-order and out-of-range inputs cannot imply a fitting request", () => {
  const p = plan(request("0.5"));
  p.spendHistory = [spend(1n, 100)];
  const { frames } = projectTransfers(p);
  assert.throws(() => analyzeTiming([], 0), RangeError);
  assert.throws(() => analyzeTiming(frames, 1), RangeError);
  assert.throws(() => analyzeTiming(frames, 0, now - 1), RangeError);
  assert.throws(() => analyzeTiming(frames, 0, horizon + 1), RangeError);
  assert.throws(() => analyzeTiming([...frames].reverse(), 0), RangeError);
});
