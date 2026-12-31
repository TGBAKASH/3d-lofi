import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import {
  AGENT_IDS, MAX_REQUESTS, MAX_U64, createDefaultPolicy, evaluatePolicy, forecast, frameAt, intentFingerprint,
  normalizeSuiAddress, projectTransfers, toBaseUnits, type PlanInput, type Proposal, type TransferDraft,
} from "../src/index.ts";

const now = Date.UTC(2026, 11, 25, 18, 15, 27, 355);
const day = 24 * 60 * 60 * 1000;

function plan(requests: TransferDraft[]): PlanInput {
  const policy = createDefaultPolicy({
    vaultId: "local", owner: "0x1", allowedRecipients: ["0xabc", "0xdef"], allowedPackages: [],
  });
  return { policy, requests, now, spendHistory: [], replayLog: [] };
}

// Build the input to the policy engine independently of the draft helpers.
// Preview IDs appear in the engine's duplicate-intent explanations.
function proposalFor(draft: TransferDraft, index: number): Proposal {
  const id = `preview-${now}-${index}`;
  const recipient = normalizeSuiAddress(draft.recipient);
  const amount = toBaseUnits(draft.amount, "SUI")!;
  return {
    id, nonce: id, agentId: draft.agent, vaultId: "local", createdAt: now,
    declared: { action: "transfer", asset: "SUI", amount, recipient },
    intent: { action: "transfer", commands: [{ kind: "transfer", asset: "SUI", amount, to: recipient }] },
  };
}

/** Rebuild the whole ledger for a single instant, without running sums or replay preselection. */
function literal(input: PlanInput, at: number) {
  const policy = { ...input.policy, requireSimulation: false };
  // Future-dated records were never part of the snapshot, even when looking ahead.
  const spendHistory = input.spendHistory.filter(s => s.at <= now);
  const replayLog = input.replayLog.filter(r => r.at <= now);
  const spentAt = (time: number) => spendHistory
    .filter(s => s.asset === "SUI" && time >= s.at && time - s.at < day)
    .reduce((sum, s) => sum + BigInt(s.amount), 0n);
  const spent = spentAt(at);
  const released = at === now ? 0n : spentAt(at - 1) - spent;
  const ceiling = BigInt(policy.dailyMax.SUI!);
  const allowance = () => {
    const used = spentAt(at);
    return ceiling > used ? ceiling - used : 0n;
  };
  const left = allowance();
  const rows = input.requests.map((draft, index) => {
    const proposal = proposalFor(draft, index);
    const amount = BigInt(proposal.declared.amount!);
    const before = allowance();
    const decision = evaluatePolicy({ policy, proposal, spendHistory, replayLog, now: at });
    const counted = decision.decision === "ALLOWED" || decision.decision === "NEEDS_HUMAN_APPROVAL";
    if (counted) {
      spendHistory.push({ asset: "SUI", amount: String(amount), at, proposalId: proposal.id });
      replayLog.push({ at, proposalId: proposal.id, nonce: proposal.nonce, fingerprint: decision.fingerprint });
    }
    return { before, after: allowance(), amount, counted, decision };
  });
  return { at, spent, released, left, remaining: allowance(), projected: spentAt(at) - spent, rows, fits: rows.every(r => r.counted) };
}

function compare(input: PlanInput) {
  const snapshot = structuredClone(input);
  const result = projectTransfers(input);
  const times = result.frames.map(f => f.at);
  assert.deepEqual(times, [...new Set(times)].sort((a, b) => a - b));
  assert.equal(result.current.at, now);
  assert.equal(result.ceiling, BigInt(input.policy.dailyMax.SUI!));
  // Probe independently of the returned frames so missing change points fail too.
  const probes = new Set([now, now + day]);
  const events = [
    ...input.spendHistory.map(s => s.at + day),
    ...input.replayLog.map(r => r.at + day),
    ...input.policy.agents.flatMap(g => g.expiresAt === undefined ? [] : [g.expiresAt]),
  ];
  assert.ok(times.every(t => t === now || (t > now && t <= now + day && events.includes(t))));
  for (const t of events) {
    for (const at of [t - 1, t, t + 1]) {
      if (at >= now && at <= now + day) probes.add(at);
    }
  }
  let firstFit: number | undefined;
  for (const at of [...probes].sort((a, b) => a - b)) {
    const expected = literal(input, at);
    if (expected.fits) firstFit ??= at;
    const actual = frameAt(result.frames, at);
    // Between changes the view keeps the previous event's timestamp and release.
    if (at !== actual.at) {
      assert.equal(expected.released, 0n);
      expected.at = actual.at;
      expected.released = actual.released;
      for (const row of expected.rows) row.decision.evaluatedAt = actual.at;
    }
    assert.deepEqual(actual, expected);
  }
  assert.equal(result.firstFit?.at, firstFit);
  assert.deepEqual(input, snapshot);
  return result;
}

