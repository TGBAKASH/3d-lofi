import assert from "node:assert/strict";
import { test } from "node:test";
import { createSuiProposal, DAY, evaluatePolicy, normalizeSuiAddress, scenarioContext } from "../../../packages/policy/src/index.ts";
import { createActivityReader } from "../src/lib/activity.ts";
import { searchRecords } from "../src/lib/archiveView.ts";
import { readLedger, retainEvidence, type EvidenceRecord, type Ledger } from "../src/lib/ledger.ts";
import { createLedgerStorage } from "../src/lib/ledgerRecovery.ts";
import { applyWalletReport, receiptTarget, reconcileReceipt, reconciliationIssue } from "../src/lib/receiptHistory.ts";
import { checkTestnetReceipt, observedHere } from "../src/lib/transferReceipt.ts";
import { syncEvidenceToApi, uploadEvidenceToWalrus, SharingStopped } from "../src/lib/api.ts";
import { transferFixture } from "./transferFixture.ts";

const sender = normalizeSuiAddress("0x12345"), recipient = normalizeSuiAddress("0x492");
const time = 1_798_000_000_123, now = time + 70_000;
const checkpoint = "9876543210987654";

function sample(when = time) {
  const { policy } = scenarioContext();
  policy.allowedRecipients = [recipient];
  const proposal = createSuiProposal({ agent: "GLACIER", amount: "0.25", recipient }, {
    vaultId: policy.vaultId, id: "p-frozen", nonce: "draft-133", createdAt: when - 5000,
  });
  const { response } = transferFixture({ sender, recipient, amount: "250000000" });
  proposal.simulation = { status: "success", messages: ["Unsigned fixture"], gasUsed: "990000" };
  const decision = evaluatePolicy({ policy, proposal, now: when - 3000, spendHistory: [], replayLog: [] });
  assert.equal(decision.decision, "ALLOWED");
  const digest = response.Transaction.digest;
  const entry: EvidenceRecord = {
    id: "receipt-1", kind: "handoff", title: "Request", summary: "Check", proposal,
    expectedDigest: digest, createdAt: when - 500, decision,
  };
  const ledger: Ledger = { policy, vaultId: sender, evidence: [entry], attackResults: [], spendHistory: [], replayLog: [] };
  const row = { ...response.Transaction, checkpoint, timestampMs: when };
  const target = receiptTarget(entry)!;
  const result = checkTestnetReceipt(target, { $kind:"Transaction", Transaction:row });
  assert.equal(result.status, "success");
  return { ledger, row, entry, digest, result, target };
}
const reload = (ledger: Ledger) => readLedger(JSON.stringify({ state: ledger, version: 0 }), ledger);

test("rotating 150 local reviews keeps an unresolved wallet request until a verified outcome replaces it", () => {
  const { entry, ledger, result, digest } = sample();
  const reviews = Array.from({ length: 150 }, (_, i): EvidenceRecord => ({
    ...entry, kind:"tribunal", expectedDigest:undefined, id:"review-" + i,
  }));
  const evidence = retainEvidence([...reviews,entry]);
  assert.equal(evidence.length,121);
  assert.equal(evidence.at(-1),entry);
  const old = { ...ledger, evidence };
  const paid = reconcileReceipt(old, entry, result, now);
  const failed = applyWalletReport(old, entry, {status:"failed",sender,digest}, now);
  for (const updated of [paid,failed]) {
    assert.equal(updated.evidence.length,120);
    assert.equal(updated.evidence[0]?.id,entry.id);
    assert.equal(reload(updated).evidence.filter(e=>e.id===entry.id).length,1);
  }
  assert.equal(paid.spendHistory.length,1);
  assert.equal(failed.spendHistory.length,0);
  assert.equal(retainEvidence([...reviews,failed.evidence[0]!]).length,120);
});

test("an older tab cannot silently rotate away an unresolved digest or attach a different record", () => {
  const { entry,ledger,result } = sample();
  const regular = Array.from({ length:120 }, (_,i): EvidenceRecord => ({
    ...entry, kind:"tribunal", expectedDigest:undefined, id:"review-" + i,
  }));
  const old = { ...ledger, evidence:[...regular, entry] };
  const encode = (state:Ledger) => JSON.stringify({ version:0,state });
  for (const evidence of [regular,[...regular,{ ...regular[0]!,id:entry.id }]]) {
    let text = encode(old);
    const local = createLedgerStorage(ledger, () => ({getItem:()=>text,setItem:()=>assert.fail()}));
    assert(local.load());
    text = encode({ ...old,evidence });
    assert.equal(local.load(),null);
    assert.equal(local.status?.reason,"lost");
    text = encode(reconcileReceipt(old,entry,result,now));
    assert.equal(local.load()?.evidence[0]?.txDigest,entry.expectedDigest);
  }
});

