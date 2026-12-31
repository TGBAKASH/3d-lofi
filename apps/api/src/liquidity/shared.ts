import type { Batch, Capability, Details, Network, Pool, Position, Vault } from "@citadel/liquidity/model";
import { ApiError } from "../http.ts";

export interface ProtocolAdapter {
  capability: Capability;
  pools?(page: number): Promise<Batch<Pool>>;
  details?(id: string, interval: "hour" | "day"): Promise<Details>;
  positions?(owner: string, network: Network): Promise<Batch<Position>>;
  vaults?(): Promise<Batch<Vault>>;
}

export const unavailable = (message: string) => new ApiError(502, message);
export function publicError(e: unknown, fallback = "Could not verify the provider response."): string {
  return e instanceof ApiError ? e.message : fallback;
}
export function record(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("Expected a record");
  return x as Record<string, unknown>;
}
export function list(x: unknown, max = 500) {
  if (!Array.isArray(x) || x.length > max) throw Error("Expected a bounded list");
  return x as unknown[];
}
export function flag(v: unknown): boolean {
  if (typeof v !== "boolean") throw Error("Expected boolean");
  return v;
}
export function label(v: unknown, max = 32): string {
  if (typeof v !== "string" || !v.trim() || v.length > max || /[\p{Cc}\p{Cf}]/u.test(v)) throw Error("Invalid label");
  return v.trim();
}
export function timestamp(input: unknown) {
  if (typeof input !== "string") return;
  const at = Date.parse(input);
  if (Number.isSafeInteger(at) && at > 0) return at;
}
export async function pages<T>(read: (cursor?: string) => Promise<{ items: T[]; cursor?: string; more: boolean }>,
  key: (item: T) => string, limit = 4) {
  const items = new Map<string,T>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let i = 0; i < limit; i++) {
    const page = await read(cursor);
    for (const row of page.items) items.set(key(row), row);
    if (!page.more) return { items: [...items.values()], partial: false };
    if (!page.cursor || cursors.has(page.cursor) || page.cursor.length > 2048) throw unavailable("Provider returned an invalid page cursor.");
    cursor = page.cursor;
    cursors.add(cursor);
  }
  return { items: [...items.values()], partial: true };
}

export function collect<T,U>(rows: readonly T[], transform: (row: T) => U, warnings: string[], subject: string): U[] {
  const result: U[] = [];
  for (const row of rows) {
    try { result.push(transform(row)); } catch { /* exclude unverified rows and report their count */ }
  }
  if (result.length < rows.length) warnings.push(String(rows.length - result.length) + " " + subject + " could not be verified.");
  return result;
}
export function unique<T>(rows: T[], key: (row: T) => string): T[] {
  return [...new Map(rows.map(r => [key(r), r])).values()];
}
