import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, scenarioContext } from "../../../packages/policy/src/index.ts";
import { LEDGER_KEY, type Ledger } from "../src/lib/ledger.ts";
import { createLedgerStorage, type RecoveryReason } from "../src/lib/ledgerRecovery.ts";

const now = 1_800_000_000_000;
const encode = (state: Ledger) => JSON.stringify({ state, version: 0 });
function ledger(): Ledger {
  const policy = { ...scenarioContext().policy, updatedAt: now - DAY };
  const spend = { proposalId: "p", at: now, amount: "9007199254740993", asset: "SUI" };
  const replay = { proposalId: "p", at: now, nonce: "one", fingerprint: "local" };
  return { vaultId: "0x123", policy, spendHistory: [spend, { ...spend }], replayLog: [replay], evidence: [], attackResults: [] };
}
function edited() {
  const fresh = ledger();
  fresh.policy.paused = true;
  fresh.policy.updatedAt = now;
  return fresh;
}

function fixture(raw: string | null) {
  const memory = {
    raw, denied: false, blocked: false, writes: 0, after: () => {},
    getItem(key: string) {
      assert.equal(key, LEDGER_KEY);
      if (this.denied) throw new DOMException("Reading blocked", "SecurityError");
      return this.raw;
    },
    setItem(key: string, text: string) {
      assert.equal(key, LEDGER_KEY);
      if (this.blocked) throw new DOMException("Storage full", "QuotaExceededError");
      this.raw = text;
      this.writes++;
      this.after();
    },
  };
  const storage = createLedgerStorage({ ...ledger(), spendHistory: [], replayLog: [] }, () => memory);
  function issue(reason: RecoveryReason) {
    const status = storage.status;
    assert(status);
    assert.equal(status.reason, reason);
    return status;
  }
  return { storage, memory, issue };
}

test("raw recovery preserves malformed text verbatim, even an empty value, and never creates replacement data", () => {
  for (const raw of ["", " {\r\n  \"₹\": 1  ", JSON.stringify({ version: 1, state: ledger() })]) {
    const { storage, memory, issue } = fixture(raw);
    assert.equal(storage.load(), null);
    const first = issue("unreadable");
    assert.deepEqual(first.copies, ["browser"]);
    assert.equal(storage.recoveryCopy(first, "browser"), raw);
    assert.equal(storage.save(edited()), null);
    assert.equal(storage.retry(first, "save"), null);
    assert.equal(memory.raw, raw);
    memory.raw = null;
    assert.equal(storage.retry(first, "read"), null);
    assert.equal(storage.recoveryCopy(issue("missing"), "previous"), raw);
    assert.equal(storage.recoveryCopy(first, "browser"), undefined);
    memory.raw = encode(ledger());
    assert.deepEqual(storage.retry(issue("missing"), "read"), ledger());
    assert.equal(storage.status, null);
    assert.equal(memory.writes, 0);
  }
});

test("access denied on initial load has no invented backup, and a later successful read requires no write", () => {
  const { memory, storage, issue } = fixture(encode(ledger()));
  memory.denied = true;
  assert.equal(storage.load(), null);
  const unavailable = issue("denied");
  assert.deepEqual(unavailable.copies, []);
  assert.equal(storage.current(), false);
  assert.equal(storage.save(edited()), null);
  memory.denied = false;
  assert.deepEqual(storage.retry(unavailable, "read"), ledger());
  assert(storage.current());
  assert.equal(memory.writes, 0);
});

test("a lost or unreadable browser copy preserves the preceding data until a full copy returns", () => {
  const original = encode(ledger());
  const { memory, storage, issue } = fixture(original);
  assert(storage.load());
  memory.denied = true;
  assert(!storage.current());
  assert.equal(storage.recoveryCopy(issue("denied"), "previous"), original);
  memory.denied = false;
  memory.raw = "partial";
  assert.equal(storage.retry(issue("denied"), "read"), null);
  const bad = issue("unreadable");
  assert.equal(storage.recoveryCopy(bad, "previous"), original);
  assert.equal(storage.recoveryCopy(bad, "browser"), "partial");
  memory.raw = null;
  assert.equal(storage.retry(bad, "read"), null);
  memory.raw = encode(edited());
  assert.deepEqual(storage.retry(issue("missing"), "read"), edited());
  assert.equal(memory.writes, 0);
});

test("only previously absent storage may start as an empty ledger", () => {
  const { memory, storage, issue } = fixture(null);
  assert.deepEqual(storage.load()?.spendHistory, []);
  assert.equal(memory.writes, 0);
  assert(storage.save(ledger()));
  memory.raw = null;
  assert.equal(storage.load(), null);
  assert.equal(storage.recoveryCopy(issue("missing"), "previous"), encode(ledger()));
  assert.equal(memory.writes, 1);
});

