import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase58, fromBase64, MOCKED_GAS_OBJECT_ID, SUI_DECIMALS } from "@mysten/sui/utils";
import { MAX_U64 } from "./amounts.ts";
import { normalizeSuiAddress, shortAddress } from "./canonical.ts";
import { buildPtbGraph } from "./ptbGraph.ts";
import type { PaymentIntent, PtbArgument, PtbCommand, PtbInput, PtbReport } from "./ptbTypes.ts";
import { decodeWire, WireError } from "./ptbWire.ts";

type Wire = ReturnType<typeof decodeWire>;
type Arg = typeof bcs.Argument.$inferType;
type Finding = (code: string, message: string, node?: string) => void;

function emptyReport(byteLength: number): PtbReport {
  return {
    ok: false, decoded: false, issues: [], byteLength, digest: null, sender: null, recipient: null,
    amount: null, asset: null, gasOwner: null, gasPrice: null, gasBudget: null, gasPayments: [],
    expiration: null, inputs: [], commands: [], packages: [], moveCalls: [], transfers: [], nodes: [], edges: [],
  };
}

function address(value: unknown): string | null {
  return typeof value === "string" && /^0x[a-f0-9]{1,64}$/i.test(value) && !/^0x0+$/i.test(value)
    ? normalizeSuiAddress(value) : null;
}

function inputRecord(input: Wire["inputs"][number], index: number): PtbInput {
  if (input.$kind === "Pure") return { index, kind: "Pure", bytes: fromBase64(input.Pure.bytes).length };
  if (input.$kind === "FundsWithdrawal") {
    const { reservation, withdrawFrom, typeArg } = input.FundsWithdrawal;
    return {
      index, kind: "FundsWithdrawal",
      withdrawal: {
        source: withdrawFrom.$kind, amount: reservation.MaxAmountU64, coinType: typeArg.Balance,
        ...withdrawFrom.SenderAllowance, ...withdrawFrom.FrozenAddress,
      },
    };
  }
  const ref = input.Object;
  if (ref.$kind === "SharedObject") {
    const shared = ref.SharedObject;
    return {
      index, kind: ref.$kind, objectId: shared.objectId, initialSharedVersion: shared.initialSharedVersion,
      access: shared.mutability ?? (shared.mutable ? "Mutable" : "Immutable"),
    };
  }
  return { index, kind: ref.$kind, ...(ref.ImmOrOwnedObject ?? ref.Receiving) };
}

function typePackages(types: string[]) {
  return types.flatMap(type => type.match(/0x[a-f0-9]{64}(?=::)/g) ?? []);
}

/** Pure inputs carry bytes, not types. Decode only a typed argument position.
 * Unknown Move arguments stay opaque even if they happen to be 8 or 32 bytes. */
function typedInput(wire: Wire, report: PtbReport, arg: Arg, kind: "u64" | "address"): string | null {
  if (arg.$kind !== "Input") return null;
  const item = report.inputs[arg.Input];
  const pure = wire.inputs[arg.Input]?.Pure;
  if (!item || !pure || item.bytes !== (kind === "u64" ? 8 : 32)) return null;
  item.valueType = kind;
  const raw = fromBase64(pure.bytes);
  item.value = kind === "u64" ? bcs.U64.parse(raw) : bcs.Address.parse(raw);
  return item.value;
}

/** Only attribute an amount to intact outputs of the immediately preceding
 * gas split. A Move call or other intervening command could change the value. */
function intactAmount(objects: Arg[], index: number, wire: Wire, report: PtbReport): string | null {
  const split = wire.commands[index - 1]?.SplitCoins;
  if (!objects.length || split?.coin.$kind !== "GasCoin") return null;
  let total = 0n;
  const seen = new Set<number>();
  for (const arg of objects) {
    if (arg.$kind !== "NestedResult" || arg.NestedResult[0] !== index - 1) return null;
    const output = arg.NestedResult[1];
    if (seen.has(output)) return null;
    seen.add(output);
    const amountArg = split.amounts[output];
    const amount = amountArg && typedInput(wire, report, amountArg, "u64");
    if (!amount) return null;
    total += BigInt(amount);
  }
  return total.toString();
}

