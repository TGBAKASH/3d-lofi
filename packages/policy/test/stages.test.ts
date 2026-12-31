import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { compareStages, type StageEstimate, type StageRow, type StageWait } from "../src/stages.ts";
import {
  AGENT_IDS, DAY, DraftError, MAX_REQUESTS, MAX_U64, createDefaultPolicy, evaluatePolicy, intentFingerprint,
  normalizeSuiAddress, projectTransfers, toBaseUnits, type PlanInput, type Proposal, type TransferDraft,
} from "../src/index.ts";

const now = 1_800_000_000_000;
const hour = DAY / 24;
const draft = (amount: string, recipient = "0xabc", agent: TransferDraft["agent"] = "GLACIER"): TransferDraft =>
  ({ amount, recipient, agent });
function plan(...requests: TransferDraft[]): PlanInput {
  const policy = createDefaultPolicy({
    vaultId: "local", owner: "0x1", allowedRecipients: ["0xabc", "0xdef"], allowedPackages: [],
  });
  return { policy, requests, now, spendHistory: [], replayLog: [] };
}

function request(input: PlanInput, index: number): Proposal {
  const item = input.requests[index]!;
  const amount = toBaseUnits(item.amount, "SUI")!;
  const recipient = normalizeSuiAddress(item.recipient);
  const id = `preview-${input.now}-${index}`;
  return {
    id, nonce: id, agentId: item.agent, createdAt: input.now, vaultId: input.policy.vaultId,
    declared: { action: "transfer", amount, asset: "SUI", recipient },
    intent: { action: "transfer", commands: [{ kind: "transfer", amount, asset: "SUI", to: recipient }] },
  };
}

/** Independent, literal event walk. Keep every ledger entry, check each
 * pending request again, and probe either side of every potential change,
 * including unrelated grants, other assets and unrelated replay expiries. */
function reference(input: PlanInput, strict: boolean): StageEstimate {
  const day = 86_400_000, end = input.now + day;
  const { spendHistory, replayLog, policy } = structuredClone(input);
  policy.requireSimulation = false;
  const requests = input.requests.map((_, i) => request(input, i));
  const times = new Set([input.now, end]);
  for (const t of [
    ...spendHistory.map(s => s.at + day), ...replayLog.map(r => r.at + day),
    ...policy.agents.map(g => g.expiresAt ?? 0),
  ]) {
    for (const probe of [t - 1, t, t + 1]) if (probe >= input.now && probe <= end) times.add(probe);
  }
  const available = (at: number) => {
    const active = spendHistory.filter(s => s.asset === "SUI" && s.at <= at && at - s.at < day);
    const rest = BigInt(policy.dailyMax.SUI!) - active.reduce((sum, s) => sum + BigInt(s.amount), 0n);
    return rest < 0n ? 0n : rest;
  };
  const rows: StageRow[] = [];
  const waiting: StageWait[] = [];
  for (const at of [...times].sort((a, b) => a - b)) {
    for (const [index, proposal] of requests.entries()) {
      if (rows[index]?.status === "fits") continue;
      const before = available(at);
      const amount = BigInt(proposal.declared.amount!);
      const common = { index, amount, before, after: before, wait: waiting[index] ?? null };
      const prior = rows.findIndex((other, n) => n < index && other?.status !== "fits");
      if (strict && prior !== -1) {
        const wait = waiting[index] ??= { at, reason: "order", index: prior, decision: null };
        rows[index] = { ...common, wait, at: null, decision: null, status: "behind", blockedBy: prior };
        continue;
      }
      const same = rows.findIndex((row, n) => row?.status === "fits" && row.amount === amount &&
        requests[n]!.declared.recipient === proposal.declared.recipient);
      if (same !== -1) {
        rows[index] = { ...common, at: null, decision: null, status: "duplicate", blockedBy: same };
        continue;
      }
      const decision = evaluatePolicy({ proposal, now: at, policy, spendHistory, replayLog });
      if (decision.decision === "ALLOWED" || decision.decision === "NEEDS_HUMAN_APPROVAL") {
        spendHistory.push({ at, amount: String(amount), asset: "SUI", proposalId: proposal.id });
        replayLog.push({ at, fingerprint: decision.fingerprint, nonce: proposal.nonce, proposalId: proposal.id });
        rows[index] = { ...common, at, after: available(at), status: "fits", decision, blockedBy: null };
      } else {
        const wait = waiting[index] ??= { at, reason: "policy", index: null, decision };
        rows[index] = { ...common, at: null, status: "blocked", decision, blockedBy: null, wait };
      }
    }
  }
  const fits = rows.filter(row => row.status === "fits");
  const instants = fits.map(row => row.at);
  return {
    rows, count: fits.length, total: fits.reduce((sum, row) => sum + row.amount, 0n),
    approvals: fits.filter(row => row.decision.requiresHumanApproval).length,
    firstAt: fits.length ? Math.min(...instants) : null, lastAt: fits.length ? Math.max(...instants) : null,
    remaining: available(end),
  };
}

