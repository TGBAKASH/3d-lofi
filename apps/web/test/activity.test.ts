import assert from "node:assert/strict";
import { test } from "node:test";
import { toBase58 } from "@mysten/sui/utils";
import {
  DAY, MAX_U64, createSuiProposal, evaluatePolicy, intentFingerprint, projectTransfers, scenarioContext,
} from "../../../packages/policy/src/index.ts";
import { activityPage, createActivityReader } from "../src/lib/activity.ts";
import { recordSpend, type EvidenceRecord, type Ledger } from "../src/lib/ledger.ts";

const now = 1_800_000_000_000;
const { safeRecipient, policy } = scenarioContext();
const draft = { agent: "GLACIER" as const, amount: "0.02", recipient: safeRecipient };
const digest = (n: number) => toBase58(new Uint8Array(32).fill(n));
const spend = (proposalId: string, at: number, amount: bigint, asset = "SUI") => ({ proposalId, at, asset, amount: String(amount) });

function empty(): Ledger {
  return { vaultId: "0x1", policy, spendHistory: [], replayLog: [], evidence: [], attackResults: [] };
}

function execution(n: number, createdAt = now, legs = 1): EvidenceRecord {
  const proposal = createSuiProposal(draft, { vaultId: policy.vaultId, id: "p" + n, nonce: "n" + n, createdAt });
  proposal.simulation = { status: "success", messages: [] };
  proposal.intent.commands = Array.from({ length: legs }, () => ({ ...proposal.intent.commands[0]! }));
  proposal.declared.amount = String(BigInt(legs) * 20_000_000n);
  return {
    id: "ev" + n, kind: "execution", createdAt, title: "Transfer", summary: "", proposal, txDigest: digest(n),
    decision: evaluatePolicy({ ...empty(), proposal, now: createdAt }),
  };
}

function active(read: ReturnType<typeof createActivityReader>, at = now) {
  const result = read(at);
  assert.equal(result.status, "active");
  return result;
}

test("empty history, unavailable storage and device clock issues are distinct", () => {
  assert.deepEqual(createActivityReader(null)(now), { status: "unavailable" });
  const ledger = empty();
  ledger.evidence.push(execution(1));
  ledger.spendHistory.push(spend("earlier", now - DAY, 8n), spend("other", now, 1n, "USDC"));
  assert.deepEqual(createActivityReader(ledger)(now), { status: "empty" });
  ledger.spendHistory.push(spend("new", now + 1, 42n), spend("other", now + 2, 1n, "WAL"));
  ledger.replayLog.push({ proposalId: "r", nonce: "nonce", fingerprint: "f", at: now + 3 });
  const read = createActivityReader(ledger);
  for (const at of [now, now + 1, now + 2]) assert.deepEqual(read(at), { status: "clock" });
  assert.equal(active(read, now + 3).total, 42n);
  assert.deepEqual(read(now), { status: "clock" });
});

test("exact MIST totals and simultaneous expiries agree with the current forecast, even above the limit", () => {
  const ledger = empty();
  const first = now - DAY + 1;
  ledger.spendHistory = [
    spend("p", now, 1n), spend("q", first, 9n), spend("p", first, MAX_U64), spend("p", first, 1n, "WAL"),
    spend("p", first, MAX_U64), spend("outside", now - DAY, 7n), spend("r", first + 1, 10n),
  ];
  const before = structuredClone(ledger);
  const read = createActivityReader(ledger);
  const current = active(read);
  assert.equal(current.total, 2n * MAX_U64 + 20n);
  assert.deepEqual(current.next, { at: now + 1, amount: 2n * MAX_U64 + 9n });
  assert.deepEqual(current.groups.map(g => [g.proposalId, g.at, g.legs]), [
    ["q", first, [9n]], ["p", first, [MAX_U64, MAX_U64]], ["r", first + 1, [10n]], ["p", now, [1n]],
  ]);
  const plan = projectTransfers({ ...ledger, requests: [draft], now });
  assert.equal(plan.current.left, 0n);
  for (const frame of plan.frames) {
    if (!frame.spent) assert.equal(read(frame.at).status, "empty");
    else assert.equal(active(read, frame.at).total, frame.spent);
  }
  assert.equal(current.next.amount, plan.frames[1]?.released);
  assert.equal(active(read, now + 1).total, 11n);
  const last = active(read, now + 2);
  assert.deepEqual(last.next, { at: now + DAY, amount: 1n });
  assert.equal(read(now + DAY - 1), last);
  assert.equal(read(now + DAY).status, "empty");
  assert.deepEqual(active(read), current);
  assert.deepEqual(ledger, before);
});