function describeCommand(wire: Wire, report: PtbReport, index: number, issue: Finding): PtbCommand {
  const raw = wire.commands[index]!;
  const id = "command:" + index;
  const cmd: PtbCommand = {
    index, kind: raw.$kind, summary: "", arguments: [], packages: [], typeArguments: [],
  };
  function argument(arg: Arg, role: string): PtbArgument {
    let source = "gas", result: number | null = null;
    if (arg.$kind === "Input") {
      source = "input:" + arg.Input;
      if (arg.Input >= wire.inputs.length) issue("INPUT_REFERENCE", "The command refers to a missing input.", id);
    } else if (arg.$kind !== "GasCoin") {
      const step = arg.$kind === "Result" ? arg.Result : arg.NestedResult[0];
      if (arg.$kind === "NestedResult") result = arg.NestedResult[1];
      source = "command:" + step;
      const prior = wire.commands[step];
      if (!prior || step >= index || prior.TransferObjects || prior.MergeCoins ||
          (prior.SplitCoins && (result === null ? prior.SplitCoins.amounts.length !== 1 : result >= prior.SplitCoins.amounts.length))) {
        issue("RESULT_REFERENCE", "The command refers to an unavailable result.", id);
      }
    }
    const item = { source, result, role };
    cmd.arguments.push(item);
    return item;
  }
  switch (raw.$kind) {
    case "SplitCoins": {
      const { coin, amounts } = raw.SplitCoins;
      argument(coin, "coin");
      const values = amounts.map(arg => {
        argument(arg, "amount");
        return typedInput(wire, report, arg, "u64");
      });
      cmd.summary = coin.$kind === "GasCoin" && values.length === 1 && values[0] !== null
        ? "Split " + values[0] + " MIST from the gas coin."
        : "Split a coin into " + amounts.length + " output(s).";
      break;
    }
    case "TransferObjects": {
      const { objects, address } = raw.TransferObjects;
      const refs = objects.map(arg => argument(arg, "object"));
      argument(address, "destination");
      const recipient = typedInput(wire, report, address, "address");
      const amount = intactAmount(objects, index, wire, report);
      report.transfers.push({ index, recipient, amount, objects: refs, asset: amount === null ? null : "SUI" });
      cmd.summary = "Send " + (amount === null ? refs.length + " object(s)" : amount + " MIST") +
        " to " + (recipient ? shortAddress(recipient) : "a computed or unknown address") + ".";
      if (!recipient) issue("RECIPIENT_UNRESOLVED", "The transfer destination is not an exact address input.", id);
      if (amount === null) issue("OBJECT_TRANSFER", "The objects are not intact outputs of a direct SUI gas split.", id);
      break;
    }
    case "MoveCall": {
      const { package: packageId, module, function: fn, typeArguments } = raw.MoveCall;
      const target = packageId + "::" + module + "::" + fn;
      cmd.summary = target;
      cmd.packages.push(packageId);
      cmd.typeArguments = typeArguments;
      raw.MoveCall.arguments.forEach((arg, i) => argument(arg, "argument " + i));
      report.moveCalls.push({ index, packageId, module, function: fn, typeArguments, target });
      issue("MOVE_CALL", "Direct SUI payments cannot call a Move function.", id);
      break;
    }
    case "MergeCoins": {
      const { destination, sources } = raw.MergeCoins;
      argument(destination, "destination");
      sources.forEach(arg => argument(arg, "source"));
      cmd.summary = "Merge " + sources.length + " coin(s) into a destination coin.";
      break;
    }
    case "MakeMoveVec": {
      const { type, elements } = raw.MakeMoveVec;
      if (type) cmd.typeArguments.push(type);
      elements.forEach(arg => argument(arg, "element"));
      cmd.summary = "Assemble " + elements.length + " value(s) into a Move vector.";
      break;
    }
    case "Publish":
    case "Upgrade": {
      const { modules, dependencies } = raw.Publish ?? raw.Upgrade;
      if (raw.Upgrade) {
        argument(raw.Upgrade.ticket, "upgrade ticket");
        cmd.packages.push(raw.Upgrade.package);
      }
      cmd.packages.push(...dependencies);
      cmd.moduleCount = modules.length;
      cmd.summary = raw.$kind + " " + modules.length + " Move module(s).";
      issue("PACKAGE_WRITE", "The transaction would publish or upgrade a Move package.", id);
      break;
    }
  }
  cmd.packages = [...new Set([...cmd.packages, ...typePackages(cmd.typeArguments)])];
  if (index > 1 || cmd.kind !== (index === 0 ? "SplitCoins" : "TransferObjects")) {
    issue("UNEXPECTED_COMMAND", "This command is outside the two-step payment.", id);
  }
  return cmd;
}

function checkIntent(report: PtbReport, expected: PaymentIntent | undefined, issue: Finding) {
  if (!expected) {
    issue("INTENT_MISSING", "No independent payment instruction was supplied for comparison.");
    return;
  }
  const sender = address(expected.sender), recipient = address(expected.recipient);
  const amount = expected.amount;
  if (!sender || sender !== report.sender) issue("SENDER", "The sender does not match the expected wallet.", "sender");
  if (!recipient || recipient !== report.recipient || sender === recipient) {
    issue("RECIPIENT", "The payment must go to exactly the requested recipient, distinct from the sender.", "command:1");
    for (const row of report.transfers) {
      if (row.recipient !== recipient || sender === recipient) {
        issue("DESTINATION", "This destination differs from the intended payment.", "recipient:" + row.index);
      }
    }
  }
  if (typeof amount !== "string" || !/^[1-9]\d{0,19}$/.test(amount) || BigInt(amount) > MAX_U64 || amount !== report.amount) {
    issue("AMOUNT", "The exact amount in MIST differs from the requested payment or is invalid.", "command:0");
  }
  if (report.asset !== "SUI" || (expected.asset !== undefined && expected.asset !== "SUI")) {
    issue("ASSET", "Only a direct transfer of the requested native SUI is supported.", "command:0");
  }
  if (expected.decimals !== undefined && expected.decimals !== SUI_DECIMALS) {
    issue("DECIMALS", "One SUI must be represented by exactly 1,000,000,000 MIST.", "command:0");
  }
  if (expected.network !== undefined && expected.network !== "mainnet" && expected.network !== "testnet") {
    issue("NETWORK", "The selected network must be Sui Mainnet or Testnet.");
  }
  if (expected.epoch !== undefined && (report.expiration?.kind !== "Epoch" || report.expiration.maxEpoch !== expected.epoch)) {
    issue("EPOCH", "The transaction does not expire in the selected epoch.");
  }
}

