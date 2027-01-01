import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultPolicy, createSuiProposal, normalizeSuiAddress, parseInstruction,
  type Proposal,
} from "../../../packages/policy/src/index.ts";
import {
  currentReview, localReview, reviewBinding, reviewContextKey, REVIEW_LIFETIME_MS, singleSuiTransfer, transferDraft, walletReadiness,
  type ReviewContext, type TestnetCheck,
} from "../src/lib/review.ts";
import { testnetAccount } from "../src/lib/addresses.ts";
const SAMPLE_RECIPIENT = "0x" + "ab".repeat(32);
const ALTERNATE_RECIPIENT = "0x" + "de".repeat(32);
import { runAdvisory } from "../src/lib/agents.ts";
import { evidenceProposal } from "../src/lib/ledger.ts";
import { transferFixture } from "./transferFixture.ts";

const now = 1_800_000_000_000;
const sender = "0x123";
const recipient = normalizeSuiAddress("0xabc");
function fixture(amount = "0.1") {
  const ctx: ReviewContext = {
    policy: createDefaultPolicy({ vaultId: "demo", owner: sender, allowedPackages: ["0x1"], allowedRecipients: [recipient] }),
    spendHistory: [], replayLog: [],
  };
  const proposal = createSuiProposal({ agent: "RIPPLE", amount, recipient }, {
    id: "p", nonce: "n", createdAt: now - 1, vaultId: ctx.policy.vaultId,
  });
  const check: TestnetCheck = {
    at: now, binding: reviewBinding(ctx, proposal, sender),
    ...transferFixture({ sender, recipient, amount: proposal.declared.amount! }).report,
  };
  return { ctx, proposal, sender, check, acknowledged: false, now };
}

test("a local rehearsal returns the same draft and cannot stand in for a live check", () => {
  const args = fixture();
  assert.deepEqual(transferDraft(args.proposal), { agent: "RIPPLE", amount: "0.1", recipient });
  args.proposal.simulation = { status: "success", messages: [] };
  assert.equal(localReview(args.ctx, args.proposal, now).ruleResults.find(rule => rule.id === "SIMULATION")?.status, "warn");
  assert.equal(walletReadiness({ ...args, check: null }).ready, false);
  assert.equal(walletReadiness({ ...args, sender: null }).ready, false);
  assert.equal(walletReadiness(args).ready, true);
});

test("threshold acknowledgement is required even after a successful dry run", () => {
  assert.equal(walletReadiness(fixture("0.499999999")).ready, true);
  const args = fixture("0.5");
  assert.equal(walletReadiness(args).ready, false);
  assert.equal(walletReadiness({ ...args, acknowledged: true }).ready, true);
  assert.equal(walletReadiness(fixture("0.500000001")).ready, false);
  const expiry = args.check.at + REVIEW_LIFETIME_MS;
  assert.equal(walletReadiness({ ...args, now: expiry - 1, acknowledged: true }).ready, true);
  assert.equal(walletReadiness({ ...args, now: expiry, acknowledged: true }).ready, false);
  args.check.expired = true;
  assert.equal(walletReadiness({ ...args, now: expiry - 1, acknowledged: true }).ready, false);
});

test("only the live result for this exact request and fee can authorize a wallet prompt", () => {
  const args = fixture();
  const tx = args.check.transaction!;
  for (const transaction of [{...tx}, fixture("0.2").check.transaction, undefined]) {
    assert.equal(walletReadiness({ ...args, check: {...args.check, transaction} }).ready, false);
  }
  args.check.detail.gasUsed = "12";
  assert.equal(walletReadiness(args).ready, false);
});

test("future local activity cannot provide a fresh review or wallet handoff", () => {
  for (const kind of ["spend","replay"]) {
    const a = fixture();
    if (kind === "spend") a.ctx.spendHistory.push({ asset:"SUI", amount:"1", at:now+1, proposalId:"later" });
    else a.ctx.replayLog.push({ fingerprint:"other", nonce:"future", at:now+1, proposalId:"later" });
    a.check.binding = reviewBinding(a.ctx,a.proposal,a.sender);
    const review = { proposal:a.proposal, decision:localReview(a.ctx,a.proposal,now), contextKey:reviewContextKey(a.ctx) };
    assert(!currentReview(a.ctx,review,now));
    assert.equal(walletReadiness(a).params,undefined);
    assert.match(walletReadiness(a).reason,/clock/);
    assert.equal(walletReadiness({ ...a, now:now+1 }).ready,true);
  }
});

test("changing a request, agent, sender or local rules invalidates a review", () => {
  const a = fixture();
  assert.equal(walletReadiness({ ...a, sender: "0x456" }).fresh, false);
  assert.equal(walletReadiness({ ...a, sender: recipient }).params, undefined);
  for (const changed of [{ ...a.proposal, agentId: "SENTINEL" as const }, fixture("0.2").proposal, { ...a.proposal, nonce: "other" }]) {
    assert.equal(walletReadiness({ ...a, proposal: changed }).fresh, false);
  }
  a.ctx.policy.dailyMax.SUI = "1200000000";
  assert.equal(walletReadiness(a).fresh, false);
  a.ctx.policy.paused = true;
  assert.equal(walletReadiness(a).params, undefined);
});

test("the policy is checked at handoff, including exact grant expiry and intervening spend", () => {
  const a = fixture();
  a.ctx.policy.agents.find(g => g.agentId === "RIPPLE")!.expiresAt = now + 100;
  a.check.binding = reviewBinding(a.ctx, a.proposal, sender);
  assert.equal(walletReadiness({ ...a, now: now + 99 }).ready, true);
  assert.equal(walletReadiness({ ...a, now: now + 100 }).ready, false);
  a.ctx.spendHistory.push({ proposalId: "another", asset: "SUI", amount: "1", at: now });
  assert.equal(walletReadiness(a).ready, false);
});

