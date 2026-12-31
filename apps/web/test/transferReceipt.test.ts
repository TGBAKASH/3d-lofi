import assert from "node:assert/strict";
import { test } from "node:test";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "../../../packages/policy/src/index.ts";
import { checkSimulation, checkWalletResult, matchesTransfer, reviewedBytes } from "../src/lib/transferReceipt.ts";
import { transferFixture } from "./transferFixture.ts";

const params = {
  sender: normalizeSuiAddress("0x123"), recipient: normalizeSuiAddress("0xabc"), amount: "750000000",
};
const other = normalizeSuiAddress("0xdef");
const fixture = () => transferFixture(params);

test("a missing outer digest is acceptable only on an otherwise matching simulation",()=>{
  const {bytes,response,report}=fixture();
  Reflect.deleteProperty(response.Transaction,"digest");
  const result=checkSimulation(params,bytes,response);
  assert.equal(result.transaction?.digest,report.transaction!.digest);
  assert.equal(checkWalletResult(result.transaction!,response).status,"unresolved");
  response.Transaction.effects.transactionDigest="different";
  assert.equal(checkSimulation(params,bytes,response).transaction,undefined);
});

test("the reviewed full transaction survives the wallet JSON round trip and remains private", async () => {
  const { bytes, response, report } = fixture();
  const tx = report.transaction!;
  assert.equal(report.detail.status, "success");
  assert.equal(tx.estimatedFee, "2000000");
  assert.equal(tx.budget, "3000000");
  assert.equal(tx.digest, TransactionDataBuilder.getDigestFromBytes(bytes));
  const copy = reviewedBytes(tx);
  const json = await Transaction.from(copy).toJSON();
  const restored = new TransactionDataBuilder(Transaction.from(json).getData()).build();
  assert.deepEqual(restored, bytes);
  copy.fill(0);
  bytes.fill(1);
  response.Transaction.bcs.fill(2);
  assert.deepEqual(reviewedBytes(tx), restored);
  assert.throws(() => reviewedBytes({...tx}));
  assert.equal(matchesTransfer(JSON.parse(JSON.stringify(tx)), params, tx.estimatedFee), false);
  assert.equal(matchesTransfer(tx, {...params, recipient: other}, tx.estimatedFee), false);
  assert.equal(matchesTransfer(tx, {...params, sender: other}, tx.estimatedFee), false);
});

test("only the two exact direct payment commands and their inputs qualify", () => {
  for (const changed of [{ amount:"1" },{ recipient: other },{ sender:other }]) {
    const { bytes, response } = transferFixture({ ...params, ...changed });
    assert.equal(checkSimulation(params, bytes, response).transaction, undefined);
  }
  for (const customize of [
    (tx: Transaction) => tx.setGasOwner(other),
    (tx: Transaction) => tx.setGasBudget(0),
    (tx: Transaction) => tx.transferObjects([tx.gas], other),
    (tx: Transaction) => tx.splitCoins(tx.gas, ["1"]),
  ]) {
    const { report } = transferFixture(params, customize);
    assert.equal(report.transaction, undefined);
    assert.equal(report.detail.status, "unsupported");
  }
  const { bytes, response } = fixture();
  for (const invalid of [new Uint8Array(), bytes.slice(0,-1), Uint8Array.of(...bytes, 1)]) {
    const edited = structuredClone(response);
    edited.Transaction.bcs = invalid;
    edited.Transaction.digest = edited.Transaction.effects.transactionDigest =
      TransactionDataBuilder.getDigestFromBytes(invalid);
    assert.equal(checkSimulation(params, invalid, edited).transaction, undefined);
  }
});

