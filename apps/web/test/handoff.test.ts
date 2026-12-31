import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDefaultPolicy, createSuiProposal, DAY, frameAt, projectTransfers, type TransferDraft,
} from "../../../packages/policy/src/index.ts";
import { sampleHistory } from "../src/lib/projection.ts";
import { describeHandoff } from "../src/lib/handoff.ts";
import { localReview } from "../src/lib/review.ts";

const now = 1_800_000_000_000;
const hour = DAY / 24;
function setup(amounts: string[], sample = true) {
  const policy = createDefaultPolicy({ vaultId: "test", owner: "0x1", allowedRecipients: ["0xcc"], allowedPackages: [] });
  const requests: TransferDraft[] = amounts.map(amount => ({ agent: "GLACIER", recipient: "0xcc", amount }));
  const spendHistory = sampleHistory(now);
  const selected = requests.length - 1;
  function compare(offset: number, staged = false) {
    const input = { requests, now, policy, spendHistory, replayLog: [] };
    const frame = frameAt(projectTransfers(input).frames, now + offset);
    const proposal = createSuiProposal(requests[selected]!, { id: "transfer", nonce: "fresh", vaultId: policy.vaultId, createdAt: now });
    const recorded = sample ? [] : spendHistory;
    const local = localReview({ ...input, spendHistory: recorded }, proposal, now);
    const handoff = describeHandoff(selected, sample, staged ? undefined : { frame, offset, now, pinned: !sample }, {
      decision: local, amount: BigInt(proposal.declared.amount!), ceiling: BigInt(policy.dailyMax.SUI!),
      spent: recorded.reduce((sum, entry) => sum + BigInt(entry.amount), 0n),
    });
    // Neither full policy results nor any other draft data belong in the display snapshot.
    assert.doesNotMatch(JSON.stringify(handoff, (_, value) => typeof value === "bigint" ? String(value) : value),
      /0x|proposal|fingerprint|nonce|recipient|ruleResults/i);
    if (handoff.forecast) assert.equal(handoff.forecast.after, frame.rows[selected]!.after);
    return handoff;
  }
  return { requests, policy, compare };
}

test("the fresh local check uses one request and the browser's allowance", () => {
  const { compare } = setup(["0.75"]);
  const { forecast, review } = compare(0);
  assert(forecast);
  assert.deepEqual([forecast.before, forecast.shortfall, forecast.after], [550000000n, 200000000n, 550000000n]);
  assert.equal(forecast.approval, true);
  assert.deepEqual(forecast.blockers, ["Rolling daily limit"]);
  assert.equal(forecast.decision, "BLOCKED");
  assert.deepEqual([review.before, review.shortfall, review.after], [2000000000n, 0n, 1250000000n]);
  assert.deepEqual(review.blockers, []);
  assert.equal(review.decision, "NEEDS_HUMAN_APPROVAL");
});

test("selected time and earlier fitting requests determine forecast room, never the local decision", () => {
  const { compare } = setup(["0.95", "0.50", "0.10"]);
  const first = compare(0);
  const later = compare(2 * hour + 123);
  const last = compare(8 * hour);
  assert.deepEqual(first.forecast!.priorities, [2]);
  assert.deepEqual(later.forecast!.priorities, [1]);
  assert.deepEqual(last.forecast!.priorities, [1, 2]);
  assert.equal(later.forecast!.offset, 2 * hour + 123);
  assert.equal(later.forecast!.prioritySpend, 950000000n);
  assert.equal(last.forecast!.prioritySpend, 1450000000n);
  assert.equal(first.forecast!.shortfall, 50000000n);
  assert.equal(later.forecast!.before, 400000000n);
  assert.equal(last.forecast!.before, 550000000n);
  assert.deepEqual(first.review, later.review);
  assert.deepEqual(last.review, later.review);
  assert.equal(last.review.after, 1900000000n);
  assert.equal(compare(8 * hour, true).forecast, undefined);
});

test("a pinned forecast stays distinct from a blocked browser review and preserves millisecond precision", () => {
  const { policy, compare } = setup(["0.75"], false);
  policy.agents.find(g => g.agentId === "GLACIER")!.expiresAt = now + 2 * hour + 1;
  const { forecast, review } = compare(2 * hour);
  assert.equal(forecast!.pinnedAt, now + 2 * hour);
  assert.equal(forecast!.after, 600000000n);
  assert.equal(review.decision, "BLOCKED");
  assert.equal(review.spent, 1450000000n);
  const expired = compare(2 * hour + 1);
  assert.equal(expired.forecast!.pinnedAt, now + 2 * hour + 1);
  assert.equal(expired.forecast!.before, expired.forecast!.after);
  assert.deepEqual(expired.forecast!.blockers, ["Agent authorisation"]);
  assert.deepEqual(expired.review, review);
});

test("approval at the edited threshold remains separate from blockers and one MIST of shortfall", () => {
  const { policy, compare } = setup(["0.500000001"]);
  policy.humanApprovalAbove.SUI = "500000002";
  policy.dailyMax.SUI = "1950000000";
  const below = compare(0);
  assert.equal(below.forecast!.shortfall, 1n);
  assert.equal(below.forecast!.approval, false);
  assert.equal(below.review.approval, false);
  assert.equal(below.review.after, 1449999999n);
  policy.humanApprovalAbove.SUI = "500000001";
  policy.paused = true;
  const at = compare(0);
  assert.equal(at.forecast!.approval, true);
  assert.equal(at.review.approval, true);
  assert.equal(at.review.decision, "BLOCKED");
  assert.equal(at.review.after, at.review.before);
  assert.deepEqual(at.review.blockers, ["Emergency suspension"]);
  policy.dailyMax.SUI = "0";
  assert.equal(compare(0).forecast!.shortfall, 500000001n);
});