test("expired, future, incomplete and unsuccessful testnet checks are never eligible", () => {
  const a = fixture();
  for (const at of [now + 1, now - REVIEW_LIFETIME_MS, NaN, -1]) {
    assert.equal(walletReadiness({ ...a, check: { ...a.check, at } }).ready, false);
  }
  assert.equal(walletReadiness({ ...a, check: { ...a.check, transaction: undefined } }).ready, false);
  for (const status of ["unsupported", "failed"] as const) {
    const args = fixture();
    args.ctx.policy.requireSimulation = false;
    args.check.binding = reviewBinding(args.ctx, args.proposal, sender);
    args.check.detail.status = status;
    assert.equal(walletReadiness(args).ready, false);
  }
});

test("advisory swaps, non-SUI assets, mismatched displays and compound requests cannot become a SUI payment", () => {
  for (const input of ["Swap up to 0.25 SUI for USDC", "Send 0.25 USDC to treasury", "Send 0.25 WAL to treasury", "Send 0.25 SUI"]) {
    const { proposal } = parseInstruction(input, { vaultId: "demo", safeRecipient: recipient, safePackage: "0x1" });
    assert.equal(transferDraft(proposal), null);
  }
  const { proposal } = fixture();
  const variants: Proposal[] = [
    { ...proposal, declared: {} },
    { ...proposal, declared: { ...proposal.declared, amount: "invalid" } },
    { ...proposal, declared: { ...proposal.declared, recipient: "0xdef" } },
    { ...proposal, intent: { ...proposal.intent, commands: [...proposal.intent.commands, ...proposal.intent.commands] } },
  ];
  for (const p of variants) assert.equal(singleSuiTransfer(p), null);
});

test("both built-in sample addresses stop after simulation even when allowlisted and acknowledged", () => {
  for (const address of [SAMPLE_RECIPIENT, ALTERNATE_RECIPIENT]) {
    const a = fixture();
    a.ctx.policy.allowedRecipients = [address];
    a.proposal.declared.recipient = address;
    const leg = a.proposal.intent.commands[0]!;
    assert(leg.kind === "transfer");
    leg.to = address.toUpperCase();
    a.check.binding = reviewBinding(a.ctx, a.proposal, sender);
    Object.assign(a.check, transferFixture({ sender, recipient: address, amount: leg.amount }).report);
    const state = walletReadiness({ ...a, acknowledged: true });
    assert(state.params && state.fresh);
    assert(!state.ready);
    assert.match(state.reason, /example stops after simulation/);
  }
});

test("only valid Testnet accounts can be used for balances and transaction review", () => {
  for (const address of ["", "0x", "bad", "0x0"]) {
    assert.equal(testnetAccount({address, chains:["sui:testnet"]}), null);
    assert.equal(walletReadiness({ ...fixture(), sender: address }).params, undefined);
  }
  assert.equal(testnetAccount(null), null);
  assert.equal(testnetAccount({address:sender, chains:["sui:devnet"]}),null);
  assert.equal(testnetAccount({address:"0xABC", chains:["sui:devnet","sui:testnet"]}),recipient);
});

test("past reviews go stale for history or policy changes even if the verdict remains the same", () => {
  const { ctx, proposal } = fixture();
  ctx.policy.agents.find(g => g.agentId === proposal.agentId)!.expiresAt = now + 120;
  const review = { proposal, decision: localReview(ctx, proposal, now), contextKey: reviewContextKey(ctx) };
  assert(currentReview(ctx, review, now + 119));
  assert(!currentReview(ctx, review, now + 120));
  ctx.spendHistory.push({ asset: "SUI", at: now, amount: "1", proposalId: "other" });
  assert(!currentReview(ctx, review, now));
  ctx.spendHistory = [];
  ctx.policy.dailyMax.SUI = "1900000000";
  assert(!currentReview(ctx, review, now));
});

test("guardian notes separate requested payment from proposed commands and never invent missing comparisons", () => {
  const {ctx, proposal} = fixture();
  const advise = (p: Proposal) => runAdvisory(p, localReview(ctx, p, now), "ev-123");
  const changed = { ...proposal, declared: { ...proposal.declared, amount: "300000000", recipient: "0xffbb" } };
  const notes = advise(changed);
  assert.equal(notes.length,5);
  assert(notes.every(note => note.advisory));
  assert.match(notes.find(n => n.agentId === "GLACIER")!.summary, /0\.3 SUI.*ffbb/);
  assert.match(notes.find(n => n.agentId === "SENTINEL")!.summary, /differs.*recipient, amount/);
  const missing = advise({...proposal, declared:{}});
  assert.match(missing[0]!.summary,/No complete/);
  assert.doesNotMatch(missing[1]!.summary,/match the request/);
  const swap = parseInstruction("Swap 0.25 SUI for USDC", {vaultId:"demo",safeRecipient:recipient,safePackage:"0x1"});
  const findings = advise(swap.proposal);
  assert.match(findings[0]!.summary,/Illustrative swap/);
  assert.match(findings[2]!.summary,/Only single matching/);
});

test("only the simulation summary follows a proposal to local evidence", () => {
  const { proposal } = fixture();
  const detail = { status: "success" as const, messages:["Dry run"], gasUsed:"7",
    raw: new Uint8Array([3,4]), balanceChanges:[{owner:sender,amount:"42"}], gasSummary:{ storage: "1" } };
  const entry = evidenceProposal({...proposal, simulation:detail});
  assert.deepEqual(entry.simulation,{ status: "success", messages:["Dry run"], gasUsed:"7" });
  assert(detail.balanceChanges.length === 1);
});