function compare(input: PlanInput) {
  const original = structuredClone(input);
  const result = compareStages(input);
  assert.deepEqual(input, original);
  assert.deepEqual(result.strict, reference(input, true));
  assert.deepEqual(result.flexible, reference(input, false));
  assert.equal(result.requested, input.requests.reduce((sum, d) => sum + BigInt(toBaseUnits(d.amount, "SUI")!), 0n));
  assert.equal(result.now, input.now);
  assert.equal(result.horizon, input.now + DAY);
  assert.equal(result.ceiling, BigInt(input.policy.dailyMax.SUI!));
  const current = projectTransfers(input).current;
  assert.equal(result.spent, current.spent);
  assert.deepEqual(result.flexible.rows.map(r => r.at === input.now), current.rows.map(r => r.counted));
  return result;
}

describe("two local 24-hour estimates", () => {
  it("tracks waiting, approval, exact release times and independent histories for the two passes", () => {
    const p = plan(draft(".95"), draft(".5"));
    p.spendHistory = [
      { asset: "SUI", amount: "800000000", at: now - 22 * hour, proposalId: "a" },
      { asset: "SUI", amount: "650000000", at: now - 16 * hour, proposalId: "b" },
    ];
    const { strict, flexible } = compare(p);
    expect(strict.rows.map(r => r.at)).toEqual([now + 2 * hour, now + 8 * hour]);
    expect(flexible.rows.map(r => r.at)).toEqual([now + 8 * hour, now]);
    expect(strict.rows[0]!.wait?.decision?.failedRuleIds).toContain("DAILY_LIMIT");
    expect(strict.rows[1]!.wait).toMatchObject({ reason: "order", index: 0, at: now });
    expect(flexible.rows[1]!.wait).toBeNull();
    expect(strict).toMatchObject({ count: 2, approvals: 2, total: 1_450_000_000n, remaining: 550_000_000n });
    expect(flexible).toMatchObject({ count: 2, approvals: 2, total: 1_450_000_000n, remaining: 1_050_000_000n });
    for (const row of [...strict.rows, ...flexible.rows]) {
      expect(row.decision!.requiresHumanApproval).toBe(true);
      expect(row.decision!.ruleResults.find(r => r.id === "SIMULATION")!.status).toBe("warn");
    }
    expect(p.policy.requireSimulation).toBe(true);
  });

  it("separates a policy blocker from a request held behind it and counts later fits in priority order", () => {
    const p = plan(draft("0.1", "0x999"), draft("0.8"), draft("0.25"), draft("0.2"));
    p.policy.dailyMax.SUI = "1000000000";
    const { strict, flexible } = compare(p);
    expect(strict.rows.map(r => r.status)).toEqual(["blocked", "behind", "behind", "behind"]);
    expect(strict.rows[0]!.decision?.failedRuleIds).toContain("RECIPIENT_ALLOWLIST");
    expect(strict.rows[1]).toMatchObject({ at: null, blockedBy: 0, decision: null });
    expect(strict).toMatchObject({ firstAt: null, lastAt: null, count: 0, approvals: 0, total: 0n });
    expect(flexible.rows.map(r => r.at)).toEqual([null, now, now + DAY, now]);
    expect(flexible.rows[3]).toMatchObject({ before: 200_000_000n, after: 0n });
    expect(flexible.remaining).toBe(750_000_000n);
  });

  it("preserves a one-millisecond opening across multiple replay matches and simultaneous releases", () => {
    const p = plan(draft("0.7"));
    p.policy.dailyMax.SUI = "700000000";
    const opens = now + 101;
    p.policy.agents[0]!.expiresAt = opens + 1;
    p.spendHistory = [0, 1].map(() => ({ at: opens - DAY, asset: "SUI", amount: "350000000", proposalId: "p" }));
    const prop = request(p, 0);
    const fingerprint = intentFingerprint(prop);
    p.replayLog = [
      { at: opens - DAY - 2, fingerprint, nonce: "one", proposalId: "a" },
      { at: opens - DAY - 1, fingerprint, nonce: "two", proposalId: "b" },
      { at: opens - DAY, fingerprint: "different", nonce: prop.nonce, proposalId: "c" },
    ];
    expect(compare(p).strict.firstAt).toBe(opens);
    p.policy.agents[0]!.expiresAt = opens;
    const { strict } = compare(p);
    expect(strict.rows[0]!.wait?.decision?.failedRuleIds).toContain("REPLAY_PROTECTION");
    expect(strict.rows[0]!.decision?.failedRuleIds).toContain("AGENT_STATUS");
    expect(strict.count).toBe(0);
    expect(strict.approvals).toBe(0);
  });

  it("can lose a grant by taking a smaller request early", () => {
    const p = plan(draft(".8"), draft(".4", "0xdef", "RIPPLE"));
    p.policy.dailyMax.SUI = "1000000000";
    p.policy.agents[0]!.expiresAt = now + 3;
    p.spendHistory.push({ at: now - DAY + 2, amount: "600000000", asset: "SUI", proposalId: "prior" });
    const { strict, flexible } = compare(p);
    expect(strict.rows.map(r => r.at)).toEqual([now + 2, null]);
    expect(strict.rows[1]!.decision?.failedRuleIds).toContain("DAILY_LIMIT");
    expect(flexible.rows.map(r => r.at)).toEqual([null, now]);
    expect(flexible.rows[0]!.decision?.failedRuleIds).toContain("AGENT_STATUS");
    expect(flexible.total).toBeLessThan(strict.total);
  });

  it("counts distinct destinations with equal amounts while identical drafts stay out even at +24h", () => {
    const p = plan(draft(".500"), draft("0.50", "0x00ABC", "ROUTER"), draft("0.5", "0xdef"));
    p.policy.dailyMax.SUI = "500000000";
    const { strict, flexible } = compare(p);
    expect(strict.rows[1]).toMatchObject({ status: "duplicate", blockedBy: 0, at: null });
    expect(strict.rows[2]).toMatchObject({ status: "behind", blockedBy: 1, at: null });
    expect(flexible.rows.map(r => r.at)).toEqual([now, null, now + DAY]);
    expect(flexible.total).toBe(1_000_000_000n);
    p.policy.agents[0]!.enabled = false;
    const alternate = compare(p).flexible;
    expect(alternate.rows[1]!.at).toBe(now);
    expect(alternate.count).toBe(1);
  });

  it("handles the full u64 and spends above a reduced daily limit down to a single MIST", () => {
    const p = plan(draft("0.000000001"), draft("18446744073.709551614"));
    p.policy.dailyMax.SUI = p.policy.maxPerTx.SUI = String(MAX_U64);
    p.spendHistory = [
      { at: now - DAY + 1, amount: "2", asset: "SUI", proposalId: "a" },
      { at: now - DAY + 2, amount: String(MAX_U64 - 1n), asset: "SUI", proposalId: "b" },
    ];
    const { spent, strict } = compare(p);
    expect(spent).toBe(MAX_U64 + 1n);
    expect(strict.rows[0]).toMatchObject({ before: 1n, after: 0n, at: now + 1 });
    expect(strict.rows[1]).toMatchObject({ before: MAX_U64 - 1n, after: 0n, at: now + 2 });
    expect(strict.total).toBe(MAX_U64);
    expect(strict.remaining).toBe(0n);
  });

  it("treats an epoch-zero start as a real fit and can count more than u64 cumulatively", () => {
    const max = "18446744073.709551615";
    const p = plan(draft(max), draft(max, "0xdef"));
    p.now = 0;
    p.policy.dailyMax.SUI = p.policy.maxPerTx.SUI = String(MAX_U64);
    const { strict } = compare(p);
    expect(strict).toMatchObject({ total: 2n * MAX_U64, remaining: 0n, firstAt: 0, lastAt: DAY });
    p.policy.agents[0]!.expiresAt = DAY;
    expect(compare(p).strict.rows[1]!.status).toBe("blocked");
  });

  it("uses exact replay-only boundaries even with no spend history", () => {
    const p = plan(draft("0.31"), draft("0.39"));
    const fingerprint = intentFingerprint(request(p, 0));
    p.replayLog = [
      { at: now - DAY + 92, fingerprint, nonce: "a", proposalId: "first" },
      { at: now - DAY + 97, fingerprint, nonce: "b", proposalId: "second" },
      { at: now, fingerprint: "unrelated", nonce: "c", proposalId: "third" },
    ];
    const { strict, flexible } = compare(p);
    expect(strict.rows.map(r => r.at)).toEqual([now + 97, now + 97]);
    expect(flexible.rows.map(r => r.at)).toEqual([now + 97, now]);
    expect(flexible.rows[0]!.before).toBe(1_610_000_000n);
    expect(strict.rows[0]!.before).toBe(2_000_000_000n);
  });

  it("remembers the original wait even when a different request eventually stops strict order", () => {
    const p = plan(draft(".8"), draft("1.1"), draft(".2"));
    p.spendHistory = [{ at: now - DAY + 2, amount: "1400000000", asset: "SUI", proposalId: "prior" }];
    const { strict, flexible } = compare(p);
    expect(strict.rows[1]!.decision?.failedRuleIds).toContain("PER_TX_LIMIT");
    expect(strict.rows[2]).toMatchObject({ status: "behind", blockedBy: 1, wait: { reason: "order", index: 0 } });
    expect(flexible.rows[2]!.at).toBe(now);
  });
});

