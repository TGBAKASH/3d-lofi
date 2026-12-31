import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_REQUESTS, normalizeSuiAddress } from "../../../packages/policy/src/index.ts";
import {
  PLAN_FORMAT, PLAN_KEY, PLAN_LIMIT, PLAN_MAX_BYTES, libraryState, parsePlan, planTotal, readLibrary,
  readPlanFile, snapshotPlan, updateLibrary, type SavedPlan,
} from "../src/lib/planFile.ts";

const request = { agent: "RIPPLE" as const, amount: "0.000000001", recipient: "0xAbC" };
function plan(id = "plan-a"): SavedPlan {
  return {
    schema: PLAN_FORMAT, id, name: "Travel", createdAt: 1_800_000_000_000, sample: true,
    requests: [{ ...request }, { agent: "ARCHIVIST", amount: "0.5", recipient: "0x42" }],
  };
}

function storage(raw: string | null = null) {
  return {
    raw, writes: 0, blocked: false,
    getItem(key: string) {
      assert.equal(key, PLAN_KEY);
      return this.raw;
    },
    setItem(key: string, next: string) {
      assert.equal(key, PLAN_KEY);
      if (this.blocked) throw new DOMException("Full", "QuotaExceededError");
      this.raw = next;
      this.writes++;
    },
  };
}
function snapshot(store: ReturnType<typeof storage>) {
  const state = libraryState(store);
  assert(state.plans);
  return state;
}

test("snapshots and file round trips contain draft fields only, with exact amounts and full addresses", async () => {
  const enriched = {
    ...plan(), approvals: ["never"], walletAddress: "0x1", offset: 42, spendHistory: ["never"],
    requests: [{ ...request, decision: "ALLOWED", raw: "never", transaction: [3] }, plan().requests[1]!],
  };
  const saved = snapshotPlan(enriched);
  assert.deepEqual(Object.keys(saved).sort(), ["createdAt", "id", "name", "requests", "sample", "schema"]);
  assert.notEqual(saved.id, enriched.id);
  assert.deepEqual(saved.requests, [
    { agent: "RIPPLE", amount: "0.000000001", recipient: normalizeSuiAddress("0xabc") },
    { agent: "ARCHIVIST", amount: "0.5", recipient: normalizeSuiAddress("0x42") },
  ]);
  assert.equal(planTotal(saved), "0.500000001");
  assert.equal(enriched.requests[0]!.recipient, "0xAbC");
  assert.deepEqual(await readPlanFile(new Blob([JSON.stringify(saved)])), saved);
  assert.deepEqual(readLibrary(JSON.stringify([saved])), [saved]);
  const max = Array.from({ length: MAX_REQUESTS }, () => ({ ...request, amount: "18446744073.709551615" }));
  assert.equal(planTotal(parsePlan({ ...plan(), requests: max })), "147573952589.67641292");
});

test("all draft and envelope fields are checked before a preview is possible", () => {
  for (const patch of [
    { schema: "citadel-transfer-plan/v2" }, { id: "" }, { id: "broken/id" }, { name: "   " },
    { name: "A".repeat(65) }, { createdAt: -1 }, { createdAt: 1.5 }, { createdAt: 8.64e15 + 1 },
    { sample: "true" }, { requests: null }, { requests: [] }, { requests: Array(MAX_REQUESTS + 1).fill(request) },
    { requests: Array(2) }, { replayLog: [] }, { decision: "ALLOWED" },
  ]) assert.throws(() => parsePlan({ ...plan(), ...patch }));
  for (const invalid of [
    null, {}, { ...request, recipient: "" }, { ...request, agent: "OTHER" }, { ...request, amount: 1 },
    { ...request, recipient: "0x" + "a".repeat(65) }, { ...request, approval: true },
    ...["-1", "1e4", "0", "0.0000000001", "18446744073.709551616"].map(amount => ({ ...request, amount })),
  ]) assert.throws(() => parsePlan({ ...plan(), requests: [request, invalid] }), /Request 2/);
  assert.equal(parsePlan({ ...plan(), name: "  Travel  ", createdAt: 0 }).name, "Travel");
});

