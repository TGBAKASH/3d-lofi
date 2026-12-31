import { isValidTransactionDigest } from "@mysten/sui/utils";
import { DAY, intentFingerprint, isExecutable, type SpendRecord } from "../../../../packages/policy/src/index.ts";
import type { Ledger } from "./ledger.ts";

type History = Pick<Ledger, "spendHistory" | "replayLog" | "evidence">;

export interface ActivityGroup {
  proposalId: string;
  at: number;
  expiresAt: number;
  amount: bigint;
  legs: bigint[];
  evidenceId?: string;
}

type Activity =
  | { status: "unavailable" | "clock" | "empty" }
  | { status: "active"; total: bigint; groups: ActivityGroup[]; next: { at: number; amount: bigint } };

const groupKey = (at: number, proposalId: string) => at + ":" + proposalId;

// A repeat key is ambiguous, even if the two records appear identical.
function uniqueBy<T>(rows: T[], keyOf: (row: T) => string | undefined) {
  const index = new Map<string, T | undefined>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key !== undefined) index.set(key, index.has(key) ? undefined : row);
  }
  return index;
}

/** A spend has no digest. Only link an exact, one-to-one match across all
 * three local records. Older ledgers may lack the digest in the replay log. */
function archiveLookup({ evidence, replayLog }: History) {
  const executions = uniqueBy(evidence.filter(e => e.kind === "execution"), e => groupKey(e.createdAt, e.proposal.id));
  const ids = uniqueBy(evidence, e => e.id);
  const digests = uniqueBy(evidence, e => e.txDigest);
  const replays = uniqueBy(replayLog, r => groupKey(r.at, r.proposalId));
  const replayDigests = uniqueBy(replayLog, r => r.txDigest);
  return (key: string, spends: SpendRecord[]) => {
    const entry = executions.get(key);
    const replay = replays.get(key);
    if (!entry || !replay || ids.get(entry.id) !== entry) return;
    const { txDigest, proposal, decision } = entry;
    if (!txDigest || txDigest.length < 32 || txDigest.length > 44 || !isValidTransactionDigest(txDigest) ||
        digests.get(txDigest) !== entry || replayDigests.get(txDigest) !== replay ||
        replay.nonce !== proposal.nonce || replay.fingerprint !== decision.fingerprint ||
        !isExecutable(decision) || (proposal.simulation && proposal.simulation.status !== "success") ||
        decision.evaluatedAt > entry.createdAt || proposal.createdAt > entry.createdAt) return;
    // Compare individual commands, including non-SUI legs, before associating
    // an archive entry. Equal totals alone don't identify the same payment.
    const legs = proposal.intent.commands.filter(c => c.kind === "transfer");
    if (legs.length !== spends.length || legs.some((c, i) =>
      c.asset !== spends[i]!.asset || c.amount !== spends[i]!.amount)) return;
    if (intentFingerprint(proposal) === decision.fingerprint) return entry.id;
  };
}

/** Build once per local history change. Amounts and times always come from
 * spendHistory, which can outlive the 120 most recent archive records. */
export function createActivityReader(history: History | null): (now: number) => Activity {
  if (!history) return () => ({ status: "unavailable" });
  const lookup = archiveLookup(history);
  const grouped = new Map<string, SpendRecord[]>();
  let latest = -Infinity;
  for (const spend of history.spendHistory) {
    latest = Math.max(latest, spend.at);
    const key = groupKey(spend.at, spend.proposalId);
    const group = grouped.get(key);
    if (group) group.push(spend);
    else grouped.set(key, [spend]);
  }
  for (const replay of history.replayLog) latest = Math.max(latest, replay.at);

  const all: ActivityGroup[] = [];
  for (const [key, spends] of grouped) {
    const legs = spends.filter(s => s.asset === "SUI").map(s => BigInt(s.amount));
    if (!legs.length) continue;
    const { at, proposalId } = spends[0]!;
    all.push({
      at, proposalId, expiresAt: at + DAY, legs,
      amount: legs.reduce((a, b) => a + b, 0n), evidenceId: lookup(key, spends),
    });
  }
  all.sort((a, b) => a.at - b.at);

  // The same snapshot is valid up to (but excluding) the next expiry.
  // Recompute on clock rollback, which may bring an older spend back in.
  let snapshot: Activity | undefined;
  let since = 0;
  let until = 0;
  return now => {
    if (latest > now) return { status: "clock" };
    if (snapshot && since <= now && now < until) return snapshot;
    since = now;
    const groups = all.filter(g => g.at <= now && g.at > now - DAY);
    const first = groups[0];
    until = first?.expiresAt ?? Infinity;
    if (!first) return snapshot = { status: "empty" };
    const next = { at: first.expiresAt, amount: 0n };
    let total = 0n;
    for (const group of groups) {
      total += group.amount;
      if (group.expiresAt === next.at) next.amount += group.amount;
    }
    return snapshot = { status: "active", total, groups, next };
  };
}

export function activityPage(groups: ActivityGroup[], requested: number) {
  const size = 5;
  const pages = Math.max(1, Math.ceil(groups.length / size));
  const page = Math.min(pages, Math.max(1, requested));
  const start = (page - 1) * size;
  return { page, pages, start, rows: groups.slice(start, start + size) };
}
