import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Action, Actor, ControlCommand, Mandate, Payment } from "../../../packages/policy/src/mandate.ts";
import { openControlBook } from "../src/controlBook.ts";
import { ApiError } from "../src/http.ts";

const maker: Actor = { id: "m1", name: "Maker", role: "maker" };
const other = { ...maker, id: "m2" };
const risk: Actor = { id: "r1", name: "Risk", role: "risk" };
const treasury: Actor = { id: "t1", name: "Treasury", role: "treasury" };
const auditor: Actor = { id: "a1", name: "Reader", role: "auditor" };
const now = 1_800_000_000_000;
const recipient = "0x" + "1".repeat(64);
const mandate: Mandate = {
  version: "v1", limit: "100", perRequest: "80", dualAt: "50", ttlMs: 60_000,
  recipients: [{ name: "A", address: recipient }, { name: "B", address: "0x" + "2".repeat(64) }],
};

function submit(reference: string, amount = "50") {
  return { action: "submit" as const, policy: mandate.version, key: "request-" + reference,
    reference, recipient, amount, purpose: "Invoice " + reference };
}
function act(p: Payment, action: Action) {
  return { action, policy: p.policy, id: p.id, version: p.version, note: "Decision: " + action,
    key: p.id + "-" + p.version + "-" + action };
}
const status = (code: number) => (e: unknown) => e instanceof ApiError && e.status === code;
function memory(t: TestContext) {
  const book = openControlBook(":memory:");
  t.after(book.close);
  return book.run;
}
function database(t: TestContext) {
  const dir = mkdtempSync(fileURLToPath(new URL("../.control-test-", import.meta.url)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "data", "book.sqlite");
}

test("only a maker may reserve for an allowed recipient, within both exact MIST limits", t => {
  const run = memory(t);
  const large = { ...mandate, limit: "9007199254740995", perRequest: "9007199254740993" };
  const a = submit("inv-001", large.perRequest);
  for (const actor of [auditor, treasury, risk]) assert.throws(() => run(actor, large, now, a), status(403));
  assert.throws(() => run(maker, large, now, { ...a, recipient: "unknown" }), status(403));
  for (const amount of ["0", "-1", "0.5", "01", "9007199254740994"]) {
    assert.throws(() => run(maker, large, now, { ...a, amount }), status(400));
  }
  const first = run(maker, large, now, a);
  assert.equal(first.held, large.perRequest);
  assert.equal(first.payments[0]!.reference, "INV-001");
  assert.equal(first.events[0]!.seq, 1);
  const full = run(other, large, now, submit("inv-002", "2"));
  assert.equal(full.held, large.limit);
  assert.throws(() => run(maker, large, now, submit("inv-003", "1")), status(409));
  assert.deepEqual(run(auditor, large, now), full);
});

test("at the dual threshold risk precedes treasury and no identity can review twice or self-review", t => {
  const run = memory(t);
  const p = run(maker, mandate, now, submit("dual")).payments[0]!;
  assert.deepEqual(p.required, ["risk", "treasury"]);
  for (const actor of [maker, auditor, treasury, { ...risk, id: maker.id }]) {
    for (const action of ["approve", "reject"] as const) {
      assert.throws(() => run(actor, mandate, now, act(p, action)), status(403));
    }
  }
  const reviewed = run(risk, mandate, now, act(p, "approve")).payments[0]!;
  assert.equal(reviewed.status, "pending");
  assert.deepEqual(reviewed.approvals, [risk]);
  assert.throws(() => run(treasury, mandate, now, act(p, "approve")), status(409));
  for (const actor of [risk, { ...treasury, id: risk.id }, { ...treasury, id: maker.id }]) {
    assert.throws(() => run(actor, mandate, now, act(reviewed, "reject")), status(403));
    assert.throws(() => run(actor, mandate, now, act(reviewed, "approve")), status(403));
  }
  const result = run(treasury, mandate, now, act(reviewed, "approve"));
  const approved = result.payments[0]!;
  assert.equal(approved.status, "approved");
  assert.deepEqual(approved.approvals, [risk, treasury]);
  assert.equal(result.held, "50");
  assert.throws(() => run(treasury, mandate, now, act(approved, "reject")), status(409));
  assert.throws(() => run(other, mandate, now, act(approved, "withdraw")), status(403));
  assert.throws(() => run(maker, mandate, now, submit("over", "51")), status(409));
  const closed = run(maker, mandate, now, act(approved, "withdraw"));
  assert.equal(closed.held, "0");
  assert.equal(closed.payments[0]!.status, "withdrawn");
  assert.deepEqual(closed.events.map(e => [e.seq, e.action, e.actor.id, e.version, e.heldAfter, e.note]), [
    [4, "withdraw", maker.id, 4, "0", "Decision: withdraw"],
    [3, "approve", treasury.id, 3, "50", "Decision: approve"],
    [2, "approve", risk.id, 2, "50", "Decision: approve"],
    [1, "submit", maker.id, 1, "50", "Invoice dual"],
  ]);
});

test("one reviewer below threshold, globally unique references and duplicates limited to live holds", t => {
  const run = memory(t);
  const p = run(maker, mandate, now, submit("lower", "49")).payments[0]!;
  assert.deepEqual(p.required, ["treasury"]);
  assert.throws(() => run(other, mandate, now, submit("duplicate", "49")), status(409));
  assert.throws(() => run(risk, mandate, now, act(p, "reject")), status(403));
  const approved = run(treasury, mandate, now, act(p, "approve")).payments[0]!;
  assert.equal(approved.status, "approved");
  assert.throws(() => run(other, mandate, now, submit("duplicate", "49")), status(409));
  const b = run(other, mandate, now, { ...submit("second", "49"), recipient: mandate.recipients[1]!.address });
  assert.equal(b.held, "98");
  assert.equal(b.payments[0]!.reference, "SECOND");
  assert.throws(() => run(maker, mandate, now, act(b.payments[0]!, "withdraw")), status(403));
  const rejected = run(treasury, mandate, now, act(b.payments[0]!, "reject"));
  assert.equal(rejected.held, "49");
  assert.equal(rejected.payments[0]!.status, "rejected");
  run(maker, mandate, now, act(approved, "withdraw"));
  assert.throws(() => run(other, mandate, now, submit("LOWER", "30")), status(409));
  const again = run(other, mandate, now, submit("duplicate", "49")).payments[0]!;
  assert.equal(run(other, mandate, now, act(again, "withdraw")).held, "0");
});

test("same-recipient splits escalate on cumulative exposure without changing earlier approvals", t => {
  const run = memory(t);
  const first = run(maker, mandate, now, submit("first", "32")).payments[0]!;
  const approved = run(treasury, mandate, now + 1, act(first, "approve")).payments[0]!;
  const second = run(other, mandate, now + 2, submit("second", "18"));
  const split = second.payments[0]!;
  assert.deepEqual(second.payments[1], approved);
  assert.deepEqual(split.required, ["risk", "treasury"]);
  assert.throws(() => run(treasury, mandate, now + 3, act(split, "approve")), status(403));
  const third = run(maker, mandate, now + 4, { ...submit("other", "18"), recipient: mandate.recipients[1]!.address });
  assert.deepEqual(third.payments[0]!.required, ["treasury"]);
  const fourth = run(maker, mandate, now + 5, submit("fourth", "1")).payments[0]!;
  assert.deepEqual(fourth.required, ["risk", "treasury"]);
  run(risk, mandate, now + 6, act(split, "reject"));
  const below = run(maker, mandate, now + 7, submit("below", "16"));
  assert.deepEqual(below.payments[0]!.required, ["treasury"]);
  assert.deepEqual(below.payments[1], fourth);
});

test("the review path retains its exact submission basis after other holds close or the mandate changes", t => {
  const run = memory(t);
  const prior = run(maker, mandate, now, submit("carry", "33")).payments[0]!;
  const request = run(other, mandate, now + 1, submit("balance", "17")).payments[0]!;
  const basis = { recipientHeldBefore: "33", dualAt: "50" };
  assert.deepEqual(request.reviewBasis, basis);
  run(maker, mandate, now + 2, act(prior, "withdraw"));
  const reduced = run(risk, mandate, now + 3, act(request, "approve"));
  assert.equal(reduced.held, "17");
  assert.deepEqual(reduced.payments[0]!.reviewBasis, basis);
  const archived = run(auditor, { ...mandate, dualAt: "60" }, now + 4).payments[0]!;
  assert.equal(archived.status, "invalidated");
  assert.deepEqual(archived.reviewBasis, basis);
  assert.deepEqual(archived.required, ["risk", "treasury"]);
});

test("the server clock cannot precede the latest recorded event on read, replay or write", t => {
  const run = memory(t);
  const c = submit("clock");
  const p = run(maker, mandate, now, c).payments[0]!;
  const latest = run(risk, mandate, now + 10, act(p, "approve"));
  assert.throws(() => run(auditor, mandate, now + 9), status(409));
  assert.throws(() => run(maker, mandate, now + 9, c), status(409));
  assert.throws(() => run(maker, mandate, now + 9, submit("new", "1")), status(409));
  assert.deepEqual(run(auditor, mandate, now + 10), latest);
});

test("the 500 active limit and recent history window preserve every live approval and reservation", t => {
  const run = memory(t);
  const large = { ...mandate, limit: "200000", perRequest: "1000" };
  let at = now;
  const oldest = run(maker, large, at++, submit("first", "1")).payments[0]!;
  const approved = run(treasury, large, at++, act(oldest, "approve")).payments[0]!;
  let last = approved;
  for (let i = 2; i <= 500; i++) {
    last = run(maker, large, at++, submit("index-" + i, String(i))).payments[0]!;
  }
  const overflow = submit("overflow", "501");
  assert.throws(() => run(maker, large, at++, overflow), status(409));
  run(maker, large, at++, act(last, "withdraw"));
  const result = run(maker, large, at++, overflow);
  assert.equal(result.held, "125251");
  assert.equal(result.payments.length, 501);
  assert.deepEqual(result.payments.at(-1), approved);
  const history = result.events.filter(e => e.id === oldest.id);
  assert.deepEqual(history.map(e => e.action), ["approve", "submit"]);
  assert.equal(new Set(result.events.map(e => e.seq)).size, result.events.length);
  const expired = run(auditor, large, at + large.ttlMs);
  assert.equal(expired.held, "0");
  assert.equal(expired.payments.length, 500);
  assert.equal(expired.events.length, 500);
  assert.equal(expired.events[0]!.heldAfter, "0");
  assert.throws(() => run(maker, large, at + large.ttlMs + 1, submit("FIRST", "2")), status(409));
});

test("expiry is inclusive for pending and approved holds and stale posts never resurrect them", t => {
  const run = memory(t);
  const p = run(maker, mandate, now, submit("pending", "51")).payments[0]!;
  const second = run(maker, mandate, now + 1, {
    ...submit("approved", "49"), recipient: mandate.recipients[1]!.address,
  }).payments[0]!;
  run(treasury, mandate, now + 2, act(second, "approve"));
  const end = now + mandate.ttlMs;
  assert.equal(run(auditor, mandate, end - 1).held, "100");
  assert.throws(() => run(risk, mandate, end, act(p, "approve")), status(409));
  assert.equal(run(auditor, mandate, end).held, "49");
  const expired = run(auditor, mandate, end + 1);
  assert.equal(expired.held, "0");
  assert.deepEqual(expired.payments.map(p => p.status), ["expired", "expired"]);
  assert.deepEqual(expired.events.slice(0, 2).map(e => [e.action, e.at, e.heldAfter, e.version]),
    [["expire", end + 1, "0", 3], ["expire", end, "49", 2]]);
  assert.deepEqual(run(maker, mandate, end + 2, submit("pending", "51")), expired);
  assert.equal(run(maker, mandate, end + 3, submit("new", "51")).held, "51");
});

test("a policy change invalidates holds despite a refused action, including edits with the same version", t => {
  const run = memory(t);
  const a = run(maker, mandate, now, submit("first", "49")).payments[0]!;
  const approved = run(treasury, mandate, now, act(a, "approve")).payments[0]!;
  run(maker, mandate, now, submit("second", "50"));
  const next = { ...mandate, version: "v2" };
  assert.throws(() => run(maker, next, now, act(approved, "withdraw")), status(409));
  const result = run(auditor, mandate, now);
  assert.equal(result.held, "0");
  assert.deepEqual(result.payments.map(p => p.status), ["invalidated", "invalidated"]);
  assert.deepEqual(result.events.slice(0, 2).map(e => e.action), ["invalidate", "invalidate"]);
  assert.throws(() => run(maker, next, now, submit("second", "50")), status(409));
  const third = run(maker, mandate, now, submit("third", "50")).payments[0]!;
  const altered = { ...mandate, dualAt: "51" };
  assert.throws(() => run(risk, altered, now, act(third, "approve")), status(409));
  assert.equal(run(auditor, altered, now).held, "0");
});

test("restart preserves receipts scoped to the actor and exact command, even after a decision", t => {
  const path = database(t);
  const original = openControlBook(path);
  const c = submit("retry");
  let p: Payment;
  try { p = original.run(maker, mandate, now, c).payments[0]!; }
  finally { original.close(); }
  const reopened = openControlBook(path);
  const { run } = reopened;
  try {
    const approved = act(p, "approve");
    const reviewed = run(risk, mandate, now, approved);
    const { purpose, ...rest } = c;
    assert.deepEqual(run(maker, mandate, now, { purpose, ...rest }), reviewed);
    assert.deepEqual(run(risk, mandate, now, approved), reviewed);
    assert.throws(() => run(maker, mandate, now, { ...c, purpose: "Different" }), status(409));
    assert.throws(() => run(risk, mandate, now, { ...approved, note: "Different" }), status(409));
    assert.throws(() => run(risk, mandate, now, { ...approved, id: "missing", key: "new" }), status(404));
    assert.equal(run(other, mandate, now, { ...submit("new", "1"), key: c.key }).held, "51");
  } finally { reopened.close(); }
});

test("a failure after recording an event rolls back payment, event and receipt as a unit", t => {
  const path = database(t);
  const book = openControlBook(path);
  const connection = new DatabaseSync(path);
  try {
    const before = book.run(maker, mandate, now, submit("fault"));
    connection.exec("CREATE TRIGGER fail BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT, 'write failed'); END");
    const decision = act(before.payments[0]!, "reject");
    assert.throws(() => book.run(risk, mandate, now, decision), /write failed/);
    connection.exec("DROP TRIGGER fail");
    assert.deepEqual(book.run(auditor, mandate, now), before);
    const result = book.run(risk, mandate, now, decision);
    assert.equal(result.events[0]!.seq, 2);
    assert.equal(result.held, "0");
  } finally { connection.close(); book.close(); }
});

// Each contender opens its own connection before either gets the start signal.
async function race(path: string, contenders: [Actor, ControlCommand][]) {
  const workers = contenders.map(([actor, command]) => new Worker(`
    const { parentPort, workerData: d } = require("node:worker_threads");
    import(d.url).then(({ openControlBook }) => {
      const book = openControlBook(d.path);
      parentPort.once("message", () => {
        try { book.run(d.actor, d.mandate, d.now, d.command); parentPort.postMessage(200); }
        catch (error) { parentPort.postMessage(error.status || error.message); }
        finally { book.close(); }
      });
      parentPort.postMessage("ready");
    });
  `, { eval: true, workerData: { actor, command, path, mandate, now,
    url: new URL("../src/controlBook.ts", import.meta.url).href } }));
  try {
    await Promise.all(workers.map(worker => once(worker, "message")));
    const results = workers.map(worker => once(worker, "message"));
    for (const worker of workers) worker.postMessage("start");
    return (await Promise.all(results)).flat().sort();
  } finally { await Promise.all(workers.map(worker => worker.terminate())); }
}

test("concurrent reservations and competing decisions each have one winner across connections", async t => {
  const path = database(t);
  const book = openControlBook(path);
  try {
    assert.deepEqual(await race(path, [[maker, submit("a", "60")], [other, submit("b", "61")]]), [200, 409]);
    const first = book.run(auditor, mandate, now);
    assert.equal(first.payments.length, 1);
    const p = first.payments[0]!;
    assert.equal(first.held, p.amount);
    assert.deepEqual(await race(path, [[risk, act(p, "approve")], [risk, act(p, "reject")]]), [200, 409]);
    const result = book.run(auditor, mandate, now);
    assert.equal(result.events.length, 2);
    assert.equal(result.payments[0]!.version, 2);
    assert.equal(result.held, result.events[0]!.action === "approve" ? p.amount : "0");
  } finally { book.close(); }
});
