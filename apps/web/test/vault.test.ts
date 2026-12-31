import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDefaultPolicy, createSuiProposal, DAY, MAX_U64, normalizeSuiAddress,
} from "../../../packages/policy/src/index.ts";
import { localReview } from "../src/lib/review.ts";
import {
  addRecipient, checkedAddress, editGuardian, guardianStatus, limitChanges, localLimits, parseSui, recipientList,
} from "../src/lib/vaultPolicy.ts";
import {
  assertCurrent, describeAction, FRESH_MS, isOwner, observedAge, prepareAction, recentCheck, REVIEW_MS,
  unavailable, vaultWindow, type ActionContext, type ActionInput, type ActionKind, type Vault,
} from "../src/lib/vaultActions.ts";

const now = 1_800_000_000_000;
const owner = normalizeSuiAddress("0x12");
const recipient = normalizeSuiAddress("0xabc");
function local() {
  return createDefaultPolicy({
    vaultId: "demo", owner, allowedRecipients: ["0xABC"], allowedPackages: ["0x1"],
  });
}

test("local SUI limits retain other assets and support approval for every transfer", () => {
  const policy = local();
  assert.deepEqual(localLimits(policy), { perTx: "1", daily: "2", approval: "0.5" });
  const patch = limitChanges(policy, { perTx: ".123456789", daily: "0.2", approval: "0" });
  assert.equal(patch.maxPerTx.SUI, "123456789");
  assert.equal(patch.maxPerTx.USDC, policy.maxPerTx.USDC);
  assert.equal(patch.dailyMax.USDC, policy.dailyMax.USDC);
  assert.equal(patch.humanApprovalAbove.USDC, policy.humanApprovalAbove.USDC);
  assert.equal(patch.humanApprovalAbove.SUI, "0");
  assert.equal(policy.maxPerTx.SUI, "1000000000");
  const proposal = createSuiProposal({ agent: "GLACIER", recipient, amount: ".01" }, {
    createdAt: now, id: "draft", vaultId: policy.vaultId, nonce: "one",
  });
  const review = localReview({ policy: { ...policy, ...patch }, spendHistory: [], replayLog: [] }, proposal, now);
  assert.equal(review.decision, "NEEDS_HUMAN_APPROVAL");
});

test("local and on-chain decimal inputs reject unsafe or ambiguous values and impossible ceilings", () => {
  for (const value of ["", ".", "0", "-1", "1e2", "0.0000000001", "18446744073.709551616", "1,000"]) {
    assert.throws(() => parseSui(value, "Amount"), /positive/);
  }
  assert.equal(parseSui("18446744073.709551615", "Amount"), MAX_U64.toString());
  assert.throws(() => limitChanges(local(), { perTx: "2", daily: "1", approval: "0" }), /cannot exceed/);
  assert.throws(() => limitChanges(local(), { perTx: "1", daily: "2", approval: "2" }), /threshold/);
});

test("recipient identity is canonical, including earlier short-address entries", () => {
  assert.equal(checkedAddress(" 0XABC "), recipient);
  assert.deepEqual(recipientList(["0xabc", recipient, "0xABc"]), [recipient]);
  assert.deepEqual(addRecipient(local(), "0x1"), [recipient, normalizeSuiAddress("0x1")]);
  assert.throws(() => addRecipient(local(), recipient), /already/);
  assert.throws(() => addRecipient(local(), "0x12"), /policy owner/);
  for (const value of ["0x0", "0x", "0x1 and 0x2", "0x" + "a".repeat(65), "wrong"]) {
    assert.throws(() => checkedAddress(value));
  }
});

test("guardian changes preserve narrower scopes, expiry, other asset caps and disabled restoration", () => {
  const policy = local();
  const grant = policy.agents.find(g => g.agentId === "SENTINEL")!;
  grant.allowedAssets = ["SUI"];
  grant.allowedRecipients = [recipient];
  grant.expiresAt = now + 1;
  grant.maxPerTx = { USDC: "1" };
  const update = (change: Parameters<typeof editGuardian>[2]) => {
    policy.agents = editGuardian(policy, "SENTINEL", change, now);
    return policy.agents.find(g => g.agentId === "SENTINEL")!;
  };
  assert.equal(update({ kind: "disable" }).enabled, false);
  assert.equal(update({ kind: "enable" }).enabled, true);
  assert.equal(update({ kind: "revoke" }).revoked, true);
  assert.throws(() => update({ kind: "enable" }), /disabled/);
  assert.equal(guardianStatus(update({ kind: "restore" }), now), "Disabled");
  assert.throws(() => editGuardian(policy, "SENTINEL", { kind: "enable" }, now + 1), /unexpired/);
  assert.throws(() => update({ kind: "limit", amount: "1.1" }), /cannot exceed/);
  const restricted = update({ kind: "limit", amount: "0.5" });
  assert.deepEqual(restricted.maxPerTx, { USDC: "1", SUI: "500000000" });
  assert.equal(guardianStatus(restricted, now + 1), "Expired");
  assert.deepEqual(update({ kind: "limit", amount: "" }).maxPerTx, { USDC: "1" });
  assert.deepEqual(restricted.allowedRecipients, [recipient]);
  assert.deepEqual(restricted.allowedAssets, ["SUI"]);
  assert.deepEqual(grant.maxPerTx, { USDC: "1" });
});