test("a fresh read matches the exact reviewed digest, commands, balances and actual fee", () => {
  const { result, row, target } = sample();
  assert.deepEqual(result, { status: "success", checkpoint, timestampMs: time, digest: row.digest, sender,
    recipient, amount: "250000000", fee: "2000000", senderChange: "-252000000" });
  assert(Object.isFrozen(result));
  assert(observedHere(result));
  assert(!observedHere({ ...result }));
  for (const fee of [-50n, 0n, 3_000_000n]) {
    row.effects.gasUsed.storageCost = "2000000";
    row.effects.gasUsed.storageRebate = String(3_000_000n - fee);
    row.balanceChanges[0]!.amount = String(-250_000_000n - fee);
    assert.deepEqual(checkTestnetReceipt(target, { $kind:"Transaction", Transaction:row }),
      { ...result, fee: String(fee), senderChange: row.balanceChanges[0]!.amount });
  }
});

test("missing or mixed identity, command, checkpoint, gas and amount evidence stays unknown", () => {
  const { target, row } = sample();
  const changed = transferFixture({sender,recipient,amount:"250000000"}, tx => tx.setGasBudget(4_000_000n));
  for (const edit of [
    { digest: changed.response.Transaction.digest }, { bcs: changed.bytes }, { sender: recipient },
    { effects: undefined }, { effects: null }, { effects: { ...row.effects, transactionDigest: "" } },
    { effects: { ...row.effects, status: { success: false } } }, { status: { success: false } },
    { effects: { ...row.effects, gasUsed: { ...row.effects.gasUsed, computationCost: undefined } } },
    { timestampMs: null }, { timestampMs: 0 }, { timestampMs: NaN }, { timestampMs: 9e15 }, { checkpoint: null },
    { checkpoint: "0" }, { checkpoint: "18446744073709551616" }, { checkpoint: "200.5" }, { checkpoint: "1e3" },
    { balanceChanges: [] }, { balanceChanges: [row.balanceChanges[0]] },
    { balanceChanges: [...row.balanceChanges, { address:"0xfa", amount:"0", coinType:"0x2::sui::SUI" }] },
    { balanceChanges: row.balanceChanges.map(b => ({...b, amount: undefined})) },
    { balanceChanges: row.balanceChanges.map(b => ({...b, coinType:"0x32::sui::SUI"})) },
  ]) {
    assert.equal(checkTestnetReceipt(target, { $kind:"Transaction", Transaction:{...row,...edit} as typeof row }).status, "unknown");
  }
  for (const edit of [{ amount:"249999999" }, { recipient: sender }, { digest: changed.response.Transaction.digest }]) {
    assert.equal(checkTestnetReceipt({ ...target,...edit }, { $kind:"Transaction", Transaction:row }).status, "unknown");
  }
});

test("a failed result needs matching failed effects and only the sender’s gas delta", () => {
  const { row, target, entry, ledger } = sample();
  const failed = { ...row, status:{success:false}, effects:{ ...row.effects, status:{success:false} } };
  for (const balanceChanges of [[], row.balanceChanges, [{ ...row.balanceChanges[0]!, amount:"-1" }]]) {
    assert.equal(checkTestnetReceipt(target, { $kind:"FailedTransaction", FailedTransaction:{...failed,balanceChanges} }).status, "unknown");
  }
  const result = checkTestnetReceipt(target, { $kind:"FailedTransaction", FailedTransaction:{
    ...failed, balanceChanges:[{...row.balanceChanges[0]!,amount:"-2000000"}],
  } });
  assert.equal(result.status,"failed");
  const after = reconcileReceipt(ledger, entry, result, now);
  assert.equal(after.evidence.length,1);
  assert.equal(after.spendHistory.length,0);
  assert.equal(after.replayLog.length,0);
  assert.equal(after.evidence[0]?.nodeRead?.fee,"2000000");
  assert.equal(after.evidence[0]?.txDigest,undefined);
  assert.deepEqual(reload(after), JSON.parse(JSON.stringify(after)));
});

