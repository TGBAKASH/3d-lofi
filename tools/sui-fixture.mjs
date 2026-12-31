// In-memory unary gRPC-web fixture. Only the seven methods below are implemented.
// No SDK client, signer or network transport is created here.
import { bcs } from "@mysten/sui/bcs";
import { GrpcStatusCode as Code, GrpcTypes as rpc } from "@mysten/sui/grpc";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { MOCKED_GAS_OBJECT_ID, deriveDynamicFieldID, isValidSuiAddress, normalizeStructTag, normalizeSuiAddress, toBase58 } from "@mysten/sui/utils";

const methods = new Map([
  ["GetObject", "LedgerService"], ["BatchGetObjects", "LedgerService"], ["GetTransaction", "LedgerService"],
  ["GetBalance", "StateService"], ["ListBalances", "StateService"],
  ["ListDynamicFields", "StateService"], ["SimulateTransaction", "TransactionExecutionService"],
]);
const sui = "0x2::sui::SUI";
const address = hex => "0x" + hex.repeat(32);
const digest = toBase58(new Uint8Array(32).fill(42));
const gasRef = { objectId: address("bc"), version: 1n, digest };
const gasPrice = 1000n, gasBudget = 3_000_000n;
const gasUsed = {
  computationCost: 1_000_000n, storageCost: 1_500_000n,
  storageRebate: 500_000n, nonRefundableStorageFee: 5_000n,
};
const fee = gasUsed.computationCost + gasUsed.storageCost - gasUsed.storageRebate;

// Keep the wire layouts independent of the web decoders so drift breaks tests.
const vault = bcs.struct("Vault", {
  id: bcs.Address, owner: bcs.Address, paused: bcs.bool(), perTxLimit: bcs.u64(),
  dailyLimit: bcs.u64(), spentToday: bcs.u64(), dayStart: bcs.u64(), nonce: bcs.u64(), balance: bcs.u64(),
});
const grant = bcs.struct("AgentGrant", {
  agent: bcs.Address, enabled: bcs.bool(), perTxCap: bcs.u64(), dailyCap: bcs.u64(), grantedAt: bcs.u64(),
});
const dayStart = Date.UTC(2026, 11, 25);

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

function requireInput(condition) {
  if (!condition) throw new Error("Invalid fixture input");
}

function page(items, { pageToken, pageSize = 50 }, key) {
  const token = pageToken && Buffer.from(pageToken).toString();
  requireInput(token == null || /^[1-9]\d*$/.test(token));
  const offset = Number(token ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0 && offset <= items.length && pageSize > 0);
  const end = offset + pageSize;
  return { [key]: items.slice(offset, end), nextPageToken: end < items.length ? Buffer.from(String(end)) : undefined };
}

