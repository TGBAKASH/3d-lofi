import {
  AGENT_IDS, MAX_REQUESTS, MAX_DRAFT_AMOUNT, MAX_DRAFT_RECIPIENT, formatAmount, normalizeDraft, type AgentId, type TransferDraft,
} from "../../../../packages/policy/src/index.ts";
import { isRecord } from "./ledger.ts";

export const PLAN_FORMAT = "citadel-transfer-plan/v1";
export const PLAN_LIMIT = 12;
export const PLAN_NAME_LIMIT = 64;
export const PLAN_KEY = "lofi-citadel-plans-v1";
export const PLAN_MAX_BYTES = 32 * 1024;
const LIBRARY_MAX_BYTES = 64 * 1024;
export interface SavedPlan {
  schema: typeof PLAN_FORMAT;
  id: string;
  name: string;
  createdAt: number;
  sample: boolean;
  requests: TransferDraft[];
}

const planKeys = ["schema", "id", "name", "createdAt", "sample", "requests"];
const draftKeys = ["agent", "amount", "recipient"];
function onlyFields(value: Record<string, unknown>, fields: string[]) {
  return Object.keys(value).every(key => fields.includes(key));
}

/** A v1 file contains draft inputs only. Refuse unknown fields to avoid
 * dropping part of an existing collection during the next edit. */
export function parsePlan(input: unknown): SavedPlan {
  if (!isRecord(input) || input.schema !== PLAN_FORMAT || typeof input.id !== "string" ||
      !/^[a-z0-9-]{1,64}$/i.test(input.id) || typeof input.name !== "string" ||
      !input.name.trim() || input.name.length > PLAN_NAME_LIMIT || typeof input.createdAt !== "number" ||
      !Number.isSafeInteger(input.createdAt) || input.createdAt < 0 || input.createdAt > 8.64e15 ||
      typeof input.sample !== "boolean" || !Array.isArray(input.requests) ||
      !input.requests.length || input.requests.length > MAX_REQUESTS) {
    throw new Error("Choose a valid Citadel draft with 1–8 requests.");
  }
  if (!onlyFields(input, planKeys)) throw new Error("This file contains extra fields. Import a draft plan only.");
  const requests = Array.from(input.requests, (request: unknown, i) => {
    if (!isRecord(request) || !AGENT_IDS.includes(request.agent as AgentId) ||
        typeof request.amount !== "string" || request.amount.length > MAX_DRAFT_AMOUNT ||
        typeof request.recipient !== "string" || request.recipient.length > MAX_DRAFT_RECIPIENT) {
      throw new Error(`Request ${i + 1} is missing an amount, address or guardian.`);
    }
    if (!onlyFields(request, draftKeys)) throw new Error(`Request ${i + 1} contains extra fields. Import a draft plan only.`);
    const draft = { agent: request.agent as AgentId, amount: request.amount.trim(), recipient: request.recipient };
    try {
      return { ...draft, recipient: normalizeDraft(draft, i).recipient };
    } catch (error) {
      throw new Error(`Request ${i + 1}. ${error instanceof Error ? error.message : "Check the draft."}`);
    }
  });
  return {
    schema: PLAN_FORMAT, id: input.id, name: input.name.trim(), createdAt: input.createdAt,
    sample: input.sample, requests,
  };
}

/** Project explicitly, even when the caller is the full live rehearsal state. */
export function snapshotPlan({ name, requests, sample }: Pick<SavedPlan, "name" | "requests" | "sample">): SavedPlan {
  // JSON export still works where randomUUID and Web Locks require HTTPS.
  const id = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  return parsePlan({
    schema: PLAN_FORMAT, id, name, createdAt: Date.now(), sample,
    requests: requests.map(({ agent, amount, recipient }) => ({ agent, amount, recipient })),
  });
}

export function planTotal(plan: SavedPlan) {
  const total = plan.requests.reduce((sum, draft) => sum + BigInt(normalizeDraft(draft).amount), 0n);
  return formatAmount(String(total), "SUI");
}

