import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { toBase58 } from "@mysten/sui/utils";
import {
  ATTACK_SCENARIOS, DAY, MAX_U64, createSuiProposal, evaluatePolicy, parseInstruction, scenarioContext,
  type Proposal,
} from "../../../packages/policy/src/index.ts";
import {
  LEDGER_KEY, evidenceProposal, ledgerSnapshot, readLedger, recordSpend,
  type AttackResult, type EvidenceRecord, type Ledger,
} from "../src/lib/ledger.ts";

const now = 1_800_000_000_000;
const { safeRecipient, safePackage } = scenarioContext();
const tx = (n: number) => toBase58(new Uint8Array(32).fill(n));
const encode = (state: unknown) => JSON.stringify({ state, version: 0 });
function empty(): Ledger {
  return {
    vaultId: "0x" + "f1".repeat(32), policy: scenarioContext().policy,
    spendHistory: [], replayLog: [], evidence: [], attackResults: [],
  };
}

function execution(i = 1, createdAt = now): EvidenceRecord {
  const policy = empty().policy;
  const proposal = createSuiProposal({ agent: "GLACIER", amount: "0.02", recipient: safeRecipient }, {
    vaultId: policy.vaultId, id: "prop-" + i, nonce: "nonce-" + i, createdAt,
  });
  proposal.simulation = { status: "success", messages: ["Dry run succeeded."] };
  return {
    id: "ev-" + i, kind: "execution", title: "Wallet transfer", summary: "Confirmed", createdAt, txDigest: tx(i),
    proposal, decision: evaluatePolicy({ policy, proposal, now: createdAt, replayLog: [], spendHistory: [] }),
  };
}

const attack: AttackResult = {
  scenarioId: "replay", name: "Replay", detected: true, failedRuleIds: ["REPLAY_PROTECTION"], decision: "BLOCKED", at: now,
};

// Original Zustand v0 data, including fields no longer emitted by the store.
function legacy() {
  const state = empty();
  const entry = execution();
  const proposal = entry.proposal;
  Object.assign(entry, {
    onChainVault: state.vaultId, explorerUrl: "https://example.invalid/tx/" + entry.txDigest,
    walrusBlobId: "a".repeat(43), walrusUrl: "https://example.invalid/v1/blobs/" + "a".repeat(43),
  });
  Object.assign(proposal.simulation!, {
    gasUsed: "-10", gasSummary: { computation: "3", storage: "5", rebate: "18" },
    balanceChanges: [{ coinType: "0x2::sui::SUI", amount: "-19999990", owner: "0x777" }],
  });
  // The original engine marked even allowed transfers as requiring approval.
  entry.decision.requiresHumanApproval = true;
  state.evidence.push(entry);
  state.attackResults.push({ ...attack });
  state.spendHistory.push({ asset: "SUI", amount: "20000000", proposalId: proposal.id, at: now + 1 });
  state.replayLog.push({ nonce: proposal.nonce, fingerprint: entry.decision.fingerprint, proposalId: proposal.id, at: now });
  return { ...state, lastTxDigest: entry.txDigest, lastExplorerUrl: entry.explorerUrl };
}

test("v0 storage retains historical evidence and optional permissions without restoring active controls", () => {
  const initial = empty();
  assert.equal(readLedger(null, initial), initial);
  assert.equal(LEDGER_KEY, "lofi-citadel-v1");
  const saved = legacy();
  Object.assign(saved.policy.agents[0]!, {
    allowedRecipients: ["0xabc"], allowedAssets: ["SUI"], maxPerTx: { SUI: "5000" }, expiresAt: now + DAY,
  });
  const raw = encode({ ...saved, setWallet: "stale", walletAddress: "0xabc", review: { proposal: {} }, walletPending: true });
  const actual = readLedger(raw, initial);
  assert.deepEqual(actual, ledgerSnapshot(saved));
  assert.deepEqual(readLedger(encode(actual), initial), actual);
  assert.equal(recordSpend(actual, execution()), actual);
  assert.equal(initial.evidence.length, 0);
});