// Building the transfer asks the node to select gas for a structured transaction.
// The second request asks for effects on the resulting serialized transaction.
function simulate({ transaction, checks, doGasSelection, readMask }, sender, state) {
  requireInput(checks === rpc.SimulateTransactionRequest_TransactionChecks.ENABLED);
  if (doGasSelection) {
    const pt = transaction.kind?.data.programmableTransaction;
    const split = pt?.commands[0]?.command.splitCoins, transfer = pt?.commands[1]?.command.transferObjects;
    const coin = transfer?.objects[0];
    const arg = rpc.Argument_ArgumentKind;
    requireInput(!transaction.bcs && transaction.sender === sender && transaction.gasPayment?.owner === sender &&
      pt?.inputs.length === 2 && pt.inputs.every(i => i.kind === rpc.Input_InputKind.PURE) &&
      pt.inputs[0].pure?.length === 8 && pt.inputs[1].pure?.length === 32 && pt.commands.length === 2 &&
      split?.coin.kind === arg.GAS && split.amounts.length === 1 && split.amounts[0].kind === arg.INPUT &&
      split.amounts[0].input === 0 && transfer?.address.kind === arg.INPUT && transfer.address.input === 1 &&
      transfer.objects.length === 1 && coin.kind === arg.RESULT && coin.result === 0 && coin.subresult === 0);
    return { transaction: {
      transaction: { ...transaction, gasPayment: { objects: [gasRef], owner: sender, price: gasPrice, budget: gasBudget } },
      effects: { epoch: 1n, status: { success: true } },
    } };
  }
  const bytes = transaction.bcs?.value;
  requireInput(doGasSelection === false && bytes && !transaction.kind && [
    "transaction.digest", "transaction.transaction.sender", "transaction.transaction.bcs",
    "transaction.effects", "transaction.balance_changes",
  ].every(path => readMask?.paths.includes(path)));
  const data = TransactionDataBuilder.fromBytes(bytes);
  const { inputs, commands, gasData } = data;
  const split = commands[0]?.SplitCoins, transfer = commands[1]?.TransferObjects;
  const coin = transfer?.objects[0]?.NestedResult;
  requireInput(data.sender === sender && gasData.owner === sender && gasData.payment?.length === 1 &&
    gasData.payment[0].objectId === gasRef.objectId && gasData.payment[0].digest === digest &&
    gasData.payment[0].version === String(gasRef.version) && gasData.price === String(gasPrice) &&
    gasData.budget === String(gasBudget) &&
    commands.length === 2 && inputs.length === 2 && split?.coin.GasCoin &&
    split.amounts.length === 1 && split.amounts[0].Input === 0 && transfer?.address.Input === 1 &&
    transfer.objects.length === 1 && coin?.[0] === 0 && coin[1] === 0 && Buffer.from(data.build()).equals(bytes));
  const [amountBytes, recipientBytes] = inputs.map(item => Buffer.from(item.Pure.bytes, "base64"));
  requireInput(amountBytes.length === 8 && recipientBytes.length === 32);
  const amount = amountBytes.readBigUInt64LE();
  const recipient = bcs.Address.parse(recipientBytes);
  const mode = state.simulation;
  requireInput(["success", "failure", "substitute", "mismatch", "wrongSender", "wrongDigest",
    "wrongEffects", "missingBytes", "differentBytes", "credit", "incompleteGas"].includes(mode));
  const success = mode !== "failure" && amount + fee <= BigInt(state.balance);
  return { transaction: transferResult({ bytes, sender, recipient, amount }, mode, success) };
}

// Simulation and lookup share the same wire format. A recorded failure only
// changes the gas payer's balance. A failed simulation has no recorded changes.
function transferResult({ bytes, sender, recipient, amount }, mode, success, recorded = false) {
  const status = success ? { success } : {
    success, error: { kind: rpc.ExecutionError_ExecutionErrorKind.INSUFFICIENT_COIN_BALANCE, description: "Insufficient SUI" },
  };
  const transactionDigest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const returnedBytes = mode === "differentBytes" ?
    TransactionDataBuilder.fromBytes(bytes).build({ overrides: { gasData: { budget: "3500000" } } }) : bytes;
  const reportedGas = mode === "credit" ? { ...gasUsed, storageRebate: 2_600_000n } :
    mode === "incompleteGas" ? { ...gasUsed, computationCost: undefined } : gasUsed;
  const net = mode === "credit" ? -100_000n : fee;
  const changes = success ? [
    { address: sender, coinType: sui, amount: String(-amount - net) },
    { address: recipient, coinType: sui, amount: mode === "missingAmount" ? undefined :
      String(mode === "mismatch" ? amount + 1n : amount) },
  ] : recorded ? [{ address: sender, coinType: sui, amount: String(-net) }] : [];
  return {
    digest: mode === "wrongDigest" ? digest : transactionDigest,
    transaction: { sender: mode === "wrongSender" ? recipient : sender,
      bcs: mode === "missingBytes" ? undefined : { value: returnedBytes } },
    effects: mode === "missingEffects" ? undefined : {
      epoch: 1n, transactionDigest: mode === "wrongEffects" ? digest : transactionDigest,
      status, gasUsed: reportedGas,
      gasObject: { objectId: mode === "substitute" ? MOCKED_GAS_OBJECT_ID : gasRef.objectId } },
    balanceChanges: mode === "missingChanges" ? [] : changes,
  };
}