test("one matching archive record can explain multiple equal legs and separate uses of a proposal", () => {
  const entry = execution(1, now - 10, 2);
  const first = recordSpend(empty(), entry);
  const second = recordSpend(first, { ...entry, createdAt: now, id: "ev2", txDigest: digest(2) });
  const activity = active(createActivityReader(second));
  assert.equal(activity.total, 80_000_000n);
  assert.deepEqual(activity.groups.map(g => [g.evidenceId, g.legs]), [
    ["ev1", [20_000_000n, 20_000_000n]], ["ev2", [20_000_000n, 20_000_000n]],
  ]);
  const simultaneous = recordSpend(first, { ...entry, id: "ev2", txDigest: digest(2) });
  const combined = active(createActivityReader(simultaneous));
  assert.equal(combined.groups.length, 1);
  assert.equal(combined.groups[0]!.evidenceId, undefined);
  assert.equal(combined.groups[0]!.legs.length, 4);
  assert.equal(combined.total, 80_000_000n);
});

test("missing, duplicate or inconsistent evidence never changes spending or opens a guessed record", () => {
  const original = recordSpend(empty(), execution(1, now, 2));
  const changes: ((l: Ledger, e: EvidenceRecord, r: Ledger["replayLog"][number]) => void)[] = [
    l => { l.evidence = []; },
    l => { l.replayLog = []; },
    (l, e) => { l.evidence.push({ ...e, kind: "tribunal", txDigest: undefined }); },
    (l, e) => { l.evidence.push({ ...e, id: "another", txDigest: digest(2) }); },
    (l, e) => { l.evidence.push({ ...execution(2), txDigest: e.txDigest }); },
    (l, _, r) => { l.replayLog.push({ ...r, txDigest: digest(2) }); },
    (l, _, r) => { l.replayLog.push({ ...r, at: now - 1 }); },
    (_, e) => { e.kind = "attack"; },
    (_, e) => { e.kind = "proposal"; },
    (_, e) => { e.kind = "tribunal"; },
    (_, e) => { e.createdAt--; },
    (_, e) => { e.proposal.id = "other"; },
    (_, e) => { e.proposal.nonce = "other"; },
    (_, e) => { e.proposal.simulation!.status = "failed"; },
    (_, e) => { e.decision.decision = "BLOCKED"; },
    (_, e) => { e.txDigest = digest(2); },
    (_, e, r) => { r.txDigest = e.txDigest = "invalid"; },
    (_, e, r) => { e.decision.fingerprint = r.fingerprint = "wrong"; },
    (_, e, r) => {
      // Same total and a consistent fingerprint, different leg amounts.
      const legs = e.proposal.intent.commands.filter(c => c.kind === "transfer");
      legs[0]!.amount = "10000000";
      legs[1]!.amount = "30000000";
      e.decision.fingerprint = r.fingerprint = intentFingerprint(e.proposal);
    },
    (_, __, r) => { r.txDigest = undefined; },
    (_, __, r) => { r.fingerprint = "other"; },
    (_, __, r) => { r.at--; },
  ];
  for (const change of changes) {
    const ledger = structuredClone(original);
    change(ledger, ledger.evidence[0]!, ledger.replayLog[0]!);
    const result = active(createActivityReader(ledger));
    assert.equal(result.groups[0]!.evidenceId, undefined, String(change));
    assert.equal(result.total, 40_000_000n);
  }
});

test("legacy replay time never moves the expiry of a later spend", () => {
  const ledger = recordSpend(empty(), execution(1, now - DAY));
  delete ledger.replayLog[0]!.txDigest;
  ledger.spendHistory[0]!.at++;
  const read = createActivityReader(ledger);
  assert.deepEqual(active(read).next, { at: now + 1, amount: 20_000_000n });
  assert.equal(active(read).groups[0]!.evidenceId, undefined);
  assert.equal(read(now + 1).status, "empty");
});

test("pagination covers the full ledger beyond Archive retention and clamps after expiry", () => {
  let state = empty();
  for (let n = 1; n <= 126; n++) state = recordSpend(state, execution(n, now - DAY + n));
  const read = createActivityReader(state);
  const { groups, total } = active(read);
  assert.equal(total, 126n * 20_000_000n);
  assert.equal(groups.length, 126);
  assert.equal(groups[5]?.evidenceId, undefined);
  assert.equal(groups[6]?.evidenceId, "ev7");
  const first = activityPage(groups, 0);
  assert.equal(first.page, 1);
  assert.equal(first.pages, 26);
  assert.equal(first.rows.length, 5);
  assert.deepEqual(Array.from({ length: first.pages }, (_, i) => activityPage(groups, i + 1).rows).flat(), groups);
  const last = activityPage(active(read, now + 1).groups, 26);
  assert.equal(last.page, 25);
  assert.equal(last.rows.at(-1)?.evidenceId, "ev126");
});
