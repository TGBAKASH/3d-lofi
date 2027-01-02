import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultPolicy, createSuiProposal, intentFingerprint, normalizeSuiAddress, parseInstruction,
} from "../../../packages/policy/src/index.ts";
import type { EvidenceRecord } from "../src/lib/ledger.ts";
import { localReview } from "../src/lib/review.ts";
import { addressRuns, compareReviews, comparisonOptions, dryRunSource } from "../src/lib/reviewComparison.ts";

const now = 1_800_000_000_000;
const recipient = normalizeSuiAddress("0xabc");
const policy = createDefaultPolicy({ vaultId: "test", owner: "0x111", allowedPackages: ["0x222"], allowedRecipients: [recipient] });
function record(id: string, amount = "0.125"): EvidenceRecord {
  const proposal = createSuiProposal({ agent: "RIPPLE", amount, recipient }, {
    id: "p-" + id, nonce: "nonce-" + id, createdAt: now - 1, vaultId: policy.vaultId,
  });
  const decision = localReview({ policy, spendHistory: [], replayLog: [] }, proposal, now);
  return { id, kind: "tribunal", title: "Review", summary: "", createdAt: now, proposal, decision };
}

test("compares declared fields separately from commands and never rewrites the ledger", () => {
  const a = record("a"), b = record("b");
  b.proposal.declared.amount = "123";
  b.proposal.declared.recipient = "0xdef";
  b.proposal.agentId = "SENTINEL";
  assert.equal(intentFingerprint(a.proposal), intentFingerprint(b.proposal));
  const before = structuredClone([a, b]);
  const comparison = compareReviews(a, b);
  assert.equal(comparison.requestChanged, true);
  assert.deepEqual(comparison.request.filter(r => r.changed).map(r => r.label), ["Guardian", "Requested amount", "Requested recipient"]);
  assert.match(comparison.summary, /Requested recipients differ\. Different guardians\./);
  assert.equal(comparison.request.find(r => r.label === "Requested amount")?.b, "0.000000123 SUI");
  assert.ok(comparison.commands.every(r => !r.changed));
  assert.deepEqual([a, b], before);
});

test("normalizes address spelling but marks a change in the middle of two similar recipients", () => {
  const a = record("a"), b = record("b");
  b.proposal.declared.recipient = "0xAbC";
  assert.equal(compareReviews(a, b).requestChanged, false);
  const substitution = recipient.slice(0, 25) + "ff" + recipient.slice(27);
  const leg = b.proposal.intent.commands[0]!;
  if (leg.kind !== "transfer") assert.fail("Fixture needs a transfer");
  leg.to = substitution;
  const result = compareReviews(a, b);
  assert.equal(result.request.find(r => r.label === "Requested recipient")?.changed, false);
  assert.match(result.summary, /proposed commands differ/);
  const changed = result.commands.filter(r => r.changed);
  assert.equal(changed.length, 1);
  assert.equal(changed[0]?.b, substitution);
  const runs = addressRuns(substitution, recipient);
  assert.deepEqual(runs.filter(r => r.changed), [{ text: "ff", changed: true }]);
  assert.equal(runs.map(r => r.text).join(""), substitution);
  assert.deepEqual(addressRuns("unknown", substitution), [{ text: "unknown", changed: false }]);
});

test("preserves precision at u64, flags each ordered leg and does not infer missing declarations", () => {
  const a = record("a", "18446744073.709551615"), b = record("b", "18446744073.709551614");
  const compared = compareReviews(a, b);
  const amounts = compared.request.find(r => r.label === "Requested amount");
  assert.equal(amounts?.a, "18446744073.709551615 SUI");
  assert.equal(amounts?.b, "18446744073.709551614 SUI");
  assert.equal(amounts?.changed, true);
  assert.equal(compared.summary, "B requests 0.000000001 SUI less than A.");
  assert.equal(compareReviews(b, a).summary, "B requests 0.000000001 SUI more than A.");
  a.proposal.declared = {};
  a.proposal.intent.commands = [];
  b.proposal.intent.commands.push({ kind: "transfer", asset: "USDC", amount: "3300123", to: "0xab" });
  const partial = compareReviews(a, b);
  assert.match(partial.summary, /One requested recipient is missing/);
  assert.doesNotMatch(partial.summary, /less than|more than/);
  assert.equal(partial.request.find(r => r.label === "Requested amount")?.a, undefined);
  assert.equal(partial.commands.find(r => r.label === "Command 2 · transfer")?.b, "3.300123 USDC");
  assert.equal(partial.commands.find(r => r.label === "Command 2 · recipient")?.b, normalizeSuiAddress("0xab"));
  assert.equal(partial.commands.filter(r => r.changed).length, 4);
});