export function createSuiFixture({
  sender = address("12"),
  packageId = "0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd",
  vaultId = "0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d",
} = {}) {
  sender = normalizeSuiAddress(sender);
  const agent = address("ba"), disabledAgent = address("da"), otherVaultId = address("be");
  const state = {
    owner: sender, balance: 12_500_000_000n, extraBalances: [],
    grants: "empty", paused: false, simulation: "success", receipt: "success",
  };
  const knownVault = id => id === vaultId || id === otherVaultId;

  // A single unsigned fixture record, independent of the current account balance.
  // Build locally with explicit gas data so there is no signer, RPC or simulation.
  let receipt;
  async function seedReceipt({ recipient, amount, timestampMs = Date.now(), checkpoint = "420000001" }) {
    recipient = normalizeSuiAddress(recipient);
    const u64 = value => (typeof value === "string" || typeof value === "bigint" || Number.isSafeInteger(value)) &&
      /^[1-9]\d{0,19}$/.test(String(value)) && BigInt(value) <= (1n << 64n) - 1n;
    requireInput(isValidSuiAddress(sender) && isValidSuiAddress(recipient) && sender !== recipient &&
      u64(amount) && u64(checkpoint) && Number.isSafeInteger(timestampMs) && timestampMs > 0);
    const tx = new Transaction();
    tx.setSender(sender);
    tx.setGasOwner(sender);
    tx.setGasPayment([{ ...gasRef, version: String(gasRef.version) }]);
    tx.setGasPrice(gasPrice);
    tx.setGasBudget(gasBudget);
    const [coin] = tx.splitCoins(tx.gas, [String(amount)]);
    tx.transferObjects([coin], recipient);
    const bytes = await tx.build();
    receipt = {
      sender, recipient, amount: BigInt(amount), bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes),
      timestamp: { seconds: BigInt(Math.floor(timestampMs / 1000)), nanos: timestampMs % 1000 * 1_000_000 },
      checkpoint: BigInt(checkpoint),
    };
    return receipt.digest;
  }

  function getTransaction({ digest, readMask }) {
    requireInput(["digest", "transaction.sender", "transaction.bcs", "effects", "balance_changes",
      "timestamp", "checkpoint"].every(path => readMask?.paths.includes(path)));
    const mode = state.receipt;
    if (!receipt || receipt.digest !== digest || mode === "missing") return null;
    requireInput(["success", "credit", "failure", "wrongDigest", "differentBytes", "wrongSender",
      "wrongEffects", "mismatch", "missingBytes", "incompleteGas", "missingChanges", "missingAmount",
      "missingEffects", "missingTime", "missingCheckpoint"].includes(mode));
    return { transaction: {
      ...transferResult(receipt, mode, mode !== "failure", true),
      timestamp: mode === "missingTime" ? undefined : receipt.timestamp,
      checkpoint: mode === "missingCheckpoint" ? undefined : receipt.checkpoint,
    } };
  }

  function object({ objectId, version }) {
    if (!knownVault(objectId) || (version != null && version !== 1n)) return null;
    const objectType = packageId + "::citadel::Vault";
    const value = vault.serialize({
      id: objectId, owner: state.owner, paused: objectId === otherVaultId || state.paused,
      perTxLimit: 500_000_000n, dailyLimit: 2_000_000_000n, spentToday: 200_000_000n,
      dayStart, nonce: 4n, balance: objectId === otherVaultId ? 4_000_000_000n : 2_500_000_000n,
    }).toBytes();
    return { objectId, objectType, version: 1n, digest, owner: { kind: rpc.Owner_OwnerKind.SHARED, version: 1n },
      contents: { name: objectType, value } };
  }

  function fields(parent) {
    const mode = state.grants;
    requireInput(["empty", "enabled", "disabled", "mixed", "invalid", "many"].includes(mode));
    if (mode === "empty") return [];
    const entries = mode === "disabled" ? [[disabledAgent, false]] : [[agent, true]];
    if (mode === "mixed" || mode === "many") entries.push([disabledAgent, false]);
    if (mode === "many") {
      for (let i = 0; i < 55; i++) entries.push([address((0x40 + i).toString(16)), i % 3 !== 0]);
    }
    const valueType = packageId + "::citadel::AgentGrant";
    return entries.map(([key, enabled], index) => {
      const name = { name: "address", value: bcs.Address.serialize(key).toBytes() };
      const value = grant.serialize({
        agent: mode === "invalid" ? disabledAgent : key, enabled,
        perTxCap: 100_000_000n, dailyCap: 400_000_000n, grantedAt: dayStart - index * 60_000,
      }).toBytes();
      return { kind: rpc.DynamicField_DynamicFieldKind.FIELD, parent, name,
        fieldId: deriveDynamicFieldID(parent, "address", name.value), valueType, value: { name: valueType, value } };
    });
  }

  function balances(owner) {
    requireInput(owner);
    if (owner !== sender) return [];
    return [{ coinType: sui, balance: state.balance }, ...state.extraBalances].map(({ coinType, balance }) =>
      ({ coinType, balance: BigInt(balance), coinBalance: BigInt(balance), addressBalance: 0n }));
  }

  const missing = { code: Code.NOT_FOUND, message: "Unknown fixture vault" };
  function respond(method, req) {
    switch (method) {
      case "GetTransaction":
        return getTransaction(req);
      case "GetObject": {
        const item = object(req);
        return item ? { object: item } : null;
      }
      case "BatchGetObjects":
        return { objects: req.requests.map(entry => {
          const item = object(entry);
          return { result: item ? { oneofKind: "object", object: item } : { oneofKind: "error", error: missing } };
        }) };
      case "GetBalance":
        return { balance: balances(req.owner).find(b => normalizeStructTag(b.coinType) === normalizeStructTag(req.coinType ?? sui)) ??
          { coinType: req.coinType ?? sui, balance: 0n, coinBalance: 0n, addressBalance: 0n } };
      case "ListBalances":
        return page(balances(req.owner), req, "balances");
      case "ListDynamicFields":
        return knownVault(req.parent) ? page(fields(req.parent), req, "dynamicFields") : null;
      case "SimulateTransaction":
        return simulate(req, sender, state);
    }
  }

  function request(path, body) {
    const method = typeof path === "string" && path.split("/").at(-1);
    const service = methods.get(method);
    if (!service || (path !== method && path !== "/sui.rpc.v2." + service + "/" + method)) {
      return trailer(Code.UNIMPLEMENTED, "Only fixture reads and transfer simulations are allowed");
    }
    try {
      requireInput(body instanceof Uint8Array && body.length >= 5 && body.length <= 65_536);
      const packet = Buffer.from(body);
      requireInput(packet[0] === 0 && packet.readUInt32BE(1) === packet.length - 5);
      const input = rpc[method + "Request"].fromBinary(packet.subarray(5));
      const result = respond(method, input);
      if (!result) return trailer(missing.code, method === "GetTransaction" ? "Unknown fixture transaction" : missing.message);
      const output = rpc[method + "Response"];
      return Buffer.concat([frame(output.toBinary(output.create(result))), trailer(Code.OK)]);
    } catch {
      return trailer(Code.INVALID_ARGUMENT, "Malformed or unsupported fixture request for " + method);
    }
  }
  return { sender, packageId, vaultId, otherVaultId, agent, disabledAgent, state, request, seedReceipt };
}