test("recovery keeps one id, uses checkpoint time, excludes gas and cannot charge twice", () => {
  const { ledger, entry, result, digest } = sample();
  assert.equal(searchRecords(ledger.evidence,"handoff",digest).length,1);
  const next = reconcileReceipt(ledger,entry,result,now);
  assert.equal(next.evidence.length,1);
  assert.equal(next.evidence[0]?.id,entry.id);
  assert.equal(next.evidence[0]?.expectedDigest,undefined);
  assert.equal(next.evidence[0]?.txDigest,digest);
  assert.equal(next.evidence[0]?.nodeRead?.checkedAt,now);
  assert(!JSON.stringify(next.evidence).includes(sender));
  assert.deepEqual(next.spendHistory,[{ asset:"SUI", amount:"250000000", at:time, proposalId:entry.proposal.id }]);
  assert.equal(next.replayLog[0]?.at,time);
  assert.equal(next.replayLog[0]?.txDigest,digest);
  const read = createActivityReader(reload(next));
  const active = read(time + DAY - 1);
  assert.equal(active.status,"active");
  assert.equal(active.groups[0]?.evidenceId,entry.id);
  assert.equal(read(time + DAY).status,"empty");
  assert.equal(searchRecords(next.evidence,"execution",checkpoint).length,1);
  assert.equal(reconcileReceipt(next,entry,result,now),next);
  assert.equal(applyWalletReport(next,entry,{status:"success",sender,digest},now),next);
  const old = reconcileReceipt(ledger,entry,result,now+DAY);
  assert.equal(createActivityReader(old)(now+DAY).status,"empty");
});

test("reconciliation refuses copied reads, replaced or ambiguous requests and conflicting clocks", () => {
  const { ledger, entry, result, digest } = sample();
  assert.equal(reconcileReceipt(ledger,entry,{...result},now),ledger);
  assert.equal(reconcileReceipt(ledger,{...entry},result,now),ledger);
  assert.equal(reconcileReceipt(ledger,entry,result,time-1),ledger);
  assert.equal(reconcileReceipt(ledger,entry,result,NaN),ledger);
  const twice = { ...ledger,evidence:[entry,{...entry}] };
  assert.equal(reconcileReceipt(twice,entry,result,now),twice);
  const prior = applyWalletReport(ledger,entry,{status:"failed",digest,sender},now);
  assert.match(reconciliationIssue(prior,prior.evidence[0]!,result,now)!,/disagree/);
  assert.equal(reconcileReceipt(prior,prior.evidence[0]!,result,now),prior);
  const success = applyWalletReport(ledger,entry,{status:"success",digest,sender},now);
  const rotated = { ...success, evidence:[entry] };
  assert.equal(reconcileReceipt(rotated,entry,result,now),rotated);
  entry.decision.fingerprint = "replaced";
  assert.equal(reconcileReceipt(ledger,entry,result,now),ledger);
});

test("unknown wallet reports survive reload separately from successfully recorded spending", () => {
  const { ledger, entry, digest } = sample();
  assert.equal(applyWalletReport(ledger, entry, {status:"unresolved",sender,expectedDigest:digest},now),ledger);
  const pending = reload(ledger);
  assert.equal(pending.spendHistory.length,0);
  assert.equal(pending.evidence[0]?.expectedDigest,digest);
  const done = applyWalletReport(pending, entry, { status:"success",sender,digest }, now);
  assert.equal(done.evidence.length,1);
  assert.equal(done.evidence[0]?.kind,"execution");
  assert.equal(done.spendHistory[0]?.at,now);
  assert.equal(done.evidence[0]?.id,entry.id);
  assert.equal(applyWalletReport(done,entry,{status:"success",sender,digest},now+1),done);
  assert.equal(reload(done).replayLog.length,1);
  const late = applyWalletReport({...pending,evidence:[]},entry,{status:"success",sender,digest},now);
  assert.equal(late.spendHistory.length,1);
});

test("receipt metadata cannot be restored under the wrong kind or a malformed digest", () => {
  const { ledger, entry, result } = sample();
  for (const edit of [{ expectedDigest:"bad" },{ kind:"tribunal" },{ txDigest:result.digest },{walletFailed:"true"}]) {
    assert.throws(() => reload({...ledger,evidence:[{...entry,...edit} as EvidenceRecord]}));
  }
  const recovered = reconcileReceipt(ledger,entry,result,now);
  for (const edit of [{fee:"2.3"},{status:"failed"},{checkpoint:"-10"},{checkedAt:1},{timestampMs:0}]) {
    const malformed = structuredClone(recovered);
    Object.assign(malformed.evidence[0]!.nodeRead!,edit);
    assert.throws(() => reload(malformed));
  }
});

test("a handoff can never be archived with the API or sent to a publisher", async t => {
  const { entry } = sample();
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("No request expected"); });
  await assert.rejects(syncEvidenceToApi(entry,()=>true),SharingStopped);
  await assert.rejects(uploadEvidenceToWalrus(entry,{publisher:"",aggregator:""},()=>true),SharingStopped);
  assert.equal(fetch.mock.callCount(),0);
});
