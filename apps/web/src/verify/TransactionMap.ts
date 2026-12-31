import { buildPtbGraph } from "../../../../packages/policy/src/ptbGraph.ts";
import type { PtbEffects, PtbGraph, PtbNode, PtbReport } from "../../../../packages/policy/src/ptbTypes.ts";
import { formatAmount } from "../../../../packages/policy/src/amounts.ts";

export type GraphFilter = "all" | "path" | "objects" | "effects" | "flagged";
export interface GraphPoint {
  id: string;
  entries: PtbNode[];
  title: string;
  kind: PtbNode["kind"];
  flagged: boolean;
  /** Coordinates are on a five-column, three-row inspection table. */
  column: number;
  row: number;
}
export interface GraphMap {
  filter: GraphFilter;
  points: GraphPoint[];
  links: { from: string; to: string; count: number }[];
  members: PtbNode[];
  total: number;
}
export interface GraphSource {
  graph: PtbGraph;
  effects?: PtbEffects;
  report: PtbReport;
}

export function graphSource(report: PtbReport, effects?: PtbEffects | null): GraphSource {
  const matching = effects && report.digest && effects.digest === report.digest ? effects : undefined;
  return { graph: buildPtbGraph(report, matching), report, effects: matching };
}

export function graphFilter(n: PtbNode, filter: GraphFilter) {
  switch (filter) {
    case "path": return ["sender", "gas", "command", "recipient"].includes(n.kind);
    case "objects": return ["gas", "object", "shared", "input", "package"].includes(n.kind);
    case "effects": return n.kind === "effect" || n.kind === "balance";
    case "flagged": return n.flagged;
    case "all": return true;
  }
}

export const shortId = (s: string) => s.length < 17 ? s : s.slice(0, 6) + "…" + s.slice(-5);
export const units = (amount: string) => formatAmount(amount, "SUI") + " SUI";
const indexOf = (n: PtbNode) => Number(n.id.split(":")[1]);
const groups: Record<string, string> = {
  sender: "Senders", gas: "Gas", object: "Objects", input: "Inputs", package: "Packages",
  command: "Commands", shared: "Shared", recipient: "Recipients", effect: "Changes", balance: "Balances",
};

/** Pick the most actionable evidence. A failed effects check flags the
 * whole set, so an unexpected owner takes priority over the first gas row. */
export function defaultItem(members: PtbNode[]) {
  return members.find(n => n.id.startsWith("unexpected-account:") || n.id.startsWith("parent:")) ??
    members.find(n => n.flagged && n.kind === "command") ??
    members.find(n => n.flagged && n.label === "Unexpected object") ??
    members.find(n => n.flagged) ??
    members.find(n => n.label === "TransferObjects") ?? members[0];
}

const nativeAmount = (report: PtbReport, n: PtbNode) => {
  const input = report.inputs[indexOf(n)], command = report.commands[0];
  return n.kind === "input" && input?.valueType === "u64" && command?.kind === "SplitCoins" &&
    command.arguments[0]?.source === "gas" && command.arguments.slice(1).some(a => a.source === n.id)
    ? input.value : undefined;
};

// Keep a short exact value for very small amounts. Longer values stay in the
// detail view without scientific notation or rounded marker text.
function compactAmount(amount: string) {
  const exact = units(amount);
  return exact.length <= 14 ? exact : /^-?\d{1,6}$/.test(amount) ? amount + " MIST" : undefined;
}

/** Compact text is for reading the diagram. The record panel and list retain
 * full addresses, versions, digests and values without rounding. */
