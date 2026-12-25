import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, "..", "data");
const DB_FILE = join(DATA_DIR, "archive.json");

export interface StoredEvidence {
  id: string;
  kind: "proposal" | "attack" | "execution" | "tribunal";
  createdAt: number;
  title: string;
  summary: string;
  proposal: Record<string, unknown>;
  decision: Record<string, unknown>;
  txDigest?: string;
  explorerUrl?: string;
  walrusBlobId?: string;
  walrusUrl?: string;
  source?: string;
}

interface ArchiveFile {
  version: 1;
  updatedAt: number;
  records: StoredEvidence[];
}

function ensureStore(): ArchiveFile {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(DB_FILE)) {
    const empty: ArchiveFile = { version: 1, updatedAt: Date.now(), records: [] };
    writeFileSync(DB_FILE, JSON.stringify(empty, null, 2), "utf8");
    return empty;
  }
  try {
    const raw = JSON.parse(readFileSync(DB_FILE, "utf8")) as ArchiveFile;
    if (Array.isArray(raw.records)) return raw;
  } catch {
    // Fall back cleanly if corrupted; caller sees empty list instead of crashing.
  }
  return { version: 1, updatedAt: Date.now(), records: [] };
}

function saveStore(db: ArchiveFile): void {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  db.updatedAt = Date.now();
  const tmp = `${DB_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  renameSync(tmp, DB_FILE);
}

export function listEvidence(query?: string, kind?: string): StoredEvidence[] {
  const db = ensureStore();
  let items = db.records;
  if (kind && kind !== "all") {
    items = items.filter((r) => r.kind === kind);
  }
  if (query && query.trim()) {
    const q = query.trim().toLowerCase();
    items = items.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
  }
  return items;
}

export function getEvidence(id: string): StoredEvidence | undefined {
  return ensureStore().records.find((r) => r.id === id);
}

export function saveEvidence(entry: StoredEvidence): StoredEvidence {
  const db = ensureStore();
  const idx = db.records.findIndex((r) => r.id === entry.id);
  if (idx >= 0) db.records[idx] = entry;
  else db.records.unshift(entry);
  db.records = db.records.slice(0, 500);
  saveStore(db);
  return entry;
}
