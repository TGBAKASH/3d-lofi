import { bcs, BcsType, compareBcsBytes } from "@mysten/sui/bcs";
import type { PtbExpiration } from "./ptbTypes.ts";

/** Product limits for interactive inspection, independent of protocol maxima.
 * Bound work before asking the SDK to allocate vectors or expand type tags. */
export const PTB_MAX_BYTES = 128 * 1024;
const limits = {
  inputs: 512, commands: 256, arguments: 2048, packages: 512, typeTags: 512,
  gas: 256, typeDepth: 16, typeParameters: 32, pure: 16 * 1024, name: 128,
} as const;

export class WireError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function invalid(): never {
  throw new WireError("BCS_INVALID", "The selected data is not a complete, canonical Sui programmable transaction.");
}

function oversized(): never {
  throw new WireError("BCS_LIMIT", "The transaction exceeds the size or complexity limits of this inspector.");
}

/**
 * Sui TransactionData::V1 shape guard. This is a bounded framing pass, not
 * a value decoder. Enum tags here all fit in one canonical ULEB byte. Values
 * are decoded and re-encoded by the SDK after checking the entire envelope.
 */
function checkShape(bytes: Uint8Array) {
  let pos = 0, argumentsLeft = limits.arguments, packagesLeft = limits.packages, typesLeft = limits.typeTags;
  function skip(n: number) {
    pos += n;
    if (pos > bytes.length) invalid();
  }
  function tag(max: number): number {
    const value = bytes[pos++];
    if (value === undefined || value > max) invalid();
    return value;
  }
  function length(max: number) {
    let n = 0;
    for (let i = 0; i < 3; i++) {
      const b = bytes[pos++];
      if (b === undefined) invalid();
      n += (b & 127) * (1 << (7 * i));
      if (n > max) oversized();
      if (b < 128) {
        if (i > 0 && b === 0) invalid();
        return n;
      }
    }
    return oversized();
  }
  function vector(max: number, item: () => void) {
    const n = length(max);
    for (let i = 0; i < n; i++) item();
  }
  function name() {
    const n = length(limits.name);
    const start = pos;
    skip(n);
    // Move identifiers are ASCII. Never expose arbitrary free text from BCS.
    if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(String.fromCharCode(...bytes.subarray(start, pos)))) {
      throw new WireError("MOVE_IDENTIFIER", "A package, module or function identifier is invalid.");
    }
  }
  function digest() {
    if (length(32) !== 32) invalid();
    skip(32);
  }
  function reference() { skip(32 + 8); digest(); }
  function typeTag(depth = 0) {
    if (depth > limits.typeDepth || --typesLeft < 0) oversized();
    const kind = tag(10);
    if (kind === 6) typeTag(depth + 1);
    if (kind === 7) {
      skip(32);
      name();
      name();
      vector(limits.typeParameters, () => typeTag(depth + 1));
    }
  }
  function input() {
    switch (tag(2)) {
      case 0: skip(length(limits.pure)); break;
      case 1: {
        if (tag(2) === 1) {
          skip(32 + 8);
          tag(2);
        } else reference();
        break;
      }
      case 2: {
        // FundsWithdrawal: reservation, balance type, withdrawal source.
        tag(0);
        skip(8);
        tag(0);
        typeTag();
        if (tag(3) >= 2) skip(64);
        break;
      }
    }
  }
  function argument() {
    if (--argumentsLeft < 0) oversized();
    const kind = tag(3);
    skip(kind === 0 ? 0 : kind === 3 ? 4 : 2);
  }
  function args() { vector(limits.arguments, argument); }
  function modules() {
    vector(256, () => skip(length(PTB_MAX_BYTES)));
    const n = length(packagesLeft);
    packagesLeft -= n;
    skip(n * 32);
  }
  function command() {
    switch (tag(6)) {
      case 0: // MoveCall
        skip(32);
        name();
        name();
        vector(limits.typeParameters, typeTag);
        args();
        break;
      case 1: args(); argument(); break; // TransferObjects
      case 2: case 3: argument(); args(); break; // SplitCoins or MergeCoins
      case 4: modules(); break; // Publish
      case 5: if (tag(1)) typeTag(); args(); break; // MakeMoveVec
      case 6: modules(); skip(32); argument(); break; // Upgrade
    }
  }
  tag(0); // TransactionData::V1
  tag(0); // ProgrammableTransaction only, no system transaction kinds
  vector(limits.inputs, input);
  vector(limits.commands, command);
  skip(32); // Sender
  vector(limits.gas, reference);
  skip(32 + 8 + 8); // Gas owner, price and budget
  const expiration = tag(3);
  if (expiration === 1) {
    const offset = pos;
    skip(8);
    // The SDK decodes this legacy enum variant as a JS number.
    if (new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getBigUint64(0, true) > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
  } else if (expiration === 2 || expiration === 3) {
    for (let i = 0; i < 4; i++) if (tag(1)) skip(8);
    digest();
    skip(4);
    if (expiration === 3 && tag(1)) {
      skip(8);
      skip(4 * length(512));
    }
  }
  if (pos !== bytes.length) invalid();
}