export function graphSummary(source: GraphSource, n: PtbNode) {
  const { report, effects } = source, i = indexOf(n);
  if (n.kind === "command") {
    const command = report.commands[i];
    const transfer = report.transfers.find(t => t.index === i);
    if (transfer?.amount && transfer.recipient && transfer.asset === "SUI") {
      return "Send " + units(transfer.amount) + " to " + shortId(transfer.recipient) + ".";
    }
    if (command?.kind === "SplitCoins" && command.arguments[0]?.source === "gas" && command.arguments.length === 2) {
      const input = command.arguments[1]!.source;
      const value = input.startsWith("input:") ? report.inputs[Number(input.slice(6))] : undefined;
      if (value?.valueType === "u64" && value.value) return "Split " + units(value.value) + " from the gas coin.";
    }
  }
  if (n.kind === "gas" && report.gasBudget && report.gasOwner) {
    return "Budget " + units(report.gasBudget) + " · Owner " + shortId(report.gasOwner) +
      (effects?.fee ? " · Net fee " + units(effects.fee) : "");
  }
  if (n.kind === "input") {
    const amount = nativeAmount(report, n);
    if (amount) return units(amount) + " · " + amount + " MIST";
  }
  if (n.kind === "balance") {
    const b = effects?.balances[i];
    if (b?.coinType === "0x2::sui::SUI") return shortId(b.address) + " · " +
      (/^[1-9]/.test(b.amount) ? "+" : "") + units(b.amount);
  }
  if (n.kind === "effect") {
    const o = effects?.objects[i];
    if (o) {
      const fields = [shortId(o.objectId), o.operation === "None" ?
        o.inputVersion && o.outputVersion ? "v" + o.inputVersion + " → v" + o.outputVersion : "ID retained" : o.operation];
      if (o.outputOwnerKind) fields.push(o.outputOwnerKind + (o.outputOwner ? " " + shortId(o.outputOwner) : ""));
      return fields.join(" · ");
    }
  }
  return n.detail.replace(/0x[a-f0-9]{64}/g, shortId);
}

export function pointTitle(source: GraphSource, n: PtbNode) {
  if (n.kind === "command") {
    const cmd = source.report.commands[indexOf(n)];
    if (cmd?.kind === "MoveCall") return "Move call";
    if (cmd?.kind === "TransferObjects") return "Transfer";
    if (cmd?.kind === "SplitCoins") return "Split coin";
    if (cmd?.kind === "MergeCoins") return "Merge coins";
    if (cmd?.kind === "MakeMoveVec") return "Move vector";
  }
  if (n.kind === "balance") {
    const b = source.effects?.balances[indexOf(n)];
    if (b && b.coinType === "0x2::sui::SUI") {
      const value = compactAmount(b.amount);
      if (value) return /^[1-9]/.test(b.amount) ? "+" + value : value;
    }
    return "Balance";
  }
  if (n.kind === "effect") {
    const obj = source.effects?.objects[indexOf(n)], role = obj?.role;
    if (obj?.role === "payment") return obj.type === "0x2::coin::Coin<0x2::sui::SUI>" ? "New coin" : "New object";
    return role === "gas" ? "Gas update" :
      role === "merged" ? "Merged coin" : "Extra object";
  }
  if (n.kind === "input") {
    const amount = nativeAmount(source.report, n);
    if (amount) return compactAmount(amount) ?? n.label;
  }
  if (n.kind === "shared") return "Shared";
  if (n.kind === "object" && !n.id.startsWith("gas:")) return n.label === "Receiving object" ? "Receiving" : "Object";
  if (n.id.startsWith("unexpected-account:")) return "Unexpected";
  return n.label === "Balance withdrawal" ? "Withdrawal" : n.label;
}

/** Keep the normal payment on a single sightline. Other PTBs and filtered
 * subsets use the same grid, ordered by function. Collapsed points preserve
 * every original member, including flagged records and all exact edges. */