test("incomplete instructions and illustrative scenarios remain readable as evidence", () => {
  const state = empty();
  function add(proposal: Proposal, kind: EvidenceRecord["kind"]) {
    const decision = evaluatePolicy({ ...state, proposal, now });
    state.evidence.push({ id: "entry-" + state.evidence.length, title: "Review", summary: "", kind, createdAt: now, proposal, decision });
  }
  for (const request of ["", "Send 0.5 SUI", "Swap up to 1 SUI", "Swap 0.25 SUI for USDC"]) {
    add(parseInstruction(request, { safeRecipient, safePackage, now, vaultId: state.policy.vaultId }).proposal, "tribunal");
  }
  for (const scenario of ATTACK_SCENARIOS) add(scenario.build(scenarioContext()).proposal, "attack");
  const restored = readLedger(encode(state), empty());
  assert.equal(restored.evidence[0]!.proposal.intent.commands.length, 0);
  assert.equal(restored.evidence[0]!.decision.decision, "INSUFFICIENT_INFORMATION");
  assert.equal(restored.evidence.length, ATTACK_SCENARIOS.length + 4);
  assert.equal(encode(restored), encode(state));
});

test("attack references can outlive archive retention but must be nonempty strings", () => {
  for (const value of ["ev-removed", undefined, "", "  ", false, null, 3]) {
    const state = { ...empty(), attackResults: [{ ...attack, evidenceId: value }] };
    const read = () => readLedger(encode(state), empty());
    if (value === "ev-removed" || value === undefined) assert.equal(read().attackResults[0]!.evidenceId, value);
    else assert.throws(read, /unreadable/);
  }
});

test("malformed envelopes, invalid permissions and unrenderable archive values fail without an empty fallback", () => {
  for (const raw of ["", "null", "[]", "{", JSON.stringify(empty()), JSON.stringify({ state: empty(), version: 1 })]) {
    assert.throws(() => readLedger(raw, empty()));
  }
  const saved = legacy();
  const entry = saved.evidence[0]!;
  const proposal = entry.proposal, decision = entry.decision;
  const changes: [object, string, unknown][] = [
    [saved, "vaultId", "broken"], [saved, "policy", null], [saved.policy, "agents", [saved.policy.agents[0], saved.policy.agents[0]]],
    [saved.policy.maxPerTx, "SUI", String(MAX_U64 + 1n)], [saved.policy.agents[0]!, "allowedAssets", [3]],
    [saved.policy.agents[0]!, "allowedRecipients", ["bad"]], [saved.policy.agents[0]!, "maxPerTx", { SUI: -1 }],
    [saved.spendHistory[0]!, "amount", "-1"], [saved.replayLog[0]!, "txDigest", "broken"],
    [entry, "kind", ["attack"]], [entry, "onChainVault", {}], [entry, "explorerUrl", null], [entry, "walrusUrl", 123],
    [entry, "id", ""], [proposal, "vaultId", undefined], [proposal, "advisoryClaims", [null]],
    [proposal.intent, "action", "other"], [proposal.intent, "summary", {}], [proposal.intent, "commands", [{ kind: "transfer" }]],
    [proposal.simulation!, "messages", {}], [proposal.simulation!, "status", "other"], [proposal.simulation!, "gasUsed", "NaN"],
    [proposal.simulation!, "balanceChanges", [{}]], [proposal.simulation!, "gasSummary", null],
    [decision, "riskScore", 101], [decision, "requiresHumanApproval", 1], [decision, "ignoredClaims", {}],
    [decision.ruleResults[0]!, "severity", null], [decision.ruleResults[0]!, "status", "unknown"],
    [decision.ruleResults[0]!, "onFail", undefined], [decision, "failures", [{}]],
  ];
  for (const [target, field, value] of changes) {
    const original = Object.getOwnPropertyDescriptor(target, field);
    Object.assign(target, { [field]: value });
    assert.throws(() => readLedger(encode(saved), empty()), /unreadable/, field);
    if (original) Object.defineProperty(target, field, original);
    else Reflect.deleteProperty(target, field);
  }
});