function readExpiration(exp: typeof bcs.TransactionExpiration.$inferType): PtbExpiration {
  const bounded = exp.ValidDuring ?? exp.Validity;
  return {
    kind: exp.$kind,
    minEpoch: bounded?.minEpoch ?? null,
    maxEpoch: exp.$kind === "Epoch" ? String(exp.Epoch) : bounded?.maxEpoch ?? null,
    minTimestamp: bounded?.minTimestamp ?? null,
    maxTimestamp: bounded?.maxTimestamp ?? null,
    chain: bounded?.chain ?? null,
    nonce: bounded?.nonce ?? null,
    allowedProposers: exp.Validity?.allowedProposers ?? null,
  };
}

export function decodeWire(source: Uint8Array) {
  if (!(source instanceof Uint8Array) || source.byteLength === 0) invalid();
  if (source.byteLength > PTB_MAX_BYTES) oversized();
  // A Node Buffer.slice() can still alias the caller's memory.
  const bytes = new Uint8Array(source);
  checkShape(bytes);
  const data = bcs.TransactionData.parse(bytes);
  const { sender, gasData, expiration, kind } = data.V1;
  if (!kind.ProgrammableTransaction ||
      compareBcsBytes(bytes, bcs.TransactionData.serialize(data, { maxSize: PTB_MAX_BYTES }).toBytes()) !== 0) invalid();
  return { bytes, sender, gasData, expiration: readExpiration(expiration), ...kind.ProgrammableTransaction };
}

// TransactionEffects can contain complex failure variants. Keep the SDK's
// own schema for these, but cap vector lengths before it allocates an array
// or converts a variable-length digest to base58. parse() creates a fresh
// reader for this call only. No global SDK method or prototype is modified.
const boundedEffects = new BcsType<typeof bcs.TransactionEffects.$inferType, typeof bcs.TransactionEffects.$inferInput>({
  name: "CitadelEffects",
  read(reader) {
    const read = reader.readULEB;
    let remaining = 8192;
    reader.readULEB = () => {
      const count = read.call(reader);
      if (count > 512 || --remaining < 0) oversized();
      return count;
    };
    try {
      return bcs.TransactionEffects.read(reader);
    } finally {
      reader.readULEB = read;
    }
  },
  write: (value, writer) => bcs.TransactionEffects.write(value, writer),
});

export function decodeEffectWire(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > PTB_MAX_BYTES) invalid();
  const parsed = boundedEffects.parse(bytes);
  if (!parsed.V2 || compareBcsBytes(bcs.TransactionEffects.serialize(parsed, { maxSize: PTB_MAX_BYTES }).toBytes(), bytes) !== 0) invalid();
  return parsed.V2;
}
