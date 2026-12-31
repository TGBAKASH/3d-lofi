// Offline test transport. No signing keys, signatures, network fallback or
// execution method. A checkpoint exists only after the test calls seedReceipt.
import { bcs } from "@mysten/sui/bcs";
import { GrpcStatusCode as Code, GrpcTypes as rpc, SuiGrpcClient } from "@mysten/sui/grpc";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { MOCKED_GAS_OBJECT_ID, normalizeStructTag, normalizeSuiAddress, toBase58, fromBase58 } from "@mysten/sui/utils";
import { blake2b } from "@noble/hashes/blake2.js";

const methods = new Map([
  ["GetServiceInfo", "LedgerService"], ["GetEpoch", "LedgerService"], ["GetCheckpoint", "LedgerService"],
  ["GetObject", "LedgerService"], ["BatchGetObjects", "LedgerService"], ["GetTransaction", "LedgerService"],
  ["GetBalance", "StateService"], ["ListBalances", "StateService"], ["ListOwnedObjects", "StateService"],
  ["SimulateTransaction", "TransactionExecutionService"],
]);
const sui = "0x2::sui::SUI", coinType = "0x2::coin::Coin<0x2::sui::SUI>";
const address = byte => "0x" + byte.repeat(32);
const digest = byte => toBase58(new Uint8Array(32).fill(byte));
const owner = address => ({ kind: rpc.Owner_OwnerKind.ADDRESS, address });
const timestamp = ms => ({ seconds: BigInt(Math.floor(ms / 1000)), nanos: ms % 1000 * 1_000_000 });
const stateIn = rpc.ChangedObject_InputObjectState;
const stateOut = rpc.ChangedObject_OutputObjectState;
const op = rpc.ChangedObject_IdOperation;
const base = "https://ptb-fixture.invalid";
const missing = { code: Code.NOT_FOUND, message: "No matching offline record" };

// Independent field writer for the summary prefix and checkpoint variants.
// Test-only members have no signatures. No wallet material is required.
function fixtureCheckpoint(item, mode, fault) {
  const member = result(item.tx, mode, item.metadata);
  return fixtureCheckpointBytes(item.tx.txDigest, member.effects.bcs.value, item.tx.epoch, item.metadata.checkpoint,
    item.metadata.timestamp, fault);
}

export function fixtureCheckpointBytes(txDigest, effects, epoch, height, time, fault) {
  const hash = (tag, bytes) => toBase58(blake2b(Buffer.concat([Buffer.from(tag + "::"), bytes]), { dkLen: 32 }));
  const u64 = n => bcs.u64().serialize(n).toBytes();
  const ref = d => Buffer.concat([Buffer.from([32]), fromBase58(d)]);
  const tx = { txDigest, epoch };
  const fx = hash("TransactionEffects", effects);
  const version = fault === "legacy" ? 1 : 2;
  const pair = (a, b) => Buffer.concat([ref(a), ref(b), version === 1 ? Buffer.alloc(0) : Buffer.from([0])]);
  const contents = Buffer.concat([
    Buffer.from([version - 1, 2]),
    pair(fault === "duplicate" ? tx.txDigest : digest(155), fx),
    pair(fault === "absent" ? digest(121) : tx.txDigest, fault === "effects" ? digest(111) : fx),
    version === 1 ? Buffer.from([2, 0, 0]) : Buffer.alloc(0),
    fault === "trailing" ? Buffer.from([0]) : Buffer.alloc(0),
  ]);
  const contentDigest = hash("CheckpointContents", contents);
  const ms = time.seconds * 1000n + BigInt(time.nanos / 1_000_000);
  const summary = Buffer.concat([
    u64(tx.epoch), u64(fault === "header" ? height + 1n : height), u64(500), ref(contentDigest), Buffer.from([1]),
    ref(digest(129)), Buffer.alloc(4 * 8), u64(ms), Buffer.from([0, 0, 0]),
  ]);
  const summaryDigest = hash("CheckpointSummary", summary);
  if (fault === "raw") contents[2] = 9;
  if (fault === "summary") summary[0] ^= 1;
  return {
    sequenceNumber: fault === "sequence" ? height + 1n : height, digest: summaryDigest,
    summary: {
      bcs: { value: summary }, digest: summaryDigest, sequenceNumber: height,
      epoch: fault === "epoch" ? tx.epoch + 1n : tx.epoch,
      timestamp: fault === "time" ? timestamp(Number(ms) + 1) : time,
      contentDigest: fault === "binding" ? digest(66) : contentDigest,
    },
    contents: { version: fault === "version" ? 5 : version, bcs: { value: contents }, digest: contentDigest },
  };
}