function positions(points: GraphPoint[], source: GraphSource, filter: GraphFilter) {
  const reserved: Record<string, [number, number]> = {
    sender: [-2, 0], gas: [-1, 0], "gas:0": [-1, 1],
    "input:0": [0, -1], "input:1": [1, -1], "command:0": [0, 0], "command:1": [1, 0],
    "recipient:1": [2, 0],
  };
  const standard = source.report.commands[0]?.kind === "SplitCoins" &&
    source.report.commands[1]?.kind === "TransferObjects" && filter === "all";
  // Keep extra commands and their dependencies together, away from gas
  // inputs. When three branches meet, move the ordinary recipient one row up.
  if (standard && source.report.commands.length > 2) {
    reserved["command:2"] = [1, 1];
    reserved["package:0"] = [2, 1];
    const shared = points.find(p => p.kind === "shared");
    const extra = points.find(p => p.kind === "input" && indexOf(p.entries[0]!) > 1);
    if (shared) reserved[shared.entries[0]!.id] = [0, 1];
    if (extra) {
      if (shared) reserved["recipient:1"] = [2, -1];
      reserved[extra.entries[0]!.id] = shared ? [2, 0] : [0, 1];
    }
  }
  const taken = new Set<string>();
  const waiting: GraphPoint[] = [];
  const assign = (p: GraphPoint, x: number, y: number) => {
    const key = x + "," + y;
    if (taken.has(key)) return false;
    taken.add(key);
    p.column = x;
    p.row = y;
    return true;
  };
  for (const p of points) {
    const n = p.entries[0]!;
    const fixed = standard && reserved[n.id];
    if (fixed && assign(p, ...fixed)) continue;
    if (standard && n.kind === "balance") {
      const change = source.effects?.balances[indexOf(n)];
      if (assign(p, change?.address === source.report.sender ? -2 : 2, -1)) continue;
    }
    if (standard && n.kind === "effect") {
      const obj = source.effects?.objects[indexOf(n)];
      if (obj && (obj.role === "gas" || obj.role === "payment") && assign(p, obj.role === "gas" ? -2 : 1, 1)) continue;
    }
    waiting.push(p);
  }
  if (!standard) {
    const count = waiting.length, rows = Math.ceil(count / 5);
    const columns = Math.ceil(count / Math.max(1, rows));
    const ordered = ["sender", "gas", "object", "input", "shared", "package", "command", "recipient", "effect", "balance"];
    waiting.sort((a, b) => ordered.indexOf(a.kind) - ordered.indexOf(b.kind));
    for (const [i, point] of waiting.entries()) {
      const row = Math.floor(i / columns);
      const length = Math.min(columns, count - row * columns);
      assign(point, (i % columns - (length - 1) / 2) * (length > 1 ? Math.min(1.5, 4 / (length - 1)) : 1),
        (row - (rows - 1) / 2) * (rows === 2 ? 1.45 : 1));
    }
    return;
  }
  const free = [0, 1, -1].flatMap(y => [0, -1, 1, -2, 2].map(x => [x, y] as const));
  for (const p of waiting) {
    for (const [x, y] of free) if (assign(p, x, y)) break;
  }
}

/** The number of pickable 3D markers is capped independently of PTB size.
 * Grouping is a display transform and does not remove underlying records. */
export function makeGraphMap(source: GraphSource, filter: GraphFilter): GraphMap {
  const members = source.graph.nodes.filter(n => graphFilter(n, filter));
  const points: GraphPoint[] = [];
  const owners = new Map<string, string>();
  const grouped = members.length > 15;
  const buckets = new Map<string, PtbNode[]>();
  for (const n of members) {
    // Keep the two decisive commands, the actual requested address and amount
    // legible even in a large graph. At most ten kinds and four exceptions.
    const separate = ["command:0", "command:1", "input:0", "input:1"].includes(n.id);
    const key = grouped && !separate ? "group:" + n.kind : n.id;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(n);
    else buckets.set(key, [n]);
  }
  for (const [id, entries] of buckets) {
    const n = entries[0]!;
    const title = entries.length === 1 ? pointTitle(source, n) : groups[n.kind] + " ×" + entries.length;
    points.push({ id, entries, title, kind: n.kind, flagged: entries.some(item => item.flagged), column: 0, row: 0 });
    for (const item of entries) owners.set(item.id, id);
  }
  positions(points, source, filter);
  const links = new Map<string, GraphMap["links"][number]>();
  for (const edge of source.graph.edges) {
    const from = owners.get(edge.from), to = owners.get(edge.to);
    if (!from || !to || from === to) continue;
    const key = from + "/" + to;
    const existing = links.get(key);
    if (existing) existing.count++;
    else links.set(key, { from, to, count: 1 });
  }
  return { filter, points, members, links: Array.from(links.values()), total: source.graph.nodes.length };
}