test("never compares different assets as equivalent and keeps malformed historical inputs visible", () => {
  const a = record("a"), b = record("b");
  b.proposal.declared.asset = "USDC";
  const different = compareReviews(a, b);
  assert.doesNotMatch(different.summary, /less than|more than/);
  assert.equal(different.request.find(r => r.label === "Requested amount")?.b, "125 USDC");
  b.proposal.declared = { ...a.proposal.declared, amount: "18446744073709551616" };
  const over = compareReviews(a, b);
  assert.doesNotMatch(over.summary, /less than|more than/);
  assert.match(over.request.find(r => r.label === "Requested amount")!.b!, /Invalid amount · 18446744073709551616 SUI/);
});

test("a swap ceiling and a Move call stay distinct even when fingerprints match after reordering", () => {
  const a = record("a");
  a.proposal = parseInstruction("Swap up to 0.25 SUI for USDC", {
    safePackage: "0x111", safeRecipient: recipient, vaultId: "example",
  }).proposal;
  const b = structuredClone(a);
  b.id = "b";
  b.proposal.intent.commands.reverse();
  assert.equal(intentFingerprint(a.proposal), intentFingerprint(b.proposal));
  const result = compareReviews(a, b);
  assert.equal(result.request.find(r => r.label === "Requested amount")?.a, "Up to 0.25 SUI");
  assert.equal(result.commands.find(r => r.label === "Command 2 · Move call")?.a, "router::swap_exact_input");
  assert.ok(result.requestChanged);
});

test("rules align by ID despite reordering and distinguish a changed explanation from a verdict", () => {
  const a = record("a"), b = record("b");
  b.decision.ruleResults.reverse();
  b.createdAt += 3;
  assert.equal(compareReviews(a, b).anyChange, false);
  const updated = b.decision.ruleResults.find(r => r.id === "PER_TX_LIMIT")!;
  updated.detail = "Different explanation for the same result.";
  const same = compareReviews(a, b);
  assert.equal(same.verdictChanged, false);
  assert.equal(same.changedRules.length, 1);
  assert.equal(same.changedRules[0]?.change, "Explanation changed");
  updated.status = "fail";
  b.decision.decision = "BLOCKED";
  const changed = compareReviews(a, b);
  assert.equal(changed.verdictChanged, true);
  assert.equal(changed.changedRules.length, 1);
  assert.equal(changed.changedRules[0]?.id, "PER_TX_LIMIT");
  assert.equal(changed.changedRules[0]?.change, "Status changed");
});

test("missing and repeated rules are kept visible instead of being treated as passing", () => {
  const a = record("a"), b = record("b");
  const [first, second] = b.decision.ruleResults;
  b.decision.ruleResults = [first!, first!];
  const result = compareReviews(a, b);
  assert.equal(result.changedRules.find(r => r.id === first?.id)?.change, "Repeated check");
  const missing = result.changedRules.find(r => r.id === second?.id);
  assert.equal(missing?.change, "One record only");
  assert.equal(missing?.b, undefined);
});

test("saved simulations remain illustrative, historical or unavailable as recorded", () => {
  const a = record("a"), b = record("b");
  assert.equal(dryRunSource(a), "No dry run recorded");
  a.proposal.simulation = { status: "success", messages: ["Illustration"], gasUsed: "0" };
  assert.equal(dryRunSource(a), "Source unrecorded · passed");
  a.kind = "attack";
  assert.equal(dryRunSource(a), "Illustrative example · passed");
  b.kind = "proposal";
  b.proposal.simulation = { status: "failed", messages: ["Insufficient gas"], gasUsed: "-58" };
  assert.equal(dryRunSource(b), "Saved Mainnet simulation · failed");
  const checks = compareReviews(a, b).checks;
  assert.ok(checks.every(r => r.changed));
  assert.equal(checks.find(r => r.label.includes("fee"))?.a, "0");
  assert.equal(checks.find(r => r.label.includes("fee"))?.b, "-58");
  assert.equal(checks.find(r => r.label.includes("notes"))?.b, "Insufficient gas");
});

test("comparison candidates exclude the selected record and all ambiguous or missing saved IDs", () => {
  const a = record("a"), b = record("b"), c = record("c");
  assert.deepEqual(comparisonOptions(a, [a]), []);
  assert.deepEqual(comparisonOptions(a, [a, b, c]), [b, c]);
  assert.deepEqual(comparisonOptions(a, [a, b, { ...b }, c]), [c]);
  assert.deepEqual(comparisonOptions(a, [a, b, { ...a }, c]), []);
  assert.deepEqual(comparisonOptions(a, [b, c]), []);
});