describe("projection and per-spend policy evaluation", () => {
  it("opens for one millisecond between a simultaneous release and a grant expiry", () => {
    const p = plan([{ agent: "GLACIER", recipient: "0xabc", amount: "0.5" }]);
    const opening = now + 2 * 60 * 60 * 1000;
    p.policy.agents[0]!.expiresAt = opening + 1;
    p.spendHistory = [
      { asset: "SUI", amount: "500000000", at: opening - day, proposalId: "prior" },
      { asset: "SUI", amount: "800000000", at: now, proposalId: "a" },
      { asset: "SUI", amount: "700000000", at: now, proposalId: "b" },
      { asset: "USDC", amount: "12345678", at: now - 777, proposalId: "usdc" },
    ];
    p.replayLog = [
      { at: opening - day, proposalId: "prior", nonce: "prior", fingerprint: intentFingerprint(proposalFor(p.requests[0]!, 0)) },
    ];
    const { frames, firstFit } = compare(p);
    expect(frames.map(f => f.at)).toEqual([now, opening, opening + 1, now + day]);
    expect(firstFit?.at).toBe(opening);
    expect(firstFit?.remaining).toBe(0n);
  });

  it("keeps full precision across the u64 ceiling and a previously over-limit ledger", () => {
    const p = plan([
      { agent: "SENTINEL", recipient: "0xabc", amount: "0.000000001" },
      { agent: "ROUTER", recipient: "0xdef", amount: "18446744073.709551614" },
    ]);
    p.policy.maxPerTx.SUI = p.policy.dailyMax.SUI = String(MAX_U64);
    p.spendHistory = [
      { asset: "SUI", amount: String(MAX_U64 - 1n), at: now - day + 2, proposalId: "a" },
      { asset: "SUI", amount: "2", at: now - day + 1, proposalId: "b" },
    ];
    const { current, frames, firstFit } = compare(p);
    expect(current.spent).toBe(MAX_U64 + 1n);
    expect(frames[1]!.projected).toBe(1n);
    expect(firstFit?.projected).toBe(MAX_U64);
    expect(firstFit?.remaining).toBe(0n);
  });

  it("matches fresh decisions on seeded histories, priorities and repeated requests", () => {
    let seed = 20261225;
    const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
    const offsets = [-1, 0, 1, 2, 60_123, day / 3, day - 1, day, day + 1];
    const amounts = [".000000001", "0.15", ".499999999", ".5", ".500000001", ".75", "1", "1.01"];
    for (let trial = 0; trial < 32; trial++) {
      const requests = Array.from({ length: 1 + trial % MAX_REQUESTS }, () => ({
        agent: pick(AGENT_IDS), recipient: pick(["0xabc", "0x00ABC", "0xdef", "0x987"]), amount: pick(amounts),
      }));
      if (requests.length > 1 && trial % 2 === 1) requests[1] = { ...requests[0]!, agent: "SENTINEL" };
      const p = plan(requests);
      p.policy.dailyMax.SUI = pick(["1000000000", "2000000000", "3500000000"]);
      p.policy.paused = trial % 13 === 0;
      p.policy.agents[1]!.maxPerTx = { SUI: "500000000" };
      p.policy.agents[2]!.allowedRecipients = ["0xabc"];
      for (const g of p.policy.agents) g.expiresAt = now + pick(offsets);
      for (let i = 0; i < 10; i++) {
        const at = now - day + pick(offsets);
        const draft = pick(requests);
        const asset = pick(["SUI", "SUI", "USDC", "WAL"]);
        const amount = asset === "SUI" && i % 2 ? draft.amount : pick(["0.10", "0.25", "0.35"]);
        const proposalId = `prior-${i}`;
        p.spendHistory.push({ asset, amount: toBaseUnits(amount, asset)!, at, proposalId });
        const fingerprint = asset === "SUI" && i % 2 ? intentFingerprint(proposalFor(draft, i)) : `other-${i}`;
        p.replayLog.push({ at, proposalId, nonce: proposalId, fingerprint });
      }
      compare(p);
    }
  });

  it("counts every spend in the active window even when the archive would retain only 120 entries", () => {
    const p = plan([{ agent: "GLACIER", recipient: "0xabc", amount: "0.5" }]);
    p.spendHistory = Array.from({ length: 250 }, (_, index) => ({
      asset: "SUI", amount: String(6_000_000 + index), proposalId: `historical-${index}`,
      at: now - day + (index % 10 + 1) * 60_000,
    }));
    const { current, firstFit } = compare(p);
    expect(current.spent).toBe(1_500_031_125n);
    expect(firstFit?.at).toBe(now + 60_000);
  });
});

describe("single-request change details", () => {
  const request: TransferDraft = { agent: "GLACIER", recipient: "0xabc", amount: "0.1" };

  it("updates the window total after a limit reduction even while allowance stays at zero", () => {
    const p = plan([request]);
    p.policy.dailyMax.SUI = "500000000";
    p.spendHistory = [
      { at: now - day + 10_000, asset: "SUI", amount: "400000000", proposalId: "first" },
      { at: now - day + 20_000, asset: "SUI", amount: "600000000", proposalId: "second" },
    ];
    const { changes } = forecast({ ...p, ...request });
    expect(changes.map(c => [c.at - now, c.spent, c.left])).toEqual([
      [0, 1_000_000_000n, 0n], [10_000, 600_000_000n, 0n], [20_000, 0n, 500_000_000n],
    ]);
    expect(changes[1]!.failures).toEqual(literal(p, now + 10_000).rows[0]!.decision.failures);
  });

  it("refreshes the matching prior record while a duplicate is still blocked", () => {
    const p = plan([request]);
    const fingerprint = intentFingerprint(proposalFor(request, 0));
    p.replayLog = [
      { at: now - day + 100, fingerprint, proposalId: "earlier", nonce: "a" },
      { at: now - day + 200, fingerprint, proposalId: "later", nonce: "b" },
    ];
    const { changes } = forecast({ ...p, ...request });
    expect(changes.map(c => [c.at - now, c.decision])).toEqual([[0, "BLOCKED"], [100, "BLOCKED"], [200, "ALLOWED"]]);
    expect(changes[1]!.failures).toEqual(literal(p, now + 100).rows[0]!.decision.failures);
  });
});