describe("input validation and independent checks", () => {
  it("keeps the draft index and field on malformed amounts and recipients", () => {
    for (const amount of ["", "-1", "0", "1e5", "0.0000000001", "18446744073.709551616"]) {
      const input = plan(draft("1"), draft(amount));
      expect(() => compareStages(input)).toThrow(DraftError);
      assert.throws(() => compareStages(input), { index: 1, field: "amount" });
    }
    assert.throws(() => compareStages(plan(draft("1", "0xxyz"))), { index: 0, field: "recipient" });
    expect(() => compareStages(plan())).toThrow(/1 and 8/);
    expect(() => compareStages(plan(...Array(MAX_REQUESTS + 1).fill(draft(".1"))))).toThrow(/1 and 8/);
  });

  it("refuses future records, bad timestamps and malformed history instead of inferring zero spending", () => {
    const p = plan(draft("0.1"));
    const spend = { at: now, asset: "SUI", amount: "5", proposalId: "past" };
    const replay = { at: now, nonce: "n", fingerprint: "f", proposalId: "past" };
    for (const at of [-1, NaN, Infinity, 0.5, now + 1]) {
      expect(() => compareStages({ ...p, replayLog: [{ ...replay, at }] })).toThrow(/time|clock/);
      expect(() => compareStages({ ...p, spendHistory: [{ ...spend, asset: "USDC", at }] })).toThrow(/time|clock/);
    }
    for (const at of [-1, NaN, 0.5, 8.64e15 - DAY + 1]) {
      expect(() => compareStages({ ...p, now: at })).toThrow(/start time/);
    }
    for (const amount of ["", "1.0", "-1", "unavailable", String(MAX_U64 + 1n)]) {
      expect(() => compareStages({ ...p, spendHistory: [{ ...spend, amount }] })).toThrow(/recorded SUI spend/);
      const policy = { ...p.policy, dailyMax: { SUI: amount } };
      expect(() => compareStages({ ...p, policy })).toThrow(/daily SUI limit/);
    }
    expect(() => compareStages({ ...p, replayLog: [{ ...replay, nonce: "" }] })).toThrow(/replay/);
    expect(() => compareStages({ ...p, replayLog: [{ ...replay, fingerprint: " " }] })).toThrow(/replay/);
    p.policy.agents[0]!.expiresAt = Number.NaN;
    expect(() => compareStages(p)).toThrow(/expiry/);
  });

  it("agrees with independent per-record policy checks on varied grants, priority and overlapping events", () => {
    let seed = 20261226;
    const pick = <T>(items: readonly T[]) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return items[Math.floor(seed / 2 ** 32 * items.length)]!;
    };
    const offsets = [-1, 0, 1, 2, 14, hour, 8 * hour, DAY - 1, DAY];
    const amounts = [".000000001", ".12", ".25", ".499999999", ".5", ".76", "1", "1.05"];
    for (let trial = 0; trial < 48; trial++) {
      const drafts = Array.from({ length: 1 + trial % MAX_REQUESTS }, () =>
        draft(pick(amounts), pick(["0xabc", "0x00ABC", "0xdef", "0xcafe"]), pick(AGENT_IDS)));
      if (trial % 3 === 0 && drafts.length > 1) drafts[1] = { ...drafts[0]!, agent: "RIPPLE" };
      const p = plan(...drafts);
      p.policy.paused = trial % 17 === 0;
      p.policy.dailyMax.SUI = pick(["0", "500000000", "1000000000", "2000000000", "3000000000"]);
      p.policy.agents[1]!.allowedRecipients = ["0xdef"];
      p.policy.agents[2]!.revoked = trial % 5 === 1;
      p.policy.agents[3]!.maxPerTx = { SUI: "450000000" };
      for (const g of p.policy.agents) g.expiresAt = now + pick([...offsets, DAY + 1, DAY + 2]);
      for (let n = 0; n < 12; n++) {
        const at = now - DAY + pick(offsets);
        const index = pick(drafts.map((_, i) => i));
        const proposal = request(p, index);
        const proposalId = "prior-" + n;
        p.spendHistory.push({
          at, proposalId, asset: pick(["SUI", "SUI", "WAL", "USDC"]),
          amount: toBaseUnits(pick(amounts), "SUI")!,
        });
        p.replayLog.push({
          at, proposalId, nonce: n % 9 === 0 ? proposal.nonce : "nonce-" + n,
          fingerprint: n % 3 === 1 ? intentFingerprint(proposal) : "unrelated-" + n,
        });
      }
      compare(p);
    }
  });

  it("handles 500 distinct releases with eight requests, preserving millisecond precision and every amount", () => {
    const p = plan(...Array.from({ length: MAX_REQUESTS }, (_, i) => draft("0." + (10 + i))));
    p.spendHistory = Array.from({ length: 500 }, (_, i) => ({
      proposalId: "prior-" + i, at: now - DAY + (i + 1) * 1001, amount: "4000000", asset: "SUI",
    }));
    p.replayLog = p.spendHistory.map(({ at, proposalId }) => ({
      at, proposalId, nonce: proposalId, fingerprint: "different-" + proposalId,
    }));
    const original = structuredClone(p);
    const { strict, flexible, spent } = compareStages(p);
    expect(spent).toBe(2_000_000_000n);
    expect(strict.rows.slice(1).every(row => row.wait?.reason === "order")).toBe(true);
    expect(flexible.rows.every(row => row.wait?.reason === "policy")).toBe(true);
    const outcomes = (estimate: StageEstimate) => estimate.rows.map(({ wait, ...row }) => row);
    expect(outcomes(strict)).toEqual(outcomes(flexible));
    let cumulative = 0n;
    for (const row of strict.rows) {
      cumulative += row.amount;
      const removed = (cumulative + 3_999_999n) / 4_000_000n;
      expect(row.at).toBe(now + Number(removed) * 1001);
      expect(row.after).toBe(removed * 4_000_000n - cumulative);
    }
    expect(strict.remaining).toBe(2_000_000_000n - cumulative);
    expect(p).toEqual(original);
  });
});
