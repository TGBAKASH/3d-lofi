import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Action, Actor, ControlSnapshot, Mandate, Payment } from "../../../packages/policy/src/mandate.ts";
import { createCitadelServer } from "../src/server.ts";

// A real process boundary prevents an in-memory cache from passing a restart
// test. The child receives only fixture paths and an explicit test environment.
if (process.send && process.argv[2] === "--control-fixture") {
  const [options] = await once(process, "message");
  const server = createCitadelServer({
    ...options, fetcher: async () => { throw new Error("The control fixture is offline."); },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  process.send(address.port);
  await once(process, "disconnect");
  server.close();
  await once(server, "close");
  process.exit(0);
}

const maker: Actor = { id: "operator-1", name: "Maker One", role: "maker" };
const alternate: Actor = { id: "operator-2", name: "Maker Two", role: "maker" };
const risk: Actor = { id: "operator-3", name: "Risk Desk", role: "risk" };
const treasury: Actor = { id: "operator-4", name: "Treasury Desk", role: "treasury" };
const auditor: Actor = { id: "operator-5", name: "Independent Reader", role: "auditor" };
const actors = [maker, alternate, risk, treasury, auditor];
const recipient = "0x" + "12".repeat(32);
const mandate: Mandate = {
  version: "TEST-01", limit: "100000000000", perRequest: "80000000000", dualAt: "50000000000",
  ttlMs: 600_000, recipients: [{ name: "Operations", address: recipient }],
};

function identities() {
  const tokens = new Map(actors.map(actor => [actor, randomBytes(32).toString("hex")]));
  const operators = actors.map(actor => ({
    ...actor, sha256: createHash("sha256").update(tokens.get(actor)!).digest("hex"),
  }));
  return { tokens, operators };
}

function fixture(t: TestContext) {
  const root = fileURLToPath(new URL("../../web/build/verification/", import.meta.url));
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "control-http-"));
  const controlFile = join(dir, "team.sqlite");
  const archiveFile = join(dir, "archive.json");
  const privateValues = new Set<string>();
  let child: ChildProcess | undefined;
  async function close() {
    if (!child) return;
    const processToStop = child;
    child = undefined;
    const stopped = once(processToStop, "exit", { signal: AbortSignal.timeout(8000) });
    if (processToStop.connected) processToStop.disconnect();
    try { assert.equal((await stopped)[0], 0); }
    finally { if (processToStop.exitCode === null) processToStop.kill(); }
  }
  t.after(async () => {
    try { await close(); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  });

  async function start(policy: Mandate | null = mandate) {
    await close();
    const { tokens, operators } = identities();
    for (const token of tokens.values()) privateValues.add(token);
    for (const row of operators) privateValues.add(row.sha256);
    const env = policy ? { CITADEL_CONTROL_TEAM: JSON.stringify({ operators, mandate: policy }) } : {};
    const worker = fork(new URL(import.meta.url), ["--control-fixture"], {
      env: {}, execArgv: [], windowsHide: true, stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    child = worker;
    const ready = once(worker, "message", { signal: AbortSignal.timeout(8000) });
    worker.send({ env, controlFile, archiveFile });
    const [port] = await ready;
    const url = "http://127.0.0.1:" + port + "/api/control";

    return Object.assign(async function request(actor?: Actor, body?: unknown, status = 200,
        options: { practice?: string; query?: string; type?: string; method?: string } = {}) {
      const headers = new Headers({ "content-type": options.type ?? "application/json" });
      if (actor) headers.set("authorization", "Bearer " + tokens.get(actor));
      if (options.practice) headers.set("x-citadel-practice", options.practice);
      const response = await fetch(url + (options.query ?? ""), {
        method: options.method ?? (body === undefined ? "GET" : "POST"), headers,
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000), redirect: "error",
      });
      const raw = await response.text();
      assert.equal(response.status, status);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
      const wire = raw + JSON.stringify([...response.headers]);
      for (const value of privateValues) assert.ok(!wire.includes(value), "Credentials escaped into a response.");
      assert.ok(!wire.includes("sha256") && !wire.includes("operators") && !wire.includes(dir));
      const data = JSON.parse(raw);
      if (status >= 400) {
        assert.deepEqual(Object.keys(data).sort(), ["error", "ok"]);
        assert.equal(data.ok, false);
        assert.equal(typeof data.error, "string");
      } else {
        assert.equal(data.authorizesExecution, false);
        assert.equal(data.mode, policy ? "team" : "practice");
        if (policy) {
          assert.ok(!Object.hasOwn(data, "actors"));
          if (actor) assert.deepEqual(data.actor, actor);
        }
      }
      return data as ControlSnapshot;
    }, { url });
  }
  return { start, close, controlFile };
}

function submit(policy: string, reference = "OPS-404") {
  return { action: "submit", policy, key: randomUUID(), reference,
    amount: mandate.dualAt, purpose: "Fund operations", recipient };
}
function decision(p: Payment, action: Action = "approve") {
  return { action, policy: p.policy, id: p.id, version: p.version, key: randomUUID(), note: "Checked allocation" };
}

test("team sign-in reveals no ledger, practice identity or roster and each operator gets their configured role", async t => {
  const f = fixture(t);
  const request = await f.start();
  const gate = { mode: "team", signInRequired: true, authorizesExecution: false };
  assert.deepEqual(await request(), gate);
  await request(undefined, undefined, 401, { practice: "maker" });
  await request(undefined, submit(mandate.version), 401);
  await request(maker, undefined, 401, { practice: "maker" });
  assert.equal(existsSync(f.controlFile), false);
  for (const actor of actors) {
    const view = await request(actor);
    assert.deepEqual(view.payments, []);
    assert.deepEqual(view.events, []);
    assert.equal(view.held, "0");
    assert.match(view.mandate.version, /^TEST-01-[a-f0-9]{16}$/);
    assert.deepEqual({ ...view.mandate, version: mandate.version }, mandate);
  }
  const c = submit((await request(maker)).mandate.version);
  await request(auditor, c, 403);
  await request(maker, { ...c, actor: alternate }, 400);
  const view = await request(maker, c);
  assert.deepEqual(view.payments[0]!.maker, maker);
  assert.deepEqual(await request(), gate);
  assert.deepEqual((await request(auditor)).events, view.events);
});

test("ordered approval, durable retry across separate processes, and withdrawal by the original maker", async t => {
  const f = fixture(t);
  const request = await f.start();
  const c = submit((await request(maker)).mandate.version);
  const pending = await request(maker, c);
  const first = pending.payments[0]!;
  assert.deepEqual(first.required, ["risk", "treasury"]);
  assert.equal(first.expiresAt, pending.now + mandate.ttlMs);
  assert.equal(pending.held, c.amount);
  await request(treasury, decision(first), 403);
  await request(auditor, decision(first), 403);
  await request(maker, decision(first), 403);
  await request(alternate, decision(first, "withdraw"), 403);
  const reviewed = await request(risk, decision(first));
  const second = reviewed.payments[0]!;
  assert.equal(second.status, "pending");
  assert.deepEqual(second.approvals, [risk]);
  await request(treasury, decision(first), 409);
  const final = decision(second);
  const approved = await request(treasury, final);
  assert.equal(approved.payments[0]!.status, "approved");
  assert.deepEqual(approved.payments[0]!.approvals, [risk, treasury]);
  assert.deepEqual(approved.events.map(e => [e.seq, e.actor, e.heldAfter]), [
    [3, treasury, c.amount], [2, risk, c.amount], [1, maker, c.amount],
  ]);
  await f.close();
  assert.ok(existsSync(f.controlFile));
  // The restarted server uses the same roster with newly generated tokens.
  const restarted = await f.start();
  const restored = await restarted(auditor);
  assert.equal(restored.mandate.version, c.policy);
  assert.deepEqual(restored.payments, approved.payments);
  assert.deepEqual(restored.events, approved.events);
  assert.equal(restored.held, c.amount);
  assert.deepEqual((await restarted(treasury, final)).events, approved.events);
  await restarted(treasury, { ...final, note: "Changed note" }, 409);
  await restarted(alternate, decision(restored.payments[0]!, "withdraw"), 403);
  const released = await restarted(maker, decision(restored.payments[0]!, "withdraw"));
  assert.equal(released.held, "0");
  assert.equal(released.payments[0]!.status, "withdrawn");
  assert.equal(released.events[0]!.seq, 4);
});

test("practice stays in memory even with the same configured file as an existing team", async t => {
  const f = fixture(t);
  const practice = await f.start(null);
  const demo = await practice();
  assert.equal(demo.actor.role, "risk");
  assert.deepEqual(demo.actors?.map(a => a.role), ["maker", "risk", "treasury", "auditor"]);
  assert.ok(demo.payments.length > 0);
  const c = { ...submit(demo.mandate.version, "PRACTICE-ONLY"), recipient: demo.mandate.recipients[0]!.address };
  await practice(undefined, c, 403);
  await practice(maker, c, 403);
  const exercise = await practice(undefined, c, 200, { practice: "maker" });
  assert.equal(exercise.payments[0]!.reference, c.reference);
  assert.equal(exercise.payments[0]!.maker.id, "maker");
  assert.equal(existsSync(f.controlFile), false);
  const live = await f.start();
  const clean = await live(maker);
  assert.deepEqual(clean.payments, []);
  assert.deepEqual(clean.events, []);
  const team = await live(maker, submit(clean.mandate.version, "TEAM-ONLY"));
  const practiceAgain = await f.start(null);
  const reset = await practiceAgain(undefined, undefined, 200, { practice: "auditor" });
  assert.deepEqual(reset.payments.map(p => p.reference), demo.payments.map(p => p.reference));
  assert.equal(reset.held, demo.held);
  const rebound=await new Promise<number>((resolve,reject)=>{
    const req=httpRequest(new URL(practiceAgain.url),{headers:{host:"external.invalid:8788"}},res=>{
      res.resume();resolve(res.statusCode??0);
    });
    req.on("error",reject);req.end();
  });
  assert.equal(rebound,403);
  const teamAgain = await f.start();
  const restored = await teamAgain(auditor);
  assert.deepEqual(restored.payments, team.payments);
  assert.deepEqual(restored.events, team.events);
});

test("editing limits under the same name invalidates holds and refuses the old preview on the first write", async t => {
  const f = fixture(t);
  const original = await f.start();
  const policy = (await original(maker)).mandate.version;
  const submission = submit(policy);
  const pending = (await original(maker, submission)).payments[0]!;
  const reviewed = (await original(risk, decision(pending))).payments[0]!;
  const preview = decision(reviewed);
  const updated = await f.start({ ...mandate, perRequest: "70000000000" });
  await updated(treasury, preview, 409);
  const current = await updated(auditor);
  assert.notEqual(current.mandate.version, policy);
  assert.equal(current.held, "0");
  assert.equal(current.payments[0]!.status, "invalidated");
  assert.deepEqual(current.events.map(e => e.action), ["invalidate", "approve", "submit"]);
  assert.equal(current.events[0]!.actor.id, "system");
  await updated(maker, submission, 409);
  await updated(treasury, { ...preview, policy: current.mandate.version }, 409);
  const fresh = await updated(maker, submit(current.mandate.version, "OPS-405"));
  assert.equal(fresh.held, submission.amount);
  assert.equal(fresh.events.length, 4);
  assert.equal(fresh.payments[0]!.status, "pending");
});

test("invalid wire fields, amounts and decision metadata leave the ledger unchanged", async t => {
  const request = await fixture(t).start();
  const c = submit((await request(maker)).mandate.version);
  await request(maker, undefined, 405, { method: "PUT" });
  await request(maker, undefined, 400, { query: "?mode=practice" });
  await request(maker, c, 415, { type: "text/plain" });
  await request(maker, [], 400);
  for (const change of [
    { key: "short" }, { key: "x".repeat(65) }, { action: "execute" }, { reference: "a/mixed" },
    { amount: 1 }, { amount: "0" }, { amount: "01" }, { amount: "-1" }, { amount: "1.1" },
    { amount: "18446744073709551616" }, { amount: "80000000001" }, { policy: "" },
    { recipient: "0x0" }, { recipient: "bad-address" }, { purpose: "ab" }, { purpose: "line\nbreak" },
    { purpose: "x".repeat(161) }, { purpose: undefined }, { role: "maker" }, { held: "0" }, { now: 0 },
  ]) await request(maker, { ...c, ...change }, 400);
  await request(maker, { ...c, recipient: "0x" + "21".repeat(32) }, 403);
  await request(maker, { ...c, policy: mandate.version }, 409);
  assert.deepEqual((await request(auditor)).events, []);
  const submitted = await request(maker, c);
  const d = decision(submitted.payments[0]!, "reject");
  for (const change of [
    { version: 0 }, { version: "1" }, { version: 1.5 }, { version: Number.MAX_SAFE_INTEGER + 1 },
    { note: "" }, { note: "x".repeat(241) }, { note: "hidden\u200Btext" }, { actor: risk }, { id: undefined },
  ]) await request(risk, { ...d, ...change }, 400);
  assert.deepEqual((await request(auditor)).events, submitted.events);
  const rejected = await request(risk, d);
  assert.equal(rejected.held, "0");
  assert.equal(rejected.payments[0]!.status, "rejected");
});

test("invalid team configuration stops startup without creating a ledger or falling back to practice", t => {
  const { controlFile } = fixture(t);
  const { operators } = identities();
  const badRosters = [
    operators.slice(0, -1),
    [...operators, { ...operators[0], id: "duplicate-digest" }],
    operators.map((o, i) => i === 0 ? { ...o, id: alternate.id } : o),
    operators.map((o, i) => i === 0 ? { ...o, id: "system" } : o),
    operators.map((o, i) => i === 0 ? { ...o, sha256: "malformed" } : o),
  ];
  const badPolicies = [
    { ttlMs: 59_999 }, { ttlMs: 604_800_001 }, { limit: "0" }, { limit: "1" }, { dualAt: "100000000001" },
    { recipients: [] }, { recipients: [{ name: "Zero", address: "0x0" }] },
    { recipients: [...mandate.recipients, { name: "Duplicate", address: recipient }] },
    { recipients: [...mandate.recipients, { name: "OPERATIONS", address: "0x" + "21".repeat(32) }] },
  ];
  for (const raw of [
    "", "{", "null", "{}", JSON.stringify({ operators, mandate, practice: true }),
    ...badRosters.map(rows => JSON.stringify({ operators: rows, mandate })),
    ...badPolicies.map(changes => JSON.stringify({ operators, mandate: { ...mandate, ...changes } })),
  ]) {
    assert.throws(() => createCitadelServer({ env: { CITADEL_CONTROL_TEAM: raw }, controlFile }),
      { message: "Invalid CITADEL_CONTROL_TEAM. Review the roster and mandate configuration." });
  }
  assert.equal(existsSync(controlFile), false);
});