test("an absent guardian requires explicit enable and duplicate grants cannot be ambiguously edited", () => {
  const policy = local();
  policy.agents = [];
  assert.equal(guardianStatus(undefined, now), "No grant");
  assert.throws(() => editGuardian(policy, "RIPPLE", { kind: "limit", amount: ".2" }, now), /Enable/);
  const [grant] = editGuardian(policy, "RIPPLE", { kind: "enable" }, now);
  assert.deepEqual(grant, { agentId: "RIPPLE", enabled: true, revoked: false });
  policy.agents = [grant!, grant!];
  assert.throws(() => editGuardian(policy, "RIPPLE", { kind: "disable" }, now), /conflicting/);
});

const vault: Vault = {
  id: normalizeSuiAddress("0x42"), owner, paused: false, balance: "2200000000",
  perTxLimit: "1000000000", dailyLimit: "2000000000", spentToday: "800000000",
  dayStart: String(now - DAY), nonce: "0",
};
function context(): ActionContext {
  return {
    sender: owner, account: "0x12", packageId: "0x4444", exampleAddress: recipient,
    vaultId: "0x42", vault, vaultCheckedAt: now - 1, walletSui: "3000000000", walletCheckedAt: now,
    grantList: { vaultId: vault.id, grants: [] }, grantsCheckedAt: now,
  };
}
function input(kind: ActionKind): ActionInput {
  return { kind, agent: "0xbeef", amount: ".75", perTx: ".25", daily: ".9" };
}

test("fixed Testnet window can be eligible for reset without reporting a fictitious zero counter", () => {
  assert.equal(vaultWindow(vault, now - 1)?.eligible, false);
  assert.deepEqual(vaultWindow(vault, now), {
    start: now - DAY, resetAt: now, eligible: true, storedSpend: "800000000",
  });
  assert.equal(vaultWindow({ ...vault, dayStart: String(now + 1) }, now), null);
  assert.equal(vaultWindow({ ...vault, dayStart: MAX_U64.toString() }, now), null);
});

test("age and refresh checks distinguish stale, absent and future observations", () => {
  assert.equal(recentCheck(now - FRESH_MS + 1, now), true);
  for (const at of [0, now + 1, now - FRESH_MS, NaN]) assert.equal(recentCheck(at, now), false);
  assert.equal(observedAge(now - 10_000, now), "Checked 10s ago");
  assert.equal(observedAge(now - 60_000, now), "Checked 1m ago");
  assert.equal(observedAge(now + 1, now), "Age unavailable");
});

test("only verified owners can change vault settings or agent access", () => {
  const ctx = context();
  const visitor = { ...ctx, sender: recipient, account: recipient };
  assert.equal(isOwner(vault, "0x12"), true);
  assert.equal(isOwner(null, owner), false);
  assert.equal(isOwner(vault, recipient), false);
  for (const kind of ["limits", "pause", "resume", "grant", "enable", "disable", "revoke"] as const) {
    assert.match(unavailable(kind, visitor, now), /owner/);
  }
  assert.throws(() => prepareAction(input("pause"), { ...ctx, vaultId: "0x4321" }, now), /verify/);
  assert.throws(() => prepareAction(input("resume"), ctx, now), /already active/);
  assert.throws(() => prepareAction(input("pause"), { ...ctx, vault: { ...vault, paused: true } }, now), /already paused/);
  const deposit = prepareAction(input("deposit"), visitor, now);
  assert.match(describeAction(deposit).effect, /no withdrawal rights/);
  assert.equal(prepareAction(input("create"), { ...visitor, vault: null }, now).vault, null);
});

test("new actions require supported accounts, gas, recent reads and unambiguous inputs", () => {
  const ctx = context();
  for (const fields of [
    { sender: null }, { account: null }, { account: "0x123" }, { walletSui: "0" }, { walletSui: null },
    { walletCheckedAt: now - FRESH_MS }, { walletCheckedAt: now + 1 },
  ]) assert.throws(() => prepareAction(input("create"), { ...ctx, ...fields }, now));
  assert.throws(() => prepareAction(input("deposit"), { ...ctx, vault: null }, now), /verify/);
  assert.throws(() => prepareAction(input("deposit"), { ...ctx, vaultCheckedAt: now - FRESH_MS }, now), /verify/);
  assert.throws(() => prepareAction(input("deposit"), { ...ctx, walletSui: "750000000" }, now), /gas/);
  assert.throws(() => prepareAction(input("deposit"), { ...ctx, vault: { ...vault, balance: String(MAX_U64) } }, now), /balance limit/);
  for (const agent of ["", "0x0", "0xabc", "0x42"]) {
    assert.throws(() => prepareAction({ ...input("grant"), agent }, ctx, now));
  }
  assert.throws(() => prepareAction({ ...input("grant"), perTx: "1.2", daily: "2" }, ctx, now), /agent cap/);
  assert.throws(() => prepareAction({ ...input("limits"), perTx: "1", daily: "2" }, ctx, now), /already match/);
});