// JSON.parse keeps only the last occurrence of a property. A duplicate
// amount, recipient or other key makes a draft ambiguous. After validating
// JSON syntax, compare each object's keys, including equivalent escapes.
function parseDraftJson(text: string): unknown {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error("This file could not be read as UTF-8 JSON."); }
  const objects: Set<string>[] = [];
  for (const [token, quoted, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/g)) {
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (colon && quoted) {
      const fields = objects.at(-1)!;
      const field: string = JSON.parse(quoted);
      if (fields.has(field)) throw new Error("This draft contains a duplicate field. Check the file and try again.");
      fields.add(field);
    }
  }
  return value;
}

export async function readPlanFile(source: Blob): Promise<SavedPlan> {
  if (source.size > PLAN_MAX_BYTES) throw new Error("Choose a plan file of 32 KB or less.");
  let text: string;
  try {
    const bytes = await source.arrayBuffer();
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("This file could not be read as UTF-8 JSON.");
  }
  return parsePlan(parseDraftJson(text));
}

export function readLibrary(raw: string | null = localStorage.getItem(PLAN_KEY)): SavedPlan[] {
  if (raw === null) return [];
  if (raw.length > LIBRARY_MAX_BYTES || new TextEncoder().encode(raw).length > LIBRARY_MAX_BYTES) {
    throw new Error("Saved plans exceed the library size limit.");
  }
  const saved = parseDraftJson(raw);
  if (!Array.isArray(saved) || saved.length > PLAN_LIMIT) throw new Error("Unable to read saved plans.");
  const plans = saved.map(parsePlan);
  if (new Set(plans.map(p => p.id)).size !== plans.length) throw new Error("Duplicate plan IDs.");
  return plans;
}

type PlanStorage = Pick<Storage, "getItem" | "setItem">;
type LibrarySnapshot = { raw: string | null; plans: SavedPlan[] };
export type LibraryState = LibrarySnapshot | { raw: string | undefined; plans: null };

/** Undefined raw data means storage itself was inaccessible. A string with
 * no readable plans can still be saved verbatim as a local recovery file. */
export function libraryState(store?: PlanStorage): LibraryState {
  let raw: string | null | undefined;
  try {
    raw = (store ?? localStorage).getItem(PLAN_KEY);
    return { raw, plans: readLibrary(raw) };
  } catch {
    return { raw: raw ?? undefined, plans: null };
  }
}

type Edit = { add: SavedPlan } | { remove: string };
const changed = "Saved plans changed in another tab. Review the latest copies and try again.";

/** The browser lock covers the entire read/validate/write operation. Comparing
 * the raw value also catches edits that happened before the storage event. */
export async function updateLibrary(
  previous: LibrarySnapshot, edit: Edit, store: PlanStorage = localStorage,
): Promise<LibrarySnapshot> {
  if (!navigator.locks) throw new Error("Use Export JSON in this browser. Safe saving across tabs is unavailable.");
  return navigator.locks.request(PLAN_KEY, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error("Another tab is updating saved plans. Try again in a moment.");
    const raw = store.getItem(PLAN_KEY);
    if (raw !== previous.raw) throw new Error(changed);
    const current = readLibrary(raw);
    let next: SavedPlan[];
    if ("add" in edit) {
      if (current.length >= PLAN_LIMIT) throw new Error("Your library is full. Remove a saved copy to make room.");
      next = [parsePlan(edit.add), ...current];
    } else {
      next = current.filter(plan => plan.id !== edit.remove);
      if (next.length === current.length) throw new Error(changed);
    }
    const json = JSON.stringify(next);
    const plans = readLibrary(json);
    if (store.getItem(PLAN_KEY) !== raw) throw new Error(changed);
    store.setItem(PLAN_KEY, json);
    if (store.getItem(PLAN_KEY) !== json) throw new Error(changed);
    return { raw: json, plans };
  });
}

function download(file: string, value: string, type: string) {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file;
  try { link.click(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 2000); }
}

export function downloadJson(file: string, value: unknown) {
  download(file, JSON.stringify(value, null, 2), "application/json");
}

export function downloadRecovery(raw: string) {
  const latest = libraryState();
  if (latest.plans || latest.raw !== raw) throw new Error(changed);
  download("citadel-saved-plans-recovery.txt", raw, "text/plain;charset=utf-8");
}
