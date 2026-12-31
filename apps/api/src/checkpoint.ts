import { blake2b } from "@noble/hashes/blake2.js";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { isValidTransactionDigest, toBase58 } from "@mysten/sui/utils";
import type { PtbEffects } from "../../../packages/policy/src/ptbTypes.ts";

/** A second ledger read anchored by the expected sequence. Verify the exact
 * transaction/effects pair against canonical checkpoint contents. Only the
 * digests and the position survive the lookup. Validator quorum verification
 * is outside this fullnode-backed client. */
type Member = NonNullable<PtbEffects["membership"]>;
export type ExpectedMember = {
  transaction: string; effects: Uint8Array;
  sequence: bigint; epoch: bigint; timestampMs: number;
};

function typedDigest(tag: "TransactionEffects" | "CheckpointSummary" | "CheckpointContents", bytes: Uint8Array) {
  return toBase58(blake2b.create({ dkLen: 32 }).update(new TextEncoder().encode(tag + "::")).update(bytes).digest());
}

class Reader {
  private data: DataView;
  private index = 0;
  constructor(bytes: Uint8Array) {
    this.data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private skip(n: number) {
    const i = this.index;
    this.index += n;
    if (this.index > this.data.byteLength) throw new Error("Incomplete checkpoint");
    return i;
  }
  u64() { return this.data.getBigUint64(this.skip(8), true); }
  tag() {
    const t = this.data.getUint8(this.skip(1));
    if (t > 1) throw new Error("Unknown variant");
    return t;
  }
  length(max: number) {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.data.getUint8(this.skip(1));
      n += (b & 127) * 2 ** (7 * i);
      if (n > max || (i && b === 0)) break;
      if (b < 128) return n;
    }
    throw new Error("Noncanonical or oversized checkpoint field");
  }
  digest() {
    if (this.length(32) !== 32) throw new Error("Invalid digest");
    return toBase58(new Uint8Array(this.data.buffer, this.data.byteOffset + this.skip(32), 32));
  }
  signatures(withVersions: boolean) {
    const n = this.length(128);
    for (let i = 0; i < n; i++) {
      const bytes = this.length(128 * 1024);
      if (!bytes) throw new Error("Empty signature");
      this.skip(bytes);
      if (withVersions && this.tag()) this.u64();
    }
  }
  finished() { return this.index === this.data.byteLength; }
}

/** Check the stable prefix of CheckpointSummary. The whole summary, including
 * any additional commitments and end-of-epoch data, is bound by its digest. */
function summaryMatches(bytes: Uint8Array, content: string, expected: ExpectedMember) {
  const r = new Reader(bytes);
  if (r.u64() !== expected.epoch || r.u64() !== expected.sequence) return false;
  r.u64(); // cumulative transaction count
  if (r.digest() !== content) return false;
  const previous = r.tag();
  if (previous !== (expected.sequence === 0n ? 0 : 1)) return false;
  if (previous) r.digest();
  for (let i = 0; i < 4; i++) r.u64(); // epoch rolling gas summary
  return r.u64() === BigInt(expected.timestampMs) && !r.finished();
}

function findMember(bytes: Uint8Array, transaction: string, effects: string) {
  const r = new Reader(bytes);
  const version: 1 | 2 = r.tag() === 0 ? 1 : 2;
  const count = r.length(65_536);
  let position = -1;
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const tx = r.digest(), fx = r.digest();
    if (seen.has(tx)) return;
    seen.add(tx);
    if (tx === transaction) {
      if (fx !== effects) return;
      position = i;
    }
    if (version === 2) r.signatures(true);
  }
  if (version === 1) {
    if (r.length(count) !== count) return;
    for (let i = 0; i < count; i++) r.signatures(false);
  }
  if (position >= 0 && r.finished()) return { position, count, version };
}

export async function checkpointMember(client: SuiGrpcClient, expected: ExpectedMember, signal: AbortSignal): Promise<Member | undefined> {
  if (!isValidTransactionDigest(expected.transaction) || !Number.isSafeInteger(expected.timestampMs) ||
      !(expected.effects instanceof Uint8Array) || !expected.effects.byteLength || expected.effects.byteLength > 4_194_304) return;
  const { response: { checkpoint: c } } = await client.ledgerService.getCheckpoint({
    checkpointId: { oneofKind: "sequenceNumber", sequenceNumber: expected.sequence },
    readMask: { paths: [
      "sequence_number", "digest", "summary.bcs", "summary.digest", "summary.epoch", "summary.sequence_number",
      "summary.timestamp", "summary.content_digest", "contents.version", "contents.bcs", "contents.digest",
    ] },
  }, { abort: signal });
  signal.throwIfAborted();
  const summary = c?.summary, contents = c?.contents;
  const header = summary?.bcs?.value, body = contents?.bcs?.value;
  const time = summary?.timestamp;
  if (!c || !summary || !contents || !header || header.length > 1_048_576 || !body || body.length > 16_777_216 ||
      !time || time.nanos < 0 || time.nanos >= 1e9 || time.nanos % 1_000_000 !== 0 ||
      Number(time.seconds) * 1000 + time.nanos / 1e6 !== expected.timestampMs ||
      c.sequenceNumber !== expected.sequence || summary.sequenceNumber !== expected.sequence || summary.epoch !== expected.epoch ||
      !c.digest || c.digest !== summary.digest || !contents.digest || summary.contentDigest !== contents.digest) return;
  try {
    const checkpointDigest = typedDigest("CheckpointSummary", header);
    const contentsDigest = typedDigest("CheckpointContents", body);
    if (checkpointDigest !== c.digest || contentsDigest !== contents.digest || !summaryMatches(header, contentsDigest, expected)) return;
    const effectsDigest = typedDigest("TransactionEffects", expected.effects);
    const member = findMember(body, expected.transaction, effectsDigest);
    if (member && member.version === contents.version) return { ...member, checkpointDigest, contentsDigest, effectsDigest };
  } catch { /* Unrecognized or malformed checkpoint. The hold stays pending. */ }
}
