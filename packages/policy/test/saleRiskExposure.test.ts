import { describe, expect, it } from "vitest";
import { transferExposure, type TransferExposureInput } from "../src/saleRisk.ts";
import { MAX_U64 } from "../src/amounts.ts";

const now = Date.UTC(2026, 11, 27, 18, 20);
const full: TransferExposureInput = {
  amount: "1550000000", gasBudget: "5000000", estimatedGas: "2345678", balance: "3000000000",
  observedAt: now, now, largeAt: "1550000000", remaining: "1550000000",
};

describe("advisory transfer exposure", () => {
  it("separates principal, net estimated fees and the maximum fee", () => {
    const result = transferExposure(full);
    expect(result).toMatchObject({
      advisory: true, amount: "1550000000", maximumDebit: "1555000000", estimatedDebit: "1552345678",
      balanceFreshness: "current", balanceAfterMax: "1445000000", shareBps: 5167,
      large: true, exceedsRemaining: false,
    });
    expect(result.findings.join(" ")).toMatch(/at least half/i);
    expect(result.findings.join(" ")).not.toMatch(/USD|price|exchange/);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it("does not rely on a storage rebate to cover gas or a principal shortfall", () => {
    const result = transferExposure({ ...full, amount: "1", gasBudget: "5", estimatedGas: "-3", balance: "1", remaining: "0" });
    expect(result).toMatchObject({ estimatedDebit: "-2", balanceAfterMax: "-5", exceedsRemaining: true });
    expect(result.findings.join(" ")).toMatch(/storage credit/);
    expect(result.findings.join(" ")).toMatch(/short of the maximum/);
    expect(transferExposure({ ...full, estimatedGas: "5000001" }).findings.join(" ")).toMatch(/exceeds the transaction budget/);
  });

  it("requires both a balance and a current observation before reporting exposure ratios", () => {
    expect(transferExposure({ amount: "1", now })).toMatchObject({
      maximumDebit: null, estimatedDebit: null, balanceAfterMax: null, balanceFreshness: "missing",
      shareBps: null, large: null, exceedsRemaining: null,
    });
    for (const [offset, expected] of [[-90_000, "current"], [-90_001, "stale"], [15_000, "current"], [15_001, "future"]] as const) {
      const r = transferExposure({ ...full, observedAt: now + offset });
      expect(r.balanceFreshness).toBe(expected);
      expect(r.balanceAfterMax).toBe(expected === "current" ? "1445000000" : null);
      expect(r.shareBps).toBe(expected === "current" ? 5167 : null);
    }
    expect(transferExposure({ ...full, balance: "0" }).shareBps).toBeNull();
    expect(transferExposure({ ...full, observedAt: undefined }).shareBps).toBeNull();
    expect(transferExposure({ ...full, balance: undefined }).balanceFreshness).toBe("missing");
  });

  it("does not truncate combined costs and rejects malformed observations", () => {
    expect(transferExposure({ ...full, amount: String(MAX_U64), balance: "1" })).toMatchObject({
      maximumDebit: String(MAX_U64 + 5_000_000n), shareBps: null,
    });
    for (const bad of ["", "0", "-2", " 1", "1.1", "1e3", "01", String(MAX_U64 + 1n), true, null]) {
      expect(() => transferExposure({ ...full, amount: bad as string })).toThrow();
    }
    for (const bad of [{ observedAt: NaN }, { now: -1 }, { estimatedGas: "-0" }, { balance: "-1" },
      { gasBudget: "0" }, { estimatedGas: String(-MAX_U64 - 1n) }, { remaining: "1.0" }]) {
      expect(() => transferExposure({ ...full, ...bad })).toThrow();
    }
  });
});
