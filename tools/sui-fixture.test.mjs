import assert from "node:assert/strict";
import test from "node:test";
import { GrpcTypes as rpc, SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { decodeVault, describeSimulation, netGas } from "../apps/web/src/lib/networkData.ts";
import { checkSimulation, reviewedBytes } from "../apps/web/src/lib/transferReceipt.ts";
import { assertCurrent, prepareAction, unavailable } from "../apps/web/src/lib/vaultActions.ts";
import { GRANT_PAGE_SIZE, readGrantList } from "../apps/web/src/lib/vaultGrants.ts";
import { createSuiFixture } from "./sui-fixture.mjs";

// No network fallback. Pass the SDK's actual gRPC-web requests to the fixture.
function setup(options) {
  const fixture = createSuiFixture(options);
  const calls = [];
  const baseUrl = "https://offline.invalid";
  const client = new SuiGrpcClient({
    network: "testnet", baseUrl,
    fetch: async (url, init) => {
      const { origin, pathname } = new URL(url);
      assert.equal(origin, baseUrl);
      assert.equal(init.method, "POST");
      calls.push(pathname.split("/").at(-1));
      return new Response(fixture.request(pathname, init.body), {
        headers: { "content-type": "application/grpc-web+proto" },
      });
    },
  });
  return { ...fixture, calls, client };
}

test("real SDK decodes selected shared vault, refreshed pause and per-object errors", async () => {
  const f = setup({ sender: "0x7777" });
  async function read(objectId) {
    const { object } = await f.client.getObject({ objectId, include: { content: true } });
    assert.equal(object.owner.$kind, "Shared");
    const vault = decodeVault(object, f.packageId, objectId);
    assert.equal(vault.owner, f.sender);
    assert.equal(vault.id, objectId);
    return vault;
  }
  assert.equal((await read(f.vaultId)).paused, false);
  f.state.paused = true;
  assert.equal((await read(f.vaultId)).paused, true);
  const other = await read(f.otherVaultId);
  assert.equal(other.paused, true);
  assert.equal(other.balance, "4000000000");
  const { objects } = await f.client.getObjects({ objectIds: [f.vaultId, f.agent] });
  assert.equal(objects[0].objectId, f.vaultId);
  assert.equal(objects[1].code, "notExists");
  await assert.rejects(read(f.agent), /Unknown fixture vault/);
  const { response } = await f.client.ledgerService.getObject({ objectId: f.vaultId });
  assert.equal(response.object.objectId, f.vaultId);
  await assert.rejects(f.client.ledgerService.getObject({ objectId: f.agent }).response, { code: "NOT_FOUND" });
});

test("a refreshed owner change invalidates an open review without erasing wallet balance", async () => {
  const f = setup();
  const now = Date.now();
  async function read() {
    const { object } = await f.client.getObject({ objectId: f.vaultId, include: { content: true } });
    const { balance } = await f.client.getBalance({ owner: f.sender });
    return {
      sender: f.sender, account: f.sender, packageId: f.packageId, vaultId: f.vaultId,
      vault: decodeVault(object, f.packageId, f.vaultId), vaultCheckedAt: now,
      walletSui: balance.balance, walletCheckedAt: now, grantList: null, grantsCheckedAt: 0,
    };
  }
  const input = { kind: "pause" };
  const original = await read();
  const review = prepareAction(input, original, now);
  f.state.owner = f.agent;
  const refreshed = await read();
  assert.equal(refreshed.walletSui, original.walletSui);
  assert.throws(() => assertCurrent(review, input, refreshed, true, now + 1), /owner/);
  assert.equal(unavailable("deposit", refreshed, now + 1), "");
});

test("owner-scoped wallet list, precise MIST balances and page tokens", async () => {
  const f = setup();
  const owner = f.sender;
  const coinType = "0x333::fixture::COIN";
  f.state.balance = 9_007_199_254_740_993n;
  f.state.extraBalances = [{ coinType, balance: 456n }];
  assert.equal((await f.client.getBalance({ owner })).balance.balance, String(f.state.balance));
  assert.equal((await f.client.getBalance({ owner, coinType })).balance.balance, "456");
  const first = await f.client.listBalances({ owner, limit: 1 });
  assert.equal(first.hasNextPage, true);
  assert.equal(first.balances[0].balance, String(f.state.balance));
  const second = await f.client.listBalances({ owner, limit: 1, cursor: first.cursor });
  assert.equal(second.hasNextPage, false);
  assert.equal(second.balances[0].coinType, coinType);
  assert.deepEqual((await f.client.listBalances({ owner: f.agent })).balances, []);
  assert.equal((await f.client.getBalance({ owner: f.agent })).balance.balance, "0");
  const invalid = Buffer.from("  ").toString("base64");
  await assert.rejects(f.client.listBalances({ owner, cursor: invalid }), { code: "INVALID_ARGUMENT" });
});

test("grant pages use independent BCS fields and reject mixed-up keys", async () => {
  const f = setup();
  const load = (parentId = f.vaultId) => readGrantList(parentId, f.packageId, cursor =>
    f.client.listDynamicFields({ parentId, cursor, limit: GRANT_PAGE_SIZE, include: { value: true } }));
  const enabled = [f.agent, true], disabled = [f.disabledAgent, false];
  for (const [mode, entries] of Object.entries({
    empty: [], enabled: [enabled], disabled: [disabled], mixed: [enabled, disabled],
  })) {
    f.state.grants = mode;
    const { grants } = await load();
    assert.deepEqual(grants.map(g => [g.agent, g.enabled]), entries);
  }
  f.state.grants = "invalid";
  await assert.rejects(load(), /inconsistent/);
  f.state.grants = "many";
  const previous = f.calls.length;
  const { grants } = await load(f.otherVaultId);
  assert.equal(f.calls.length - previous, 2);
  assert.equal(new Set(grants.map(g => g.agent)).size, 57);
  assert.equal(grants[0].agent, f.agent);
  assert.equal(grants.find(g => !g.enabled).agent, f.disabledAgent);
  await assert.rejects(load(f.agent), { code: "NOT_FOUND" });
});

async function build(f, amount, recipient) {
  const tx = new Transaction();
  tx.setSender(f.sender);
  const [coin] = tx.splitCoins(tx.gas, [amount]);
  tx.transferObjects([coin], recipient);
  return tx.build({ client: f.client });
}

function simulate(f, transaction, options = {}) {
  return f.client.simulateTransaction({
    transaction, checksEnabled: true, doGasSelection: false,
    include: { effects: true, balanceChanges: true, bcs: true }, ...options,
  });
}

test("SDK resolves gas, then estimates the distinct recipient and amount encoded in each dry run", async () => {
  const f = setup();
  f.state.balance = 10_000_000_000_000_000n;
  for (const [amount, recipient] of [["123456789", f.agent], ["9007199254740993", f.disabledAgent]]) {
    const transaction = await build(f, amount, recipient);
    const sim = await simulate(f, transaction);
    assert.equal(sim.$kind, "Transaction");
    assert.equal(sim.gasPaymentMocked, false);
    const result = sim.Transaction;
    assert.deepEqual(result.bcs, transaction);
    assert.equal(result.digest, TransactionDataBuilder.getDigestFromBytes(transaction));
    const report = checkSimulation({ sender: f.sender, recipient, amount }, transaction, sim);
    assert.equal(report.transaction.digest, result.digest);
    assert.deepEqual(reviewedBytes(report.transaction), transaction);
    assert.equal(result.sender, f.sender);
    assert.equal(result.balanceChanges[0].amount, String(-BigInt(amount) - 2_000_000n));
    assert.equal(result.balanceChanges[1].address, recipient);
    assert.equal(result.balanceChanges[1].amount, amount);
  }
  assert.deepEqual(f.calls, Array(4).fill("SimulateTransaction"));
});

test("the SDK can only produce a ready transfer from a complete, matching dry run", async () => {
  const f = setup();
  const params = { sender: f.sender, recipient: f.agent, amount: "550000000" };
  const bytes = await build(f, params.amount, params.recipient);
  for (const mode of ["wrongSender", "wrongDigest", "wrongEffects", "missingBytes", "differentBytes", "incompleteGas"]) {
    f.state.simulation = mode;
    const report = checkSimulation(params, bytes, await simulate(f, bytes));
    assert.equal(report.detail.status, "unsupported", mode);
    assert.equal(report.transaction, undefined, mode);
  }
  f.state.simulation = "credit";
  const credit = checkSimulation(params, bytes, await simulate(f, bytes));
  assert.equal(credit.transaction.estimatedFee, "-100000");
  assert.equal(credit.detail.balanceChanges[0].amount, "-549900000");
});

test("the web review distinguishes success, rejection, substitute gas and unexpected effects", async () => {
  const f = setup();
  const params = { sender: f.sender, recipient: f.agent, amount: "3000000" };
  for (const [mode, status, message] of [
    ["success", "success", /expected balance changes/],
    ["failure", "failed", /rejected/],
    ["substitute", "unsupported", /substitute gas/],
    ["mismatch", "failed", /differ/],
  ]) {
    f.state.simulation = mode;
    const transaction = await build(f, params.amount, params.recipient);
    const sim = await simulate(f, transaction);
    const result = sim.Transaction ?? sim.FailedTransaction;
    const detail = describeSimulation(params, {
      success: sim.$kind === "Transaction" && result.status.success,
      gasPaymentMocked: sim.gasPaymentMocked, gas: result.effects.gasUsed, changes: result.balanceChanges,
    });
    assert.equal(detail.status, status);
    assert.match(detail.messages[0], message);
    if (status === "success") assert.equal(detail.gasUsed, "2000000");
  }
  f.state.balance = 4_999_999n;
  f.state.simulation = "success";
  assert.equal((await simulate(f, await build(f, params.amount, params.recipient))).$kind, "FailedTransaction");
});

function lookup(f, digest) {
  return f.client.getTransaction({ digest, include: { bcs: true, effects: true, balanceChanges: true } });
}

test("offline lookup returns the exact unsigned transfer reviewed in simulation, with checkpoint time", async () => {
  const f = setup({ sender: "0x7777" });
  const params = { sender: f.sender, recipient: f.agent, amount: "9007199254740993" };
  const timestampMs = Date.UTC(2026, 11, 25, 12, 11, 5, 789);
  const checkpoint = "9007199254740997";
  const digest = await f.seedReceipt({ recipient: params.recipient, amount: params.amount, timestampMs, checkpoint });
  assert.deepEqual(f.calls, []);
  f.state.balance = 10_000_000_000_000_000n;
  const bytes = await build(f, params.amount, params.recipient);
  const review = checkSimulation(params, bytes, await simulate(f, bytes));
  assert.equal(review.transaction.digest, digest);
  f.state.balance = 0n; // Looking up the prior result must not resimulate against today's balance.
  const { Transaction: tx } = await lookup(f, digest);
  assert.deepEqual(f.calls, ["SimulateTransaction", "SimulateTransaction", "GetTransaction"]);
  assert.equal(tx.sender, f.sender);
  assert.equal(tx.timestampMs, timestampMs);
  assert.equal(tx.checkpoint, checkpoint);
  assert.equal(tx.digest, digest);
  assert.equal(tx.effects.transactionDigest, digest);
  assert.equal(tx.effects.status.success, true);
  assert.equal(netGas(tx.effects.gasUsed), 2_000_000n);
  assert.deepEqual(tx.bcs, reviewedBytes(review.transaction));
  assert.deepEqual(tx.signatures, []);
  assert.deepEqual(tx.balanceChanges, [
    { address: f.sender, coinType: "0x2::sui::SUI", amount: "-9007199256740993" },
    { address: f.agent, coinType: "0x2::sui::SUI", amount: params.amount },
  ]);
});

test("a storage credit and a gas-only failure have distinct SDK receipts", async () => {
  const f = setup();
  const digest = await f.seedReceipt({ recipient: f.agent, amount: "550000000" });
  f.state.receipt = "credit";
  const { Transaction: credit } = await lookup(f, digest);
  assert.equal(netGas(credit.effects.gasUsed), -100_000n);
  assert.deepEqual(credit.balanceChanges.map(c => c.amount), ["-549900000", "550000000"]);
  f.state.receipt = "failure";
  const { FailedTransaction: failure } = await lookup(f, digest);
  assert.equal(failure.status.success, false);
  assert.equal(failure.effects.status.success, false);
  assert.equal(failure.effects.transactionDigest, digest);
  assert.equal(netGas(failure.effects.gasUsed), 2_000_000n);
  assert.deepEqual(failure.balanceChanges, [{ address: f.sender, coinType: "0x2::sui::SUI", amount: "-2000000" }]);
  assert.deepEqual(failure.bcs, credit.bcs);
  assert.deepEqual(f.calls, ["GetTransaction", "GetTransaction"]);
});

test("gRPC exposes mismatched and missing evidence without inventing a zero fee or amount", async () => {
  const f = setup();
  const digest = await f.seedReceipt({ recipient: f.agent, amount: "42" });
  async function read(mode) {
    f.state.receipt = mode;
    return (await lookup(f, digest)).Transaction;
  }
  assert.notEqual((await read("wrongDigest")).digest, digest);
  assert.notEqual((await read("wrongEffects")).effects.transactionDigest, digest);
  assert.notEqual((await read("wrongSender")).sender, f.sender);
  assert.notEqual(TransactionDataBuilder.getDigestFromBytes((await read("differentBytes")).bcs), digest);
  assert.equal((await read("mismatch")).balanceChanges[1].amount, "43");
  assert.equal((await read("missingBytes")).bcs, undefined);
  assert.equal((await read("missingTime")).timestampMs, null);
  assert.equal((await read("missingCheckpoint")).checkpoint, null);
  assert.deepEqual((await read("missingChanges")).balanceChanges, []);
  assert.equal((await read("missingAmount")).balanceChanges[1].amount, undefined);
  const gas = (await read("incompleteGas")).effects.gasUsed;
  assert.equal(gas.computationCost, undefined);
  assert.equal(netGas(gas), undefined);
  // The SDK labels absent effects as a failure. This is not proof of a failed execution.
  f.state.receipt = "missingEffects";
  const { FailedTransaction: incomplete } = await lookup(f, digest);
  assert.equal(incomplete.effects, null);
  assert.equal(incomplete.status.error.$kind, "Unknown");
  assert(f.calls.every(call => call === "GetTransaction"));
});

test("unavailable receipt, unknown digest and incomplete lookup remain distinct", async () => {
  const f = setup();
  const input = { recipient: f.agent, amount: "1234" };
  const old = await f.seedReceipt(input);
  const digest = await f.seedReceipt({ ...input, amount: "1235" });
  assert.notEqual(digest, old);
  await assert.rejects(lookup(f, old), { reason: "notFound", digest: old });
  f.state.receipt = "missing";
  await assert.rejects(lookup(f, digest), { reason: "notFound", digest });
  f.state.receipt = "success";
  await assert.rejects(f.client.getTransaction({ digest, include: { bcs: true, effects: true } }), { code: "INVALID_ARGUMENT" });
  for (const bad of [{ amount: "0" }, { amount: 2 ** 53 }, { checkpoint: "18446744073709551616" },
    { recipient: f.sender }, { timestampMs: -1 }]) {
    await assert.rejects(f.seedReceipt({ ...input, ...bad }), /Invalid fixture input/);
  }
  assert.equal((await lookup(f, digest)).Transaction.digest, digest);
  assert(f.calls.every(call => call === "GetTransaction"));
});

test("no execution, unknown methods, malformed frames or unchecked simulations", async () => {
  const f = setup();
  const request = rpc.GetObjectRequest.toBinary(rpc.GetObjectRequest.create({ objectId: f.vaultId }));
  const packet = Buffer.alloc(5 + request.length);
  packet.writeUInt32BE(request.length, 1);
  packet.set(request, 5);
  assert.equal(f.request("GetObject", packet)[0], 0);
  for (const path of ["ExecuteTransaction", "/sui.rpc.v2.TransactionExecutionService/ExecuteTransaction",
    "/sui.rpc.v2.OtherService/GetObject", "Unknown", "SignTransaction", "GetObject/"]) {
    const refusal = f.request(path, packet);
    assert.equal(refusal[0], 0x80);
    assert.match(refusal.toString(), /grpc-status: 12\r\n/);
  }
  for (const body of [null, Buffer.alloc(0), packet.subarray(0, -1), Buffer.concat([packet, packet]),
    Buffer.from([1, 0, 0, 0, 0]), Buffer.from([0, 0, 0, 0, 1, 255])]) {
    assert.match(f.request("GetObject", body).toString(), /grpc-status: 3\r\n/);
  }
  const bytes = await build(f, "1234", f.agent);
  for (const options of [{ checksEnabled: false }, { doGasSelection: true }, { include: { effects: true, balanceChanges: true } }]) {
    await assert.rejects(simulate(f, bytes, options), { code: "INVALID_ARGUMENT" });
  }
  await assert.rejects(simulate(f, Buffer.concat([bytes, Buffer.from([0])])), { code: "INVALID_ARGUMENT" });
  const altered = Transaction.from(bytes);
  altered.setGasPrice(500);
  await assert.rejects(simulate(f, await altered.build()), { code: "INVALID_ARGUMENT" });
  const tx = new Transaction();
  tx.setSender(f.sender);
  tx.transferObjects([tx.gas], f.agent);
  await assert.rejects(tx.build({ client: f.client }), /unsupported fixture request/);
});
