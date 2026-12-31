import type { EvidenceRecord } from "./ledger.ts";

export const recordKind = {
  attack: "Policy example", tribunal: "Local review", proposal: "Simulation", execution: "Wallet transfer", handoff: "Wallet request",
} satisfies Record<EvidenceRecord["kind"],string>;

export type PageTurn = "newer" | "older" | "open";
export type RecordFilter = EvidenceRecord["kind"] | "all" | "blocked";

export function ledgerPosition(evidence: EvidenceRecord[], selected: string | null, events: boolean,
  filtered = false, unavailable = false) {
  const index = selected === null ? 0 : evidence.findIndex(item => item.id === selected);
  const missing = index < 0;
  return {
    events, missing, index, count: evidence.length, filtered, unavailable,
    open: selected !== null && !missing && !events,
    record: events || missing ? undefined : evidence[index],
    newer: !events && index > 0 ? evidence[index - 1] : undefined,
    older: !events && !missing ? evidence[index + 1] : undefined,
  };
}

export function archiveCommand(position: ReturnType<typeof ledgerPosition>, turn: PageTurn) {
  if (position.events || position.missing) return { kind:"list" } as const;
  if (!position.record && position.filtered) return {kind:"clear"} as const;
  if (!position.record && position.unavailable) return {kind:"recovery"} as const;
  if (!position.record) return { kind:"review" } as const;
  const target = turn === "open" ? position.record : position[turn];
  if (target) return { kind:"record", id:target.id } as const;
  return { kind:"none" } as const;
}

export function searchRecords(evidence: EvidenceRecord[], filter: RecordFilter, query: string) {
  const q = query.trim().toLowerCase();
  if (filter === "all" && !q) return evidence;
  return evidence.filter(e => {
    if (filter === "blocked" && e.decision.decision !== "BLOCKED") return false;
    if (filter !== "all" && filter !== "blocked" && e.kind !== filter) return false;
    if (!q) return true;
    return [
      e.title, e.summary, e.id, e.txDigest, e.expectedDigest, e.nodeRead?.checkpoint,
      e.proposal.agentId, e.decision.fingerprint, e.proposal.declared.recipient,
      recordKind[e.kind], e.decision.decision, ...e.decision.failedRuleIds, ...e.decision.passedRuleIds,
      ...e.proposal.intent.commands.map(c => c.kind === "transfer" ? c.to : c.packageId),
    ].some(s => s?.toLowerCase().includes(q));
  });
}