/** Independent allowlist applied to raw decoded commands. Display summaries,
 * model outputs, balance deltas and the graph cannot satisfy these checks. */
function checkShape(wire: Wire, issue: Finding) {
  const { sender, gasData, commands, inputs, expiration } = wire;
  if (expiration.kind !== "Epoch") issue("EXPIRATION_UNSUPPORTED", "A direct payment must expire at a specific epoch.");
  if (gasData.owner !== sender) issue("GAS_OWNER", "Sponsored payments are outside this review.", "gas");
  if (BigInt(gasData.price) === 0n || BigInt(gasData.budget) < BigInt(gasData.price)) {
    issue("GAS_TERMS", "The gas price or budget is invalid.", "gas");
  }
  if (!gasData.payment.length) issue("GAS_PAYMENT", "Use sender-owned SUI coins. Address-balance gas is not supported.", "gas");
  const seen = new Set<string>();
  for (const [i, ref] of gasData.payment.entries()) {
    // SDK v3 coin-reservation references have a 20-byte 0xac trailer. They
    // do not describe existing coins, even if the supplied version is nonzero.
    const reservation = fromBase58(ref.digest).subarray(12).every(b => b === 0xac);
    if (!address(ref.objectId) || ref.objectId === MOCKED_GAS_OBJECT_ID || ref.version === "0" ||
        reservation || seen.has(ref.objectId)) {
      issue("GAS_REFERENCE", "A gas input is invalid, substituted, reserved or duplicated.", "gas:" + i);
    }
    seen.add(ref.objectId);
  }
  if (inputs.length !== 2) issue("INPUT_COUNT", "A direct payment has exactly two inputs.");
  for (const [index, input] of inputs.entries()) {
    if (!input.Pure || index > 1) issue("UNEXPECTED_INPUT", "This input is not part of the intended payment.", "input:" + index);
  }
  if (commands.length !== 2) issue("COMMAND_COUNT", "A direct payment has exactly one split and one transfer.");
  const split = commands[0]?.SplitCoins, send = commands[1]?.TransferObjects;
  const output = send?.objects[0]?.NestedResult;
  if (split?.coin.$kind !== "GasCoin" || split.amounts.length !== 1 || split.amounts[0]?.Input !== 0) {
    issue("SPLIT", "Expected one exact amount from the sender’s SUI gas coin.", "command:0");
  }
  if (!send || send.address.Input !== 1 || send.objects.length !== 1 || output?.[0] !== 0 || output[1] !== 0) {
    issue("TRANSFER", "Expected a single transfer of exactly the first split result.", "command:1");
  }
}

/** Inspect canonical, fully resolved TransactionData bytes. Neither a raw PTB
 * kind nor a JSON plan carries a sender, gas references and full digest. */
export function inspectPtb(source: Uint8Array, expected?: PaymentIntent): PtbReport {
  const byteLength = source instanceof Uint8Array ? source.byteLength : 0;
  try {
    const wire = decodeWire(source);
    const { bytes, sender, gasData, inputs, commands, expiration } = wire;
    const report: PtbReport = {
      ...emptyReport(byteLength), decoded: true, digest: TransactionDataBuilder.getDigestFromBytes(bytes),
      sender, gasOwner: gasData.owner, gasPrice: gasData.price, gasBudget: gasData.budget, gasPayments: gasData.payment,
      expiration, inputs: inputs.map(inputRecord),
    };
    const noted = new Set<string>();
    const issue: Finding = (code, message, node) => {
      const key = code + "/" + (node ?? "");
      if (noted.has(key)) return;
      noted.add(key);
      report.issues.push(node ? { code, message, node } : { code, message });
    };
    report.commands = commands.map((_, i) => describeCommand(wire, report, i, issue));
    report.packages = [...new Set([
      ...report.commands.flatMap(cmd => cmd.packages),
      ...report.inputs.flatMap(item => item.withdrawal ? typePackages([item.withdrawal.coinType]) : []),
    ])];
    if (report.transfers.length === 1) {
      const { recipient, amount, asset } = report.transfers[0]!;
      Object.assign(report, { recipient, amount, asset });
    }
    checkShape(wire, issue);
    checkIntent(report, expected, issue);
    report.ok = report.issues.length === 0;
    Object.assign(report, buildPtbGraph(report));
    return report;
  } catch (error) {
    const report = emptyReport(byteLength);
    report.issues.push(error instanceof WireError ? { code: error.code, message: error.message } :
      { code: "BCS_INVALID", message: "Could not validate the complete Sui transaction bytes." });
    return report;
  }
}