test("missing or mismatched identity cannot admit a dry run or settle a wallet response", () => {
  const otherTx = transferFixture({ ...params, amount: "1" }).response.Transaction;
  const { bytes, response, report } = fixture();
  const row = response.Transaction;
  for (const difference of [
    { digest: otherTx.digest }, { sender: other }, { bcs: otherTx.bcs }, { bcs: undefined },
    { status: { success: false } }, { effects: null },
    { effects: { ...row.effects, transactionDigest: otherTx.digest } },
    { effects: { ...row.effects, status: { success: false } } },
  ]) {
    const result = { ...response, Transaction: { ...row, ...difference } } as typeof response;
    const check = checkSimulation(params, bytes, result);
    assert.equal(check.detail.status, "unsupported");
    assert.equal(check.transaction, undefined);
    assert.deepEqual(checkWalletResult(report.transaction!, result),
      { status: "unresolved", sender: params.sender, expectedDigest: row.digest });
  }
  assert.equal(checkWalletResult(report.transaction!).status, "unresolved");
  assert.equal(checkWalletResult(report.transaction!, { $kind: "FailedTransaction", FailedTransaction: row }).status, "unresolved");
});

test("wallet-reported fee may differ from the estimate and failed execution can still cost gas", () => {
  const { response, report } = fixture();
  const row = response.Transaction;
  row.effects.gasUsed.computationCost = "1050000";
  const { sender, digest } = row;
  const tx = report.transaction!;
  assert.deepEqual(checkWalletResult(tx, response), { status: "success", sender, digest, fee: "2050000" });
  assert.equal(tx.estimatedFee, "2000000");
  row.status.success = row.effects.status.success = false;
  const failed = { $kind: "FailedTransaction" as const, FailedTransaction: row };
  assert.deepEqual(checkWalletResult(tx, failed), { status: "failed", sender, digest, fee: "2050000" });
  row.effects.gasUsed.storageCost = "";
  assert.equal(checkWalletResult(tx, failed).fee, undefined);
});

test("a positive, zero or negative estimate reconciles every sender and recipient row exactly", () => {
  for (const fee of [2_000_000n, 0n, -10n]) {
    const { bytes, response } = fixture();
    const row = response.Transaction;
    row.effects.gasUsed.storageRebate = String(2_500_000n - fee);
    const [sender, recipient] = row.balanceChanges;
    row.balanceChanges = [
      { ...recipient!, amount: "700000000" },
      { ...sender!, amount: String(-750_000_000n - fee) },
      { ...recipient!, amount: "50000000", address: "0xAbc" },
    ];
    const result = checkSimulation(params, bytes, response);
    assert.equal(result.transaction?.estimatedFee, String(fee));
    assert.deepEqual(result.detail.balanceChanges?.map(b => [b.owner, b.amount]),
      [[params.sender, String(-750_000_000n - fee)], [params.recipient, params.amount]]);
  }
});

test("missing gas, excessive cost, substitute gas and incomplete or unrelated balances cannot enable review", () => {
  type Row = ReturnType<typeof fixture>["response"]["Transaction"];
  const alter: ((row: Row) => void)[] = [
    r => { r.effects.gasUsed.storageRebate = "-1"; },
    r => { r.effects.gasUsed.computationCost = "18446744073709551616"; },
    r => { r.effects.gasUsed.storageRebate = ""; },
    r => { r.effects.gasUsed.storageCost = "3000000"; r.balanceChanges[0]!.amount = "-753500000"; },
    r => { r.effects.gasUsed.computationCost = "3200000"; r.effects.gasUsed.storageRebate = "2700000"; },
    r => { r.balanceChanges[0]!.amount = "-750000000"; },
    r => { r.balanceChanges[0]!.coinType = "0x42::sui::SUI"; },
    r => { r.balanceChanges[1]!.amount = "750000001"; },
    r => { r.balanceChanges = r.balanceChanges.slice(0,1); },
    r => { r.balanceChanges.push({ ...r.balanceChanges[0]!, address: other, amount: "0" }); },
  ];
  for (const change of alter) {
    const { bytes, response } = fixture();
    change(response.Transaction);
    assert.equal(checkSimulation(params, bytes, response).transaction, undefined);
  }
  const { bytes, response } = fixture();
  response.gasPaymentMocked = true;
  assert.equal(checkSimulation(params, bytes, response).transaction, undefined);
});