test("oversize and invalid UTF-8 or JSON files fail without parsing a partial draft", async () => {
  const data = JSON.stringify(plan());
  assert.equal((await readPlanFile(new Blob([data.padEnd(PLAN_MAX_BYTES)]))).name, "Travel");
  await assert.rejects(readPlanFile(new Blob([data.padEnd(PLAN_MAX_BYTES + 1)])), /32 KB/);
  const [start, end] = data.split("Travel");
  for (const bad of [new Blob(["{"]), new Blob([start!, Uint8Array.of(255), end!]), new Blob([])]) {
    await assert.rejects(readPlanFile(bad), /UTF-8 JSON/);
  }
  await assert.rejects(readPlanFile(new Blob([JSON.stringify([plan()])])), /valid Citadel draft/);
});

test("duplicate JSON keys cannot hide a different amount or recipient, even when escaped", async () => {
  const data = JSON.stringify({ ...plan(), name: 'Price {"amount": "0.5"} · "amount": 0.4' });
  assert.equal((await readPlanFile(new Blob([data]))).name, JSON.parse(data).name);
  for (const raw of [
    data.replace('"amount":', '"amount":"1", "amount":'),
    data.replace('"recipient":', '"recipient":"0xbadcafe", "\\u0072ecipient" :'),
    data.replace('"requests":', '"requests":[], "requests":'),
  ]) {
    await assert.rejects(readPlanFile(new Blob([raw])), /duplicate field/);
    assert.throws(() => readLibrary("[" + raw + "]"), /duplicate field/);
  }
});

test("unreadable collections remain byte-for-byte recoverable and cannot be overwritten", async () => {
  const valid = JSON.stringify([plan()]);
  for (const raw of [
    "", "{", "null", "{}", JSON.stringify([plan(), plan()]), JSON.stringify([plan(), null]),
    JSON.stringify([{ ...plan(), approvals: [] }]), JSON.stringify([{ ...plan(), requests: [{ ...request, decision: 1 }] }]),
    JSON.stringify(Array.from({ length: PLAN_LIMIT + 1 }, (_, i) => plan("item-" + i))),
    valid.padEnd(70_000),
  ]) {
    const store = storage(raw);
    assert.deepEqual(libraryState(store), { raw, plans: null });
    await assert.rejects(updateLibrary({ raw, plans: [] }, { add: plan("another") }, store));
    assert.equal(store.raw, raw);
    assert.equal(store.writes, 0);
  }
  assert.deepEqual(libraryState({
    ...storage(), getItem() { throw new Error("Storage disabled"); },
  }), { raw: undefined, plans: null });
});

test("new copies append without replacing existing plans, with explicit removal and a hard capacity", async () => {
  const store = storage();
  let state = snapshot(store);
  for (let i = 0; i < PLAN_LIMIT; i++) {
    state = await updateLibrary(state, { add: plan("plan-" + i) }, store);
    assert.deepEqual(state, snapshot(store));
  }
  assert.equal(state.plans[0]!.id, "plan-11");
  const full = store.raw;
  await assert.rejects(updateLibrary(state, { add: plan() }, store), /full/);
  await assert.rejects(updateLibrary(state, { remove: "missing" }, store), /changed/);
  assert.equal(store.raw, full);
  state = await updateLibrary(state, { remove: "plan-2" }, store);
  assert.equal(state.plans.length, PLAN_LIMIT - 1);
  assert(!state.plans.some(p => p.id === "plan-2"));
  await assert.rejects(updateLibrary(state, { add: plan("plan-0") }, store), /Duplicate/);
  assert.equal(store.writes, PLAN_LIMIT + 1);
});

test("concurrent attempts, a replaced ID, missed storage events and quota failures preserve the latest collection", async () => {
  const store = storage(JSON.stringify([plan()]));
  const viewed = snapshot(store);
  const attempts = await Promise.allSettled([
    updateLibrary(viewed, { add: plan("second") }, store),
    updateLibrary(viewed, { add: plan("third") }, store),
  ]);
  assert.equal(attempts.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(store.writes, 1);
  assert.equal(snapshot(store).plans.length, 2);
  const latest = JSON.stringify([{ ...plan(), name: "Replacement under the same ID" }]);
  store.raw = latest;
  await assert.rejects(updateLibrary(viewed, { remove: plan().id }, store), /changed/);
  await assert.rejects(updateLibrary(viewed, { add: plan("second") }, store), /changed/);
  store.blocked = true;
  await assert.rejects(updateLibrary(snapshot(store), { remove: plan().id }, store), { name: "QuotaExceededError" });
  assert.equal(store.raw, latest);
  assert.equal(store.writes, 1);
});