test("action review binds exact units, account, target, observed state, acknowledgement and expiry", () => {
  const ctx = context();
  const form = input("grant");
  const review = prepareAction(form, ctx, now);
  assert.deepEqual(review.action, {
    kind: "grant", agent: normalizeSuiAddress("0xbeef"), max: "250000000", day: "900000000",
  });
  assert.equal(describeAction(review).method, "grant_agent");
  assert.match(describeAction(review).effect, /owner execution only/);
  assert.throws(() => prepareAction({ ...form, agent: ctx.sender! }, ctx, now), /non-owner/);
  assert.doesNotThrow(() => assertCurrent(review, form, ctx, true, now));
  assert.throws(() => assertCurrent(review, form, ctx, false, now), /confirm/);
  assert.throws(() => assertCurrent(review, form, ctx, true, now - 1), /expired/);
  assert.throws(() => assertCurrent(review, form, ctx, true, now + REVIEW_MS), /expired/);
  for (const fields of [
    { sender: "0xabc" }, { account: null }, { packageId: "0x222" }, { vaultId: "0xbeef" },
    { vault: { ...vault, owner: recipient } }, { vault: { ...vault, nonce: "1" } },
    { vault: { ...vault, balance: "1" } }, { vault: { ...vault, paused: true } },
  ]) assert.throws(() => assertCurrent(review, form, { ...ctx, ...fields }, true, now));
  for (const fields of [{ agent: "0x55" }, { perTx: ".2" }, { daily: ".5" }, { kind: "enable" as const }]) {
    assert.throws(() => assertCurrent(review, { ...form, ...fields }, ctx, true, now), /changed/);
  }
});

const grant = {
  agent: normalizeSuiAddress("0xbeef"), enabled: true, perTxCap: "250000000", dailyCap: "500000000", grantedAt: String(now - 5_000),
};

test("agent changes require complete recent grants from the exact vault and a definite change", () => {
  const ctx = context();
  const settings = { ...ctx, grantList: { vaultId: vault.id, grants: [grant] } };
  const form = input("disable");
  assert.throws(() => prepareAction(form, ctx, now), /no grant/);
  assert.throws(() => prepareAction(input("enable"), settings, now), /already enabled/);
  assert.throws(() => prepareAction(input("grant"), settings, now), /already has/);
  assert.throws(() => prepareAction(form, { ...settings, grantList: null }, now), /current grants/);
  assert.throws(() => prepareAction(form, { ...settings, grantList: { vaultId: owner, grants: [grant] } }, now), /current grants/);
  assert.throws(() => prepareAction(form, { ...settings, grantsCheckedAt: now - FRESH_MS }, now), /current grants/);
  const approved = prepareAction(form, settings, now);
  assert.deepEqual(approved.previousGrant, grant);
  assert.doesNotThrow(() => assertCurrent(approved, form, settings, true, now));
  for (const changed of [{ perTxCap: "1" }, { dailyCap: "1" }, { grantedAt: String(now) }, { enabled: false }]) {
    const changedGrants = { vaultId: vault.id, grants: [{ ...grant, ...changed }] };
    assert.throws(() => assertCurrent(approved, form, { ...settings, grantList: changedGrants }, true, now));
  }
  const newGrant = prepareAction(input("grant"), ctx, now);
  assert.throws(() => assertCurrent(newGrant, input("grant"), settings, true, now), /already has/);
  // Reading grants is never required to verify unrelated owner changes.
  assert.doesNotThrow(() => prepareAction(input("limits"), { ...ctx, grantList: null }, now));
});

test("all supported action previews describe their intended Move call without using a wallet", () => {
  for (const [kind, method] of [
    ["create", "create_vault"], ["deposit", "deposit"], ["limits", "set_limits"],
    ["pause", "set_paused"], ["resume", "set_paused"], ["grant", "grant_agent"],
    ["enable", "toggle_agent"], ["disable", "toggle_agent"], ["revoke", "revoke_agent"],
  ] as const) {
    const ctx = { ...context(), vault: { ...vault, paused: kind === "resume" } };
    if (kind !== "grant") ctx.grantList!.grants.push({ ...grant, enabled: kind !== "enable" });
    const preview = prepareAction(input(kind), ctx, now);
    assert.equal(describeAction(preview).method, method);
    assert.doesNotThrow(() => assertCurrent(preview, input(kind), ctx, true, now));
  }
});
