import assert from "node:assert/strict";
import { test } from "node:test";
import { createSuiProposal, evaluatePolicy, scenarioContext } from "../../../packages/policy/src/index.ts";
import { archiveCommand, ledgerPosition, searchRecords } from "../src/lib/archiveView.ts";
import type { EvidenceRecord } from "../src/lib/ledger.ts";

const { policy, safeRecipient } = scenarioContext();
function record(id: string, kind: EvidenceRecord["kind"] = "tribunal"): EvidenceRecord {
  const now = 1_800_000_000_000;
  const proposal = createSuiProposal({agent:"GLACIER",recipient:safeRecipient,amount:"0.25"}, {
    id: "p-" + id, nonce: "nonce-" + id, vaultId: policy.vaultId, createdAt: now,
  });
  const command = proposal.intent.commands[0]!;
  if (kind === "attack" && command.kind === "transfer") command.to = "0x" + "de".repeat(32);
  const decision = evaluatePolicy({
    policy: {...policy,requireSimulation:false}, proposal, spendHistory:[], replayLog:[], now,
  });
  return { id, kind, title: "Review " + id, summary: "An example", createdAt:now, proposal, decision };
}
const records = [record("a"),record("b","attack"),record("c")];

test("the first page previews the most recent record, and opening it selects the same record", () => {
  const first = ledgerPosition(records, null, false);
  assert.equal(first.record, records[0]);
  assert.equal(first.open, false);
  assert.deepEqual(archiveCommand(first,"open"), {kind:"record",id:"a"});
  assert.deepEqual(archiveCommand(first,"newer"), {kind:"none"});
  assert.deepEqual(archiveCommand(first,"older"), {kind:"record",id:"b"});
  assert.deepEqual(archiveCommand(ledgerPosition([],null,false),"open"), {kind:"review"});
});

test("page navigation follows the selected ID across a new entry, never a stale array index", () => {
  const middle = ledgerPosition(records,"b",false);
  assert(middle.open);
  assert.equal(middle.index,1);
  assert.equal(middle.count,3);
  assert.equal(middle.newer,records[0]);
  assert.equal(middle.older,records[2]);
  assert.deepEqual(archiveCommand(middle,"open"), {kind:"record",id:"b"});
  assert.deepEqual(archiveCommand(ledgerPosition(records,"c",false),"older"), {kind:"none"});
  const after = ledgerPosition([record("new"),...records],"b",false);
  assert.equal(after.index,2);
  assert.equal(after.record,middle.record);
  assert.equal(after.newer,middle.newer);
});

test("a missing record and public events have no neighboring local pages or implicit review", () => {
  for (const pos of [ledgerPosition(records,"lost",false),ledgerPosition(records,"b",true)]) {
    assert(!pos.open && !pos.newer && !pos.older && !pos.record);
    for (const turn of ["newer","older","open"] as const) assert.deepEqual(archiveCommand(pos,turn),{kind:"list"});
  }
});

test("no matching records and unavailable storage cannot suggest there is no history", () => {
  assert.deepEqual(archiveCommand(ledgerPosition([],null,false,true),"open"),{kind:"clear"});
  assert.deepEqual(archiveCommand(ledgerPosition([],null,false,false,true),"open"),{kind:"recovery"});
  assert.deepEqual(archiveCommand(ledgerPosition([],null,true,false,true),"open"),{kind:"list"});
  assert.equal(searchRecords(records,"all","  "),records);
});

test("Archive search covers both recipients, rule IDs and fingerprints, respecting the selected filter", () => {
  const example = records[1]!;
  assert.equal(example.decision.decision,"BLOCKED");
  assert.deepEqual(searchRecords(records,"all","  POLICY EXAMPLE "),[example]);
  assert.deepEqual(searchRecords(records,"blocked",""),[example]);
  assert.deepEqual(searchRecords(records,"tribunal","0x"+"de".repeat(32)),[]);
  assert.deepEqual(searchRecords(records,"all","0x"+"de".repeat(32)),[example]);
  assert.deepEqual(searchRecords(records,"attack",example.decision.fingerprint),[example]);
  assert.deepEqual(searchRecords(records,"all",safeRecipient),records);
  assert.deepEqual(searchRecords(records,"attack",example.decision.failedRuleIds[0]!),[example]);
  assert.deepEqual(searchRecords(records,"all","no such match"),[]);
});
