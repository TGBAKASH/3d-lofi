import { describe, expect, it } from "vitest";
import {
  DAY, MAX_REQUESTS, DraftError, createDefaultPolicy, createSuiProposal, frameAt,
  intentFingerprint, projectTransfers, type PlanInput, type TransferDraft,
} from "../src/index.ts";

const now = 1_760_000_000_000;
const hour = DAY / 24;
function makeDraft(amount: string, recipient = "0xabc"): TransferDraft {
  return { agent: "GLACIER", amount, recipient };
}
function plan(...amounts: string[]): PlanInput {
  return {
    policy: createDefaultPolicy({ vaultId: "vault", owner: "0x1", allowedRecipients: ["0xabc"], allowedPackages: [] }),
    now,
    requests: amounts.map(a => makeDraft(a)),
    spendHistory: [
      { asset: "SUI", amount: "800000000", at: now - 22 * hour, proposalId: "first" },
      { asset: "SUI", amount: "650000000", at: now - 16 * hour, proposalId: "second" },
    ],
    replayLog: [],
  };
}

describe("ordered transfer rehearsal", () => {
  it("checks the original length before normalizing a pasted payment", () => {
    const exact = makeDraft("0".repeat(31) + "1", "0x" + "ab".repeat(32));
    const input = plan("1");
    expect(projectTransfers({...input, requests:[exact]}).current.rows[0]!.amount).toBe(1_000_000_000n);
    for (const [field, suffix] of [["amount","0"],["recipient"," "],["recipient","f"]] as const) {
      const draft = {...exact, [field]:exact[field] + suffix};
      expect(() => projectTransfers({...input, requests:[exact,draft]})).toThrowError(
        expect.objectContaining({ index:1,field }),
      );
      expect(() => createSuiProposal(draft,{vaultId:"vault",id:"p",createdAt:now,nonce:"n"})).toThrow(DraftError);
    }
  });
  it("evaluates all requests together at each boundary without double-counting another frame", () => {
    const input = plan("0.75", "0.4", "0.35");
    const original = structuredClone(input);
    const { current, frames, firstFit } = projectTransfers(input);
    expect(current.rows.map(r => r.counted)).toEqual([false, true, false]);
    expect(current.remaining).toBe(150000000n);
    expect(frames[1]!.released).toBe(800000000n);
    expect(frames[1]!.rows.map(r => r.counted)).toEqual([true, true, false]);
    expect(frames[1]!.rows[0]!.decision.decision).toBe("NEEDS_HUMAN_APPROVAL");
    expect(firstFit?.at).toBe(now + 8 * hour);
    expect(firstFit?.remaining).toBe(500000000n);
    expect(firstFit?.rows.every(r => r.decision.ruleResults.some(rule => rule.id === "SIMULATION" && rule.status === "warn"))).toBe(true);
    expect(input).toEqual(original);
  });

  it("respects priority and skips a refused request", () => {
    const a = projectTransfers(plan("0.5", "0.25"));
    const b = projectTransfers(plan("0.25", "0.5"));
    expect(a.current.projected).toBe(500000000n);
    expect(b.current.projected).toBe(250000000n);
    expect(b.current.rows[1]!.decision.failedRuleIds).toContain("DAILY_LIMIT");
    expect(a.firstFit?.at).toBe(b.firstFit?.at);
  });

  it("counts two different requests but screens a repeated intent even under another guardian", () => {
    const p = plan("0.15", "0.1500", "0.16");
    p.requests[1]!.agent = "RIPPLE";
    p.requests[1]!.recipient = "0x00aBC";
    const { frames, firstFit } = projectTransfers(p);
    expect(firstFit).toBeUndefined();
    for (const frame of frames) {
      expect(frame.projected).toBe(310000000n);
      expect(frame.rows[1]!.decision.failedRuleIds).toContain("REPLAY_PROTECTION");
      expect(frame.rows[1]!.before).toBe(frame.rows[1]!.after);
    }
  });

  it("groups releases and a grant expiry at one exact millisecond", () => {
    const p = plan("0.6");
    p.spendHistory[1]!.at = p.spendHistory[0]!.at;
    p.policy.agents[0]!.expiresAt = now + 2 * hour;
    const { frames, firstFit } = projectTransfers(p);
    expect(frames).toHaveLength(2);
    expect(frames[1]!.released).toBe(1450000000n);
    expect(frames[1]!.rows[0]!.decision.failedRuleIds).toContain("AGENT_STATUS");
    expect(firstFit).toBeUndefined();
    expect(frameAt(frames, now + 2 * hour - 1)).toBe(frames[0]);
    expect(frameAt(frames, now + 2 * hour)).toBe(frames[1]);
  });

  it("finds a replay-only boundary with sub-minute precision", () => {
    const p = plan("0.1");
    const prop = createSuiProposal(p.requests[0]!, { id: "p", vaultId: "vault", nonce: "n", createdAt: now });
    p.replayLog.push({ at: now - DAY + 101, proposalId: prop.id, nonce: prop.nonce, fingerprint: intentFingerprint(prop) });
    expect(projectTransfers(p).firstFit?.at).toBe(now + 101);
  });

  it("keeps invalid fields tied to the right request, even when other requests fit", () => {
    const p = plan("0.1", ".0000000001");
    expect(() => projectTransfers(p)).toThrow(DraftError);
    try { projectTransfers(p); } catch (error) {
      expect(error).toMatchObject({ index: 1, field: "amount" });
    }
    expect(() => projectTransfers(plan())).toThrow();
    expect(() => projectTransfers(plan(...Array(MAX_REQUESTS + 1).fill("0.1")))).toThrow();
  });

  it("never assumes an invalid historical amount was zero", () => {
    const p = plan("0.11");
    p.spendHistory[0]!.amount = "missing";
    expect(() => projectTransfers(p)).toThrow(/recorded SUI spend/);
  });

  it("does not remove active spends from an already over-limit ledger", () => {
    const p = plan("0.1");
    p.policy.dailyMax.SUI = "700000000";
    const { current, frames, firstFit } = projectTransfers(p);
    expect(current.left).toBe(0n);
    expect(current.spent).toBe(1450000000n);
    expect(frames[1]!.left).toBe(50000000n);
    expect(firstFit?.at).toBe(now + 8 * hour);
  });
});