function frame(payload, flag = 0) {
  const header = Buffer.alloc(5);
  header[0] = flag;
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

function trailer(code, message) {
  const detail = message ? "grpc-message: " + encodeURIComponent(message) + "\r\n" : "";
  return frame(Buffer.from("grpc-status: " + code + "\r\n" + detail), 0x80);
}

function requireInput(ok) { if (!ok) throw new Error("Invalid fixture request"); }

function page(items, { pageSize = 50, pageToken }, key) {
  const offset = pageToken ? Number(Buffer.from(pageToken).toString()) : 0;
  requireInput(Number.isSafeInteger(offset) && offset >= 0 && offset <= items.length && pageSize > 0);
  const end = offset + pageSize;
  return { [key]: items.slice(offset, end), nextPageToken: end < items.length ? Buffer.from(String(end)) : undefined };
}

/** Reconstruct v2 effects bytes as a real SDK gRPC response can include both
 * decoded fields and their BCS. Tests can corrupt one layer independently. */
function serializeEffects(effects, success) {
  const status = success ? { Success: true } : {
    Failure: { error: { InsufficientCoinBalance: true }, command: null },
  };
  return bcs.TransactionEffects.serialize({ V2: {
    status, executedEpoch: effects.epoch, gasUsed: effects.gasUsed, transactionDigest: effects.transactionDigest,
    gasObjectIndex: 0, eventsDigest: null, dependencies: effects.dependencies, lamportVersion: effects.lamportVersion,
    unchangedConsensusObjects: [], auxDataDigest: null,
    changedObjects: effects.changedObjects.map(o => ({
      objectId: o.objectId,
      inputState: o.inputOwner ? {
        Exist: { version: o.inputVersion, digest: o.inputDigest, owner: { AddressOwner: o.inputOwner.address } },
      } : { NotExist: true },
      outputState: o.outputOwner ? {
        ObjectWrite: { digest: o.outputDigest, owner: { AddressOwner: o.outputOwner.address } },
      } : { NotExist: true },
      idOperation: o.idOperation === op.CREATED ? { Created: true } : o.idOperation === op.DELETED ? { Deleted: true } : { None: true },
    })),
  } }).toBytes();
}

function decode(bytes) {
  const data = TransactionDataBuilder.fromBytes(bytes);
  const { commands, inputs, gasData, sender } = data;
  const split = commands[0]?.SplitCoins, transfer = commands[1]?.TransferObjects;
  const result = transfer?.objects[0]?.NestedResult;
  requireInput(inputs.length === 2 && commands.length === 2 && split?.coin.GasCoin &&
    split.amounts.length === 1 && split.amounts[0].Input === 0 && transfer?.address.Input === 1 &&
    transfer.objects.length === 1 && result?.[0] === 0 && result[1] === 0 && Buffer.from(data.build()).equals(bytes));
  const [rawAmount, rawRecipient] = inputs.map(input => Buffer.from(input.Pure.bytes, "base64"));
  requireInput(rawAmount.length === 8 && rawRecipient.length === 32 && gasData.payment.length > 0);
  return {
    bytes: new Uint8Array(bytes), sender, amount: rawAmount.readBigUInt64LE(), recipient: bcs.Address.parse(rawRecipient),
    gasData, epoch: BigInt(data.expiration.Epoch), txDigest: TransactionDataBuilder.getDigestFromBytes(bytes),
  };
}

function result(tx, mode, metadata) {
  const { bytes, sender, amount, recipient, gasData, txDigest, epoch } = tx;
  const success = mode !== "failure";
  const status = success ? { success } : {
    success, error: { kind: rpc.ExecutionError_ExecutionErrorKind.INSUFFICIENT_COIN_BALANCE, description: "Insufficient SUI" },
  };
  const gasUsed = {
    computationCost: mode === "feeChange" ? 1_001_000n : 1_000_000n,
    storageCost: 1_500_000n, storageRebate: mode === "credit" ? 2_600_000n : 500_000n,
    nonRefundableStorageFee: 5_000n,
  };
  const fee = gasUsed.computationCost + gasUsed.storageCost - gasUsed.storageRebate;
  const lamportVersion = gasData.payment.reduce((n, obj) => BigInt(obj.version) > n ? BigInt(obj.version) : n, 0n) + 1n;
  const changedObjects = gasData.payment.map((gas, i) => ({
    objectId: gas.objectId, objectType: coinType, inputState: stateIn.EXISTS,
    inputOwner: owner(sender), inputVersion: BigInt(gas.version), inputDigest: gas.digest,
    ...(i === 0 ? {
      idOperation: op.NONE, outputState: stateOut.OBJECT_WRITE, outputOwner: owner(sender),
      outputVersion: lamportVersion, outputDigest: digest(18),
    } : { idOperation: op.DELETED, outputState: stateOut.DOES_NOT_EXIST }),
  }));
  if (success) changedObjects.push({
    objectId: mode === "objectChange" ? address("d2") : address("d1"), objectType: coinType,
    inputState: stateIn.DOES_NOT_EXIST, idOperation: op.CREATED, outputState: stateOut.OBJECT_WRITE,
    outputVersion: lamportVersion, outputDigest: digest(19), outputOwner: owner(mode === "owner" ? address("db") : recipient),
  });
  if (mode === "unexpected") changedObjects.push({ ...changedObjects.at(-1), objectId: address("a1") });
  const effects = {
    version: 2, status, gasUsed, epoch: mode === "epoch" ? epoch + 1n : epoch, transactionDigest: txDigest,
    dependencies: [digest(8)], changedObjects, gasObject: changedObjects[0], lamportVersion,
  };
  if (mode !== "noEffectsBcs") effects.bcs = { value: serializeEffects(effects, success) };
  if (mode === "badEffectsBcs") effects.bcs.value[0] = 0;
  if (mode === "missingObjects") effects.changedObjects = [];
  if (mode === "missingType") delete changedObjects.at(-1).objectType;
  if (mode === "substitute") effects.gasObject = { ...changedObjects[0], objectId: MOCKED_GAS_OBJECT_ID };
  if (mode === "missingGas") delete effects.gasUsed.computationCost;
  if (mode === "wrongEffects") effects.transactionDigest = digest(244);
  if (mode === "event") effects.eventsDigest = digest(222);
  if (mode === "asset") changedObjects.at(-1).objectType = "0x2::coin::Coin<0x3::other::OTHER>";
  const balanceChanges = [{ address: sender, amount: String(-(success ? amount : 0n) - fee), coinType: sui }];
  if (success) balanceChanges.push({
    address: recipient, amount: String(mode === "mismatch" ? amount + 1n : amount), coinType: sui,
  });
  return {
    digest: mode === "wrongDigest" ? digest(245) : txDigest, ...metadata,
    transaction: { sender: mode === "wrongSender" ? recipient : sender, bcs: mode === "missingBytes" ? undefined : { value: bytes } },
    effects, balanceChanges: mode === "missingBalances" ? [] : balanceChanges,
  };
}

export function createPtbFixture({
  sender = address("12"), epoch = 1401n, chainIdentifier = digest(77),
  balance = 5_000_000_000_000_000n, coinBalances, checkpoint = 42_000_001n, now = Date.now,
} = {}) {
  sender = normalizeSuiAddress(sender);
  const calls = [], receipts = new Map();
  let latest = null;
  const balances = coinBalances?.map(BigInt);
  const state = {
    epoch: BigInt(epoch), chain: "testnet", chainIdentifier, checkpoint: BigInt(checkpoint), gasPrice: 1000n,
    gasBudget: 3_000_000n, version: 7n, simulation: "success", receipt: "missing", offline: false,
    balance: balances?.reduce((a, b) => a + b, 0n) ?? BigInt(balance), timestampMs: null, membership: "valid",
  };

  function coins() {
    return (balances ?? [state.balance]).map((amount, i) => {
      const objectId = normalizeSuiAddress("0x" + (0xfeed + i).toString(16));
      return {
        objectId, version: state.version + BigInt(i), digest: digest(i + 42), owner: owner(sender),
        balance: amount, objectType: coinType,
        contents: { name: coinType, value: bcs.struct("Coin", { id: bcs.Address, balance: bcs.u64() })
          .serialize({ id: objectId, balance: amount }).toBytes() },
      };
    });
  }
  function readObject({ objectId, version }) {
    return coins().find(c => c.objectId === objectId && (version == null || version === c.version));
  }
  function seedReceipt(bytes = latest?.bytes, { mode = "success", timestampMs = now(), checkpoint = state.checkpoint } = {}) {
    requireInput(bytes instanceof Uint8Array);
    const tx = decode(bytes);
    requireInput(tx.sender === sender && Number.isSafeInteger(timestampMs) && timestampMs > 0);
    receipts.set(tx.txDigest, { tx, metadata: { timestamp: timestamp(timestampMs), checkpoint: BigInt(checkpoint) } });
    state.receipt = mode;
    return tx.txDigest;
  }
  function simulate({ transaction, checks, doGasSelection, readMask }) {
    requireInput(checks === rpc.SimulateTransactionRequest_TransactionChecks.ENABLED);
    if (!transaction.bcs) {
      const pt = transaction.kind?.data.programmableTransaction;
      requireInput(transaction.sender === sender && transaction.expiration?.epoch === state.epoch &&
        pt?.commands.length === 2 && pt.commands[0].command.splitCoins && pt.commands[1].command.transferObjects);
      const objects = transaction.gasPayment?.objects.length ? transaction.gasPayment.objects :
        coins().map(({ digest, objectId, version }) => ({ digest, objectId, version }));
      return { transaction: {
        transaction: { ...transaction, gasPayment: {
          objects, owner: sender, price: transaction.gasPayment?.price ?? state.gasPrice,
          budget: transaction.gasPayment?.budget ?? state.gasBudget,
        } },
        effects: { epoch: state.epoch, status: { success: true } },
      } };
    }
    requireInput(doGasSelection === false && !transaction.kind && [
      "transaction.transaction.bcs", "transaction.effects", "transaction.events", "transaction.balance_changes",
      "transaction.effects.changed_objects.object_type",
    ].every(field => readMask?.paths.includes(field)));
    const tx = decode(transaction.bcs.value);
    const available = coins();
    let funds = 0n;
    for (const gas of tx.gasData.payment) {
      const coin = available.find(c => c.objectId === gas.objectId && c.digest === gas.digest && String(c.version) === gas.version);
      requireInput(coin && tx.gasData.owner === sender);
      funds += coin.balance;
    }
    requireInput(tx.sender === sender && tx.epoch === state.epoch);
    const mode = tx.amount + BigInt(tx.gasData.budget) <= funds ? state.simulation : "failure";
    latest = tx;
    return { transaction: result(tx, mode) };
  }
  function respond(method, input) {
    const ts = state.timestampMs ?? now();
    const referenceGasPrice = state.gasPrice, epoch = state.epoch;
    const balance = input.owner === sender ? state.balance : 0n;
    const row = { balance, coinBalance: balance, addressBalance: 0n, coinType: sui };
    switch (method) {
      case "GetServiceInfo": return {
        chain: state.chain, chainId: state.chainIdentifier, epoch, checkpointHeight: state.checkpoint,
        timestamp: timestamp(ts), lowestAvailableCheckpoint: 1n, lowestAvailableCheckpointObjects: 1n,
      };
      case "GetEpoch": return { epoch: { epoch, referenceGasPrice,
        systemState: { epoch, referenceGasPrice, epochStartTimestampMs: BigInt(ts - 60_000) } } };
      case "GetObject": {
        const object = readObject(input);
        return object ? { object } : null;
      }
      case "BatchGetObjects": return { objects: input.requests.map(item => {
        const object = readObject(item);
        return { result: object ? { oneofKind: "object", object } : { oneofKind: "error", error: missing } };
      }) };
      case "GetBalance":
        requireInput(!input.coinType || normalizeStructTag(input.coinType) === normalizeStructTag(sui));
        return { balance: row };
      case "ListBalances": return page(balance > 0n ? [row] : [], input, "balances");
      case "ListOwnedObjects":
        requireInput(!input.objectType || normalizeStructTag(input.objectType) === normalizeStructTag(coinType));
        return page(input.owner === sender ? coins() : [], input, "objects");
      case "SimulateTransaction": return simulate(input);
      case "GetCheckpoint": {
        requireInput(input.checkpointId.oneofKind === "sequenceNumber" &&
          ["summary.bcs", "summary.content_digest", "contents.bcs", "contents.digest", "contents.version"]
            .every(field => input.readMask?.paths.includes(field)));
        const item = [...receipts.values()].find(r => r.metadata.checkpoint === input.checkpointId.sequenceNumber);
        if (!item || state.membership === "missing") return null;
        return { checkpoint: fixtureCheckpoint(item, state.receipt, state.membership) };
      }
      case "GetTransaction": {
        const item = receipts.get(input.digest);
        if (!item || state.receipt === "missing") return null;
        requireInput(["transaction.bcs", "effects", "events", "effects.changed_objects.object_type", "checkpoint",
          "timestamp", "balance_changes"].every(field => input.readMask?.paths.includes(field)));
        return { transaction: result(item.tx, state.receipt, item.metadata) };
      }
    }
  }
  function request(path, body) {
    const method = typeof path === "string" && path.split("/").at(-1);
    const service = methods.get(method);
    if (!service || (path !== method && path !== "/sui.rpc.v2." + service + "/" + method)) {
      return trailer(Code.UNIMPLEMENTED, "Only read-only fixture calls are supported");
    }
    calls.push(method);
    if (state.offline) return trailer(Code.UNAVAILABLE, "Offline provider unavailable");
    try {
      requireInput(body instanceof Uint8Array && body.length >= 5 && body.length <= 131_500);
      const packet = Buffer.from(body);
      requireInput(packet[0] === 0 && packet.readUInt32BE(1) === packet.length - 5);
      const input = rpc[method + "Request"].fromBinary(packet.subarray(5));
      const value = respond(method, input);
      if (!value) return trailer(Code.NOT_FOUND, missing.message);
      const out = rpc[method + "Response"];
      return Buffer.concat([frame(out.toBinary(out.create(value))), trailer(Code.OK)]);
    } catch {
      return trailer(Code.INVALID_ARGUMENT, "Unsupported offline input for " + method);
    }
  }
  const fetch = async (input, init) => {
    const { origin, pathname } = new URL(input);
    requireInput(origin === base && init?.method === "POST");
    init.signal?.throwIfAborted();
    return new Response(request(pathname, init.body), { headers: { "content-type": "application/grpc-web+proto" } });
  };
  const client = new SuiGrpcClient({ network: "testnet", baseUrl: base, fetch });
  return { sender, client, calls, request, state, seedReceipt };
}
