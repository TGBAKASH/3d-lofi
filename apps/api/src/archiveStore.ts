import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { PolicyDecision, Proposal } from "../../../packages/policy/src/index.ts";
import { ApiError } from "./http.ts";
import * as input from "./input.ts";

const DEFAULT_FILE = fileURLToPath(new URL("../data/archive.json", import.meta.url));
const KINDS = ["proposal", "attack", "execution", "tribunal"] as const;
const MAX_RECORDS = 500;
const MAX_RECORD_BYTES = 64 * 1024;

export interface StoredEvidence {
  id: string;
  kind: typeof KINDS[number];
  createdAt: number;
  title: string;
  summary: string;
  proposal: Proposal;
  decision: PolicyDecision;
  txDigest?: string;
  explorerUrl?: string;
  onChainVault?: string;
  walrusBlobId?: string;
  walrusUrl?: string;
  source: "api";
}

export function evidenceId(value: unknown): string {
  const id = input.text(value, "evidence id");
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ApiError(400, "Invalid evidence id.");
  return id;
}

/** A submitted record is a client report. It cannot create an authoritative chain receipt. */
export function evidence(value: unknown, network: "mainnet" | "testnet" = "mainnet"): StoredEvidence {
  const body = input.object(value, "evidence");
  const { proposal, decision } = input.review(body);
  const kind = body.kind === undefined ? "tribunal" : input.oneOf(body.kind, KINDS, "evidence kind");
  const txDigest = input.optional(body.txDigest, (v) => input.text(v, "transaction digest", 44));
  if ((kind === "execution" && !txDigest) || (txDigest && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(txDigest))) {
    throw new ApiError(400, "Invalid transaction digest.");
  }
  const record: StoredEvidence = {
    id: evidenceId(body.id), kind, proposal, decision,
    createdAt: input.optional(body.createdAt, input.timestamp) ?? decision.evaluatedAt,
    title: input.text(body.title, "evidence title", 180),
    summary: input.optional(body.summary, (v) => input.text(v, "evidence summary", 600, true)) ?? "",
    txDigest, explorerUrl: txDigest ? "https://suiscan.xyz/" + network + "/tx/" + txDigest : undefined,
    onChainVault: input.optional(body.onChainVault, input.address), source: "api",
  };
  if (Buffer.byteLength(JSON.stringify(record)) > MAX_RECORD_BYTES) {
    throw new ApiError(413, "Evidence exceeds the 64 KiB record limit.");
  }
  return record;
}

function unavailable(): ApiError {
  return new ApiError(503, "Evidence archive unavailable. Check the local archive before saving again.");
}

/** Single-process local store. A missing file is empty, an unreadable file is an error. */
export function createArchive(file = DEFAULT_FILE) {
  function read(): StoredEvidence[] {
    try {
      const stats = statSync(file, { throwIfNoEntry: false });
      if (!stats) return [];
      if (!stats.isFile() || stats.size > 40 * 1024 * 1024) throw unavailable();
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)));
      if (data?.version !== 1 || !Array.isArray(data.records) || data.records.length > MAX_RECORDS) throw unavailable();
      input.timestamp(data.updatedAt);
      const seen = new Set<string>();
      for (const item of data.records) {
        // Preserve the original stored object when appending, including historical fields.
        const { id } = evidence(item);
        if (seen.has(id) || item.createdAt === undefined) throw unavailable();
        seen.add(id);
      }
      return data.records;
    } catch {
      throw unavailable();
    }
  }

  function write(records: StoredEvidence[]): void {
    const temp = file + "." + randomUUID() + ".tmp";
    try {
      mkdirSync(dirname(file), { recursive: true });
      const next = { version: 1, updatedAt: Date.now(), records };
      writeFileSync(temp, JSON.stringify(next), { encoding: "utf8", flag: "wx", flush: true, mode: 0o600 });
      renameSync(temp, file);
    } catch {
      try { unlinkSync(temp); } catch { /* no temporary file to clean up */ }
      throw unavailable();
    }
  }

  function list(query?: string, kind?: string) {
    if (kind && kind !== "all") input.oneOf(kind, KINDS, "evidence kind");
    const q = query?.trim().toLowerCase();
    return read().filter((item) =>
      (!kind || kind === "all" || item.kind === kind) && (!q || JSON.stringify(item).toLowerCase().includes(q)));
  }

  function get(id: string): StoredEvidence | undefined {
    return read().find((item) => item.id === id);
  }

  function save(record: StoredEvidence) {
    const records = read();
    const existing = records.find((item) => item.id === record.id);
    if (existing) {
      if (JSON.stringify(evidence(existing)) !== JSON.stringify(record)) {
        throw new ApiError(409, "Another review already uses this evidence id.");
      }
      return { created: false, record: existing };
    }
    write([record, ...records].slice(0, MAX_RECORDS));
    return { created: true, record };
  }

  function attach(record: StoredEvidence, blobId: string, url: string): void {
    const records = read();
    const stored = records.find((r) => r.id === record.id);
    if (!stored || JSON.stringify(stored) !== JSON.stringify(record)) throw unavailable();
    stored.walrusBlobId = blobId;
    stored.walrusUrl = url;
    write(records);
  }

  return { list, get, save, attach };
}