test("date bounds cover every persisted event, decision, proposal and optional grant expiry", () => {
  for (const date of [0, 8.64e15, -1, 0.1, 8.64e15 + 1, Number.NaN, Infinity]) {
    const state = legacy();
    const entry = state.evidence[0]!;
    for (const [obj, key] of [
      [state.policy, "updatedAt"], [state.policy.agents[0]!, "expiresAt"], [state.spendHistory[0]!, "at"],
      [state.replayLog[0]!, "at"], [entry, "createdAt"], [entry.proposal, "createdAt"],
      [entry.decision, "evaluatedAt"], [state.attackResults[0]!, "at"],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(obj, key);
      Object.assign(obj, { [key]: date });
      const read = () => readLedger(encode(state), empty());
      if (date === 0 || date === 8.64e15) assert.doesNotThrow(read);
      else assert.throws(read, /unreadable/, key);
      if (original) Object.defineProperty(obj, key, original);
      else Reflect.deleteProperty(obj, key);
    }
  }
});

test("new evidence omits transient account, bytes, gas breakdown and private deltas", () => {
  const entry = execution();
  const simulation = {
    status: "success" as const, messages: ["Checked"], raw: Uint8Array.of(1), gasUsed: "-4",
    gasSummary: { computation: "3", storage: "3", rebate: "10" },
    balanceChanges: [{ coinType: "SUI", amount: "-4", owner: "0xabc" }],
  };
  const proposal = { ...entry.proposal, sender: "0xabc", transaction: Uint8Array.of(3), simulation, advisoryClaims: ["Ignored"] };
  const result = evidenceProposal(proposal);
  assert.deepEqual(result.simulation, { status: "success", messages: ["Checked"], gasUsed: "-4" });
  assert.deepEqual(result.advisoryClaims, ["Ignored"]);
  assert(!("sender" in result) && !("transaction" in result));
  assert(!("sender" in evidenceProposal({ ...proposal, simulation: undefined })));
  assert.deepEqual(recordSpend(empty(), { ...entry, proposal }).evidence[0]?.proposal, result);
  simulation.messages.push("Changed");
  proposal.intent.commands.length = 0;
  proposal.declared.recipient = "0xabc";
  assert.deepEqual(result.simulation.messages, ["Checked"]);
  assert.equal(result.intent.commands.length, 1);
  assert.equal(result.declared.recipient, safeRecipient);
});

test("a digest counts once and distinct confirmed spends count even if the proposal is reused", () => {
  const prior = empty();
  const entry = execution();
  const first = recordSpend(prior, entry);
  assert.equal(prior.spendHistory.length, 0);
  assert.equal(recordSpend(first, { ...execution(2), txDigest: entry.txDigest }), first);
  const second = recordSpend(first, { ...entry, id: "another", txDigest: tx(2) });
  assert.equal(second.spendHistory.length, 2);
  assert.deepEqual(second.replayLog.map(r => r.txDigest), [tx(1), tx(2)]);
  const later = recordSpend(first, { ...entry, createdAt: now + DAY, id: "later", txDigest: tx(3) });
  assert.deepEqual(later.spendHistory.map(s => s.at), [now + DAY]);
  assert.equal(later.replayLog[0]?.txDigest, tx(3));
  const old = readLedger(encode(legacy()), empty());
  assert.equal(recordSpend(old, { ...entry, id: "new", txDigest: tx(4) }).spendHistory.length, 2);
});

test("ledger keeps all recent spend and replay entries independently of the 120-item archive", () => {
  let state = empty();
  for (let i = 1; i <= 225; i++) state = recordSpend(state, execution(i, now + i));
  assert.equal(state.evidence.length, 120);
  assert.equal(state.evidence[0]?.id, "ev-225");
  assert.equal(state.spendHistory.length, 225);
  assert.equal(state.replayLog.length, 225);
  const restored = readLedger(encode(state), empty());
  assert.equal(recordSpend(restored, execution()), restored);
  const next = recordSpend(restored, execution(226, now + DAY + 1));
  assert.equal(next.spendHistory.length, 225);
  assert.equal(next.spendHistory[0]?.proposalId, "prop-2");
  assert.equal(next.replayLog[0]?.proposalId, "prop-2");
  const backwards = recordSpend(next, execution(227, now));
  assert.equal(backwards.spendHistory.length, 226);
  assert.equal(backwards.replayLog.length, 226);
});

test("recordSpend counts transfer legs individually and never persists invalid new execution data", () => {
  const entry = execution();
  entry.proposal.intent.commands.push(
    { kind: "moveCall", packageId: "0xabc", module: "example", function: "demo" },
    { kind: "transfer", to: safeRecipient, asset: "USDC", amount: "42" },
  );
  const state = recordSpend(empty(), entry);
  assert.deepEqual(state.spendHistory.map(s => [s.asset, s.amount]), [["SUI", "20000000"], ["USDC", "42"]]);
  for (const txDigest of [undefined, "", "not-a-digest", "1".repeat(31), "1".repeat(45)]) {
    assert.throws(() => recordSpend(empty(), { ...entry, txDigest }), /digest/);
  }
  assert.throws(() => recordSpend(empty(), { ...entry, kind: "proposal" }), /digest/);
  assert.throws(() => recordSpend(empty(), { ...entry, createdAt: Infinity }), /Invalid execution/);
  entry.proposal.intent.commands = [{ kind: "transfer", asset: "SUI", amount: "-1", to: safeRecipient }];
  assert.throws(() => recordSpend(empty(), entry), /Invalid execution/);
});

type Store = typeof import("../src/lib/store.ts");
type Memory = { raw: string | null; writes: number; blocked?: "read" | "write"; notify: (key?: string | null) => void };
let tab = 0;

// Exercise the same Zustand subscriptions used by the app. Isolate each load
// with its own module URL, a synthetic storage area and a stub vault constant.
async function withStore(raw: string | null, check: (store: Store, memory: Memory) => void, blocked?: "read" | "write") {
  const url = new URL("../src/lib/store.ts?tab=" + ++tab, import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === url) {
        if (specifier === "./sui") return { shortCircuit: true, url: "data:text/javascript,export const DEFAULT_VAULT_ID='0xf1';export const CITADEL_PACKAGE_ID='0xf2'" };
      }
      return next(specifier, context);
    },
  });
  let storageListener: (event: { key: string | null }) => void;
  const memory: Memory = { raw, writes: 0, blocked, notify: (key = LEDGER_KEY) => storageListener({ key }) };
  const mocks = {
    window: {
      location: { hash: "" },
      addEventListener(name: string, listener: typeof storageListener) {
        if (name === "storage") storageListener = listener;
      },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: {
      getItem(key: string) {
        assert.equal(key, LEDGER_KEY);
        if (memory.blocked === "read") throw new Error("Storage disabled");
        return memory.raw;
      },
      setItem(key: string, value: string) {
        assert.equal(key, LEDGER_KEY);
        if (memory.blocked === "write") throw new Error("Storage full");
        memory.raw = value;
        memory.writes++;
      },
    },
  };
  const originals = new Map(Object.keys(mocks).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    for (const [key, value] of Object.entries(mocks)) Object.defineProperty(globalThis, key, { configurable: true, value });
    check(await import(url), memory);
  } finally {
    hooks.deregister();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("the browser store reads v0 without writing and saves only ledger fields on subsequent changes", async t => {
  t.mock.method(Date, "now", () => now + 5_000);
  const raw = encode(legacy());
  let saved: string | null = null;
  await withStore(raw, ({ useCitadel, ledgerCurrent, activeSpend }, memory) => {
    const get = useCitadel.getState;
    assert(ledgerCurrent());
    assert.deepEqual(ledgerSnapshot(get()), ledgerSnapshot(legacy()));
    get().setWallet("0x777");
    get().setGuardian("SENTINEL");
    get().setMotion(true);
    get().selectEvidence("ev-1");
    assert.equal(memory.writes, 0);
    assert.equal(memory.raw, raw);
    const next = execution(2);
    get().inspect(next.proposal, ["In this tab only"], "instruction");
    get().recordExamples([{result: attack, proposal: next.proposal, decision: next.decision}]);
    assert.equal(get().attackResults[0]?.evidenceId, get().evidence[0]?.id);
    get().recordExecution(next.proposal, next.decision, next.txDigest!);
    assert.equal(memory.writes, 3);
    get().recordExecution(next.proposal, next.decision, next.txDigest!);
    assert.equal(memory.writes, 3);
    saved = memory.raw;
    assert.equal(saved, encode(ledgerSnapshot(get())));
    assert(!saved!.includes("In this tab only"));
    const history = [
      { at: now - DAY, amount: "4" }, { at: now - DAY + 1, amount: "9007199254740993" },
      { at: now, amount: "9" }, { at: now + 1, amount: "5" }, { at: now, amount: "8", asset: "USDC" },
    ].map(s => ({ asset: "SUI", proposalId: "p", ...s }));
    assert.equal(activeSpend(history, now), 9_007_199_254_741_002n);
  });
  await withStore(saved, ({ useCitadel }, memory) => {
    const state = useCitadel.getState();
    assert.equal(state.storageError, null);
    assert.equal(state.walletAddress, null);
    assert.equal(state.review, null);
    assert.equal(state.guardian, null);
    assert.equal(state.selectedEvidence, null);
    assert.equal(state.evidence.length, 4);
    assert.equal(state.attackResults[0]?.evidenceId, state.evidence[1]?.id);
    assert.equal(memory.writes, 0);
  });
});

test("a saved future payment suspends inspection until the clock catches up", async t => {
  let clock = now - 1;
  t.mock.method(Date, "now", () => clock);
  const stored = encode(legacy());
  await withStore(stored, ({ useCitadel }, memory) => {
    const get = useCitadel.getState;
    const p = execution(2).proposal;
    get().inspect(p, [], "instruction");
    assert.equal(get().review, null);
    assert.equal(memory.raw, stored);
    assert.equal(memory.writes, 0);
    clock = now + 1000;
    get().inspect(p, [], "instruction");
    assert(get().review);
    assert.equal(memory.writes, 1);
  });
});

test("cross-tab changes restore without echo writes and a missed event prevents clobbering newer data", async () => {
  await withStore(null, ({ useCitadel, ledgerCurrent }, memory) => {
    const get = useCitadel.getState;
    assert(ledgerCurrent());
    memory.raw = encode(legacy());
    memory.notify("another-key");
    assert.equal(get().evidence.length, 0);
    memory.notify();
    assert(ledgerCurrent());
    assert.equal(get().evidence.length, 1);
    assert.equal(memory.writes, 0);
    const different = encode(empty());
    memory.raw = different;
    get().togglePaused();
    assert(get().storageError);
    assert(!ledgerCurrent());
    assert.equal(memory.raw, different);
    assert.equal(memory.writes, 0);
  });
  await withStore(null, ({ useCitadel, ledgerCurrent }, memory) => {
    memory.raw = encode(legacy());
    assert(!ledgerCurrent());
    assert(useCitadel.getState().storageError);
    assert.equal(memory.writes, 0);
  });
});

test("invalid, cleared or inaccessible storage blocks saving and preserves the existing bytes", async () => {
  const good = encode(legacy());
  for (const [raw, blocked] of [["{", undefined], [good, "read"], [good, "write"]] as const) {
    await withStore(raw, ({ useCitadel, ledgerCurrent }, memory) => {
      const get = useCitadel.getState;
      get().togglePaused();
      assert(get().storageError);
      assert(!ledgerCurrent());
      memory.blocked = undefined;
      get().togglePaused();
      assert.equal(memory.raw, raw);
      assert.equal(memory.writes, 0);
    }, blocked);
  }
  for (const raw of [null, "{"]) {
    await withStore(good, ({ useCitadel, ledgerCurrent }, memory) => {
      memory.raw = raw;
      memory.notify(raw === null ? null : LEDGER_KEY);
      assert(!ledgerCurrent());
      assert.equal(useCitadel.getState().evidence.length, 1);
      assert.equal(memory.writes, 0);
      assert.equal(memory.raw, raw);
    });
  }
});

test("temporary reviews cannot enter the Archive during recovery or carry over into wallet review", async t => {
  t.mock.method(Date, "now", () => now + 5_000);
  const prior = encode(legacy());
  await withStore("{", ({ useCitadel, evidenceSaved, recoveryCopy, retryRecovery }, memory) => {
    const get = useCitadel.getState;
    const issue = get().recovery!;
    assert.equal(issue.reason, "unreadable");
    assert.equal(recoveryCopy(issue, "browser"), "{");
    get().inspect(execution(2).proposal, ["Temporary instruction"], "instruction");
    assert(get().review);
    assert(!evidenceSaved(get(), get().review!.evidenceId));
    assert.equal(get().evidence.length, 0);
    assert.equal(recoveryCopy(issue, "tab"), undefined);
    get().togglePaused();
    get().setVaultId("0xcafe");
    assert.equal(memory.raw, "{");
    get().setWallet("0x123");
    get().setMotion(true);
    get().showEvents(true);
    get().selectExample("example");
    memory.raw = prior;
    memory.notify();
    assert.equal(get().recovery, issue, "A storage event must not approve recovery");
    assert(retryRecovery(issue, "read"));
    assert.equal(get().review, null);
    assert.equal(get().walletAddress, "0x123");
    assert.equal(get().selectedExample, "example");
    assert.equal(get().motion, true);
    assert.equal(get().archiveEvents, true);
    assert(evidenceSaved(get(), "ev-1"));
    assert.equal(get().storageError, null);
    assert.equal(get().recovery, null);
    assert.equal(memory.writes, 0);
    assert.equal(memory.raw, prior);
  });
});

test("a transfer confirmation during an outage updates the tab backup without writing or losing a repeated leg", async t => {
  t.mock.method(Date, "now", () => now + 5_000);
  const raw = encode(legacy());
  await withStore(raw, ({ useCitadel, evidenceSaved, recoveryCopy, retryRecovery }, memory) => {
    const get = useCitadel.getState;
    useCitadel.setState({ walletPending: true });
    memory.blocked = "read";
    memory.notify();
    const failed = get().recovery!;
    assert.equal(failed.reason, "denied");
    assert.equal(recoveryCopy(failed, "previous"), raw);
    assert(!evidenceSaved(get(), "ev-1"));
    const { proposal, decision, txDigest } = execution(2);
    proposal.intent.commands.push({ ...proposal.intent.commands[0]! });
    assert.equal(get().recordExecution(proposal, decision, txDigest!), false);
    const issue = get().recovery!;
    const pending = recoveryCopy(issue, "tab")!;
    assert.equal(recoveryCopy(failed, "tab"), undefined);
    assert.equal(readLedger(pending, empty()).spendHistory.length, 3);
    assert.equal(readLedger(pending, empty()).replayLog.length, 2);
    assert.equal(memory.writes, 0);
    memory.blocked = undefined;
    assert(!retryRecovery(issue, "read"));
    useCitadel.setState({ walletPending: false });
    assert(!retryRecovery(issue, "read"), "Reading the older version cannot discard pending spending");
    assert.equal(memory.raw, raw);
    const ready = get().recovery!;
    assert(ready.canRetrySave);
    assert(retryRecovery(ready, "save"));
    assert.equal(memory.raw, pending);
    assert.equal(memory.writes, 1);
    assert(evidenceSaved(get(), get().evidence[0]!.id));
    assert(get().recordExecution(proposal, decision, txDigest!));
    assert.equal(memory.writes, 1);
  });
});

test("an unsuccessful initial save keeps its validated edit isolated from subsequent temporary work", async t => {
  t.mock.method(Date, "now", () => now + 5_000);
  await withStore(null, ({ useCitadel, recoveryCopy, retryRecovery, evidenceSaved }, memory) => {
    const get = useCitadel.getState;
    get().inspect(execution(1).proposal, ["Local instruction"], "instruction");
    const issue = get().recovery!;
    const review = get().review!;
    assert(issue.canRetrySave);
    assert(!evidenceSaved(get(), review.evidenceId));
    assert.deepEqual(issue.copies, ["tab"]);
    const tab = recoveryCopy(issue, "tab")!;
    get().inspect(execution(2).proposal, ["Second temporary review"], "instruction");
    get().setVaultId("0x4321");
    get().togglePaused();
    assert.equal(get().review?.proposal.id, "prop-2");
    assert.equal(recoveryCopy(issue, "tab"), tab);
    assert(!tab.includes("Second temporary review"));
    assert.equal(memory.writes, 0);
    memory.blocked = undefined;
    assert(retryRecovery(issue, "save"));
    assert.equal(memory.raw, tab);
    assert.equal(memory.writes, 1);
    assert.equal(get().review, null);
    assert.equal(get().evidence.length, 1);
    assert.equal(get().evidence[0]!.proposal.id, "prop-1");
    assert(evidenceSaved(get(), review.evidenceId));
  }, "write");
});

test("invalid in-memory edits are rolled back before they can replace valid policy or spending", async () => {
  const prior = encode(legacy());
  await withStore(prior, ({ useCitadel, recoveryCopy, retryRecovery }, memory) => {
    const get = useCitadel.getState;
    const previous = get().policy;
    get().updatePolicy({ dailyMax: { SUI: "-1" } });
    const issue = get().recovery!;
    assert.equal(issue.reason, "invalid");
    assert.equal(recoveryCopy(issue, "tab"), undefined);
    assert.equal(get().policy, previous);
    assert.equal(memory.raw, prior);
    assert(retryRecovery(issue, "read"));
    assert.deepEqual(get().policy, previous);
    assert.equal(memory.writes, 0);
  });
});
