import { DAY } from "../../../../packages/policy/src/index.ts";
import { LEDGER_KEY, RECENT_RECORDS, ledgerSnapshot, readLedger, unresolvedRequest, type Ledger } from "./ledger.ts";

export type RecoveryReason =
  | "unreadable" | "missing" | "denied" | "conflict" | "lost" | "write" | "quota" | "invalid";
export type RecoveryCopy = "browser" | "previous" | "tab";
export type RecoveryAction = "read" | "save";
/** Status is safe to put in application state. Raw recovery data stays private
 * to this tab, outside the store and its serialized ledger. */
export interface RecoveryStatus {
  reason: RecoveryReason;
  copies: RecoveryCopy[];
  canRetrySave: boolean;
}

type StorageArea = Pick<Storage, "getItem" | "setItem">;

/** Compare repeated legs as a multiset. Two equal transfers still count twice. */
function retainsRows<T extends { at: number }>(previous: T[], next: T[], key: (row: T) => string, since: number) {
  const counts = new Map<string, number>();
  for (const row of next) {
    const id = key(row);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const row of previous) {
    if (row.at <= since) continue;
    const id = key(row);
    const count = counts.get(id);
    if (!count) return false;
    counts.set(id, count - 1);
  }
  return true;
}

/** Another tab may edit a policy, add evidence, prune expired activity or
 * rotate the archive. Do not silently accept a rollback of live activity. */
function preservesHistory(previous: Ledger, next: Ledger) {
  const since = Date.now() - DAY;
  if (next.policy.updatedAt < previous.policy.updatedAt ||
      (next.policy.updatedAt === previous.policy.updatedAt && JSON.stringify(next.policy) !== JSON.stringify(previous.policy))) return false;
  if (next.evidence.length < RECENT_RECORDS) {
    const ids = new Set(next.evidence.map(e => e.id));
    if (previous.evidence.some(e => !ids.has(e.id))) return false;
  }
  // Older tabs can rotate the last reference to an uncertain payment.
  // Accept a matching receipt promotion, never an unrelated replacement.
  const pending = previous.evidence.filter(unresolvedRequest);
  if (pending.length) {
    const byId = new Map(next.evidence.map(e => [e.id, e]));
    for (const request of pending) {
      const updated = byId.get(request.id);
      if (!updated || (updated.kind === "execution" ? updated.txDigest :
          updated.kind === "handoff" ? updated.expectedDigest : undefined) !== request.expectedDigest) return false;
    }
  }
  return retainsRows(previous.spendHistory, next.spendHistory,
    s => JSON.stringify([s.at, s.proposalId, s.asset, s.amount]), since) &&
    retainsRows(previous.replayLog, next.replayLog,
      r => JSON.stringify([r.at, r.proposalId, r.fingerprint, r.nonce, r.txDigest]), since);
}

/** One instance for the lifetime of the tab. Undefined means access was
 * unavailable. Null means we read a genuinely absent key. Never use an
 * absent key as a replacement for previously observed history. */
export function createLedgerStorage(initial: Ledger, area: () => StorageArea = () => localStorage) {
  let base: string | null | undefined;
  let observed: string | null | undefined;
  let accepted: Ledger | undefined;
  let original: string | undefined;
  let pending: { text: string; data: Ledger } | undefined;
  let status: RecoveryStatus | null = null;

  function copy(which: RecoveryCopy) {
    if (which === "tab") return pending?.text;
    if (which === "browser") return observed ?? undefined;
    const previous = base ?? original;
    return previous !== observed ? previous : undefined;
  }

  function pause(reason: RecoveryReason) {
    const sources: RecoveryCopy[] = ["browser", "previous", "tab"];
    status = {
      reason, copies: sources.filter(which => copy(which) !== undefined),
      canRetrySave: pending !== undefined && base !== undefined && observed === base &&
        (reason === "write" || reason === "quota"),
    };
    return null;
  }

  function observe() {
    try { observed = area().getItem(LEDGER_KEY); }
    catch { observed = undefined; }
    return observed;
  }

  function decode() {
    if (observed === undefined) return pause("denied");
    if (observed === null && (typeof base === "string" || original !== undefined)) return pause("missing");
    if (typeof observed === "string") original ??= observed;
    try { return readLedger(observed, initial); }
    catch { return pause("unreadable"); }
  }

  function accept(raw: string | null, data: Ledger) {
    base = observed = raw;
    accepted = data;
    pending = original = undefined;
    status = null;
    return data;
  }

  /** Also used for the first load and ordinary cross-tab changes. Never writes. */
  function load() {
    observe();
    const data = decode();
    if (!data || observed === undefined) return null;
    if (pending !== undefined) {
      if (observed === pending.text) return accept(observed, data);
      return pause(observed === base ? "write" : "conflict");
    }
    if (typeof base === "string" && accepted && observed !== base && !preservesHistory(accepted, data)) {
      return pause("lost");
    }
    return accept(observed, data);
  }

  /** The preflight does not load a new policy into the middle of a user
   * action. Reading a changed copy requires a new review. */
  function current() {
    if (status) return false;
    if (observe() === base && base !== undefined) return true;
    if (decode()) pause("conflict");
    return false;
  }

  function write() {
    if (pending === undefined || base === undefined) return null;
    const { text, data } = pending;
    // Compare immediately before writing and verify after. An interrupted
    // save remains unconfirmed until a fresh read finds precisely this copy.
    if (observe() === text) return accept(text, data);
    if (observed !== base) {
      if (decode()) pause("conflict");
      return null;
    }
    let failed: RecoveryReason | undefined;
    try { area().setItem(LEDGER_KEY, text); }
    catch (error) { failed = error instanceof Error && error.name === "QuotaExceededError" ? "quota" : "write"; }
    if (observe() === text) return accept(text, data);
    if (!decode()) return null;
    return pause(observed === base ? failed ?? "write" : "conflict");
  }

  function save(state: Ledger) {
    if (base === undefined) return null;
    try {
      const text = JSON.stringify({ state: ledgerSnapshot(state), version: 0 });
      const data = readLedger(text, initial);
      const prior = pending?.data ?? accepted;
      if (prior && !preservesHistory(prior, data)) return pause("invalid");
      pending = { text, data };
    } catch { return pause("invalid"); }
    // A pending wallet response may arrive while storage is paused. Keep
    // its validated ledger for recovery without doing a background retry.
    if (status) return pause(status.reason === "invalid" ? "write" : status.reason);
    return write();
  }

  return {
    get status() { return status; },
    load, current, save,
    retry(issue: RecoveryStatus, action: RecoveryAction) {
      if (status !== issue || !issue) return null;
      if (action === "save") return issue.canRetrySave ? write() : null;
      return load();
    },
    recoveryCopy(issue: RecoveryStatus, which: RecoveryCopy) {
      if (!issue || status !== issue || !issue.copies.includes(which)) return;
      return copy(which);
    },
  };
}