export function describeNode(source: GraphSource, n: PtbNode) {
  const fields: [string, string][] = [];
  const add = (label: string, value?: string | number | null) => {
    if (value !== null && value !== undefined) fields.push([label, String(value)]);
  };
  const i = indexOf(n);
  const { report, effects } = source;
  if (n.kind === "gas") {
    add("Gas owner", report.gasOwner);
    add("Budget · MIST", report.gasBudget);
    add("Price · MIST", report.gasPrice);
    add("Selected coins", report.gasPayments.length);
    add("Net fee · MIST", effects?.fee);
    add("Computation · MIST", effects?.gas?.computationCost);
    add("Storage · MIST", effects?.gas?.storageCost);
    add("Rebate · MIST", effects?.gas?.storageRebate);
    add("Non-refundable · MIST", effects?.gas?.nonRefundableStorageFee);
  } else if (n.id.startsWith("gas:")) {
    const item = report.gasPayments[i];
    add("Object ID", item?.objectId); add("Version", item?.version); add("Digest", item?.digest);
  } else if (n.id.startsWith("input:")) {
    const item = report.inputs[i];
    add("Input", i); add("Kind", item?.kind);
    add("Object ID", item?.objectId); add("Version", item?.version); add("Digest", item?.digest);
    add("Access", item?.access); add("Initial version", item?.initialSharedVersion);
    add("Bytes", item?.bytes); add("Type", item?.valueType); add("Value", item?.value);
    if (item?.withdrawal) for (const [key, value] of Object.entries(item.withdrawal)) add(key, value);
  } else if (n.kind === "command") {
    const command = report.commands[i];
    add("Command index", i); add("Operation", command?.kind);
    const call = report.moveCalls.find(c => c.index === i);
    add("Move target", call?.target);
    if (command?.typeArguments.length) add("Type arguments", command.typeArguments.join(", "));
    if (command?.packages.length) add("Packages", command.packages.join(", "));
    if (command?.arguments.length) add("Arguments", command.arguments.map(a =>
      a.role + " → " + a.source + (a.result === null ? "" : " · output " + a.result)).join(" / "));
    add("Modules", command?.moduleCount);
    const transfer = report.transfers.find(t => t.index === i);
    if (transfer) {
      add("Recipient", transfer.recipient ?? "Unresolved");
      add("Native SUI · MIST", transfer.amount ?? "Unresolved");
    }
  } else if (n.kind === "effect") {
    const item = effects?.objects[i];
    add("Object ID", item?.objectId); add("Type", item?.type); add("Operation", item?.operation);
    add("Prior owner", item?.inputOwner); add("New owner", item?.outputOwner);
    add("Input ownership", item?.inputOwnerKind); add("Output ownership", item?.outputOwnerKind);
    add("Prior version", item?.inputVersion); add("New version", item?.outputVersion);
    add("Prior digest", item?.inputDigest); add("New digest", item?.outputDigest);
  } else if (n.kind === "balance") {
    const b = effects?.balances[i];
    add("Account", b?.address); add("Asset", b?.coinType); add("Base units", b?.amount);
  } else if (n.kind === "sender" || n.kind === "recipient") {
    add("Address", n.detail);
    const rows = effects?.balances.filter(item => item.address === n.detail && item.coinType === "0x2::sui::SUI");
    if (rows && rows.length > 1) add("SUI change · MIST", "Ambiguous · " + rows.length + " records");
    else add("SUI change · MIST", rows?.[0]?.amount);
  } else add("Identifier", n.detail);
  const findings = report.issues.filter(issue => issue.node === n.id);
  if (n.flagged && (n.kind === "effect" || n.kind === "balance" || n.id.startsWith("unexpected-account:") ||
      n.id.startsWith("parent:"))) {
    findings.push(...(effects?.issues ?? []));
  }
  add("PTB digest", report.digest);
  add("Bytes in transaction", report.byteLength);
  add("Expiration", report.expiration?.kind);
  add("Maximum epoch", report.expiration?.maxEpoch);
  if (effects && (n.kind === "effect" || n.kind === "balance")) {
    add("Observation", effects.phase);
    add("Result", effects.status);
    add("Checkpoint", effects.checkpoint);
    add("Epoch", effects.epoch);
  }
  const names = new Map(source.graph.nodes.map(item => [item.id, item.label]));
  const related = source.graph.edges.filter(e => e.from === n.id || e.to === n.id).map(e => {
    const incoming = e.to === n.id, id = incoming ? e.from : e.to;
    return { id, incoming, title: names.get(id)!, label: e.label };
  });
  return { fields, findings, related };
}

export function graphCoords(point: GraphPoint, portrait: boolean): [number, number, number] {
  return portrait ? [point.row * 2.55, 0, point.column * 2.45] : [point.column * 2.62, 0, point.row * 2.95];
}