test("cross-tab rollback detection respects repeated amounts, replay identity, policy dates and exact expiry", t => {
  t.mock.method(Date, "now", () => now);
  const { storage, memory, issue } = fixture(encode(ledger()));
  assert(storage.load());
  const changes: ((next: Ledger) => void)[] = [
    next => next.spendHistory.pop(),
    next => { next.spendHistory[0]!.amount = "9007199254740992"; },
    next => { next.replayLog = []; },
    next => { next.replayLog[0]!.nonce = "two"; },
    next => { next.policy.updatedAt = now - DAY - 1; },
    next => { next.policy.updatedAt = now - DAY; },
  ];
  for (const change of changes) {
    const next = edited();
    change(next);
    memory.raw = encode(next);
    assert.equal(storage.load(), null);
    const pause = issue("lost");
    assert.equal(storage.recoveryCopy(pause, "browser"), memory.raw);
    assert.equal(storage.recoveryCopy(pause, "previous"), encode(ledger()));
    assert.equal(storage.retry(pause, "save"), null);
  }
  const pruned = { ...edited(), spendHistory: [], replayLog: [] };
  memory.raw = encode(pruned);
  assert.equal(storage.load(), null);
  t.mock.method(Date, "now", () => now + DAY);
  assert.deepEqual(storage.retry(issue("lost"), "read"), pruned);
  assert.equal(memory.writes, 0);
});

test("retrying a quota failure is explicit, validates the tab copy and excludes transient fields", () => {
  const original = encode(ledger());
  const { storage, memory, issue } = fixture(original);
  assert(storage.load());
  const change = { ...edited(), review: "private draft", walletAddress: "0xcafe", recovery: "transient" };
  memory.blocked = true;
  assert.equal(storage.save(change), null);
  const full = issue("quota");
  assert(full.canRetrySave);
  assert.deepEqual(full.copies, ["browser", "tab"]);
  assert.equal(storage.recoveryCopy(full, "browser"), original);
  assert.equal(storage.recoveryCopy(full, "tab"), encode(edited()));
  assert(!JSON.stringify(full).includes("9007199254740993"));
  memory.blocked = false;
  assert.equal(storage.retry(full, "read"), null);
  assert.equal(memory.writes, 0);
  assert.equal(storage.retry(full, "save"), null, "A stale button cannot authorize a retry");
  const next = issue("write");
  assert.deepEqual(storage.retry(next, "save"), edited());
  assert.equal(memory.writes, 1);
  assert.equal(memory.raw, encode(edited()));
  assert.equal(storage.recoveryCopy(next, "tab"), undefined);
  assert.equal(storage.status, null);
});

test("retry on a changed browser copy keeps both versions separate and never overwrites a concurrent edit", () => {
  const { memory, storage, issue } = fixture(encode(ledger()));
  assert(storage.load());
  memory.blocked = true;
  assert.equal(storage.save(edited()), null);
  const full = issue("quota");
  const newer = encode({ ...ledger(), vaultId: "0x456" });
  memory.blocked = false;
  memory.raw = newer;
  assert.equal(storage.retry(full, "save"), null);
  const change = issue("conflict");
  assert.equal(change.canRetrySave, false);
  assert.equal(storage.recoveryCopy(change, "browser"), newer);
  assert.equal(storage.recoveryCopy(change, "previous"), encode(ledger()));
  assert.equal(storage.recoveryCopy(change, "tab"), encode(edited()));
  assert.equal(storage.retry(change, "save"), null);
  assert.equal(storage.retry(change, "read"), null);
  assert.equal(memory.raw, newer);
  assert.equal(memory.writes, 0);
});

test("a post-write race or denied read is never mistaken for a confirmed save", () => {
  for (const denied of [true, false]) {
    const { storage, memory, issue } = fixture(encode(ledger()));
    assert(storage.load());
    memory.after = () => {
      if (denied) memory.denied = true;
      else memory.raw = encode({ ...ledger(), vaultId: "0xdef" });
    };
    assert.equal(storage.save(edited()), null);
    const problem = issue(denied ? "denied" : "conflict");
    assert.equal(storage.recoveryCopy(problem, "tab"), encode(edited()));
    assert.equal(storage.retry(problem, "save"), null);
    memory.denied = false;
    memory.raw = encode(edited());
    assert.deepEqual(storage.retry(problem, "read"), edited());
    assert.equal(memory.writes, 1);
  }
});

test("malformed edits and activity loss never replace the previous ledger or become downloadable tab backups", t => {
  t.mock.method(Date, "now", () => now);
  const { storage, memory, issue } = fixture(encode(ledger()));
  assert(storage.load());
  for (const bad of [{ ...ledger(), vaultId: "" }, { ...ledger(), replayLog: [] }, { ...ledger(), spendHistory: [] }]) {
    assert.equal(storage.save(bad), null);
    const rejected = issue("invalid");
    assert(!rejected.canRetrySave);
    assert.equal(storage.recoveryCopy(rejected, "tab"), undefined);
    assert.equal(memory.raw, encode(ledger()));
    assert.deepEqual(storage.retry(rejected, "read"), ledger());
  }
  assert.equal(memory.writes, 0);
});
