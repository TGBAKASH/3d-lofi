import {
  advisoryPreview, AGENT_IDS, RECEIPT_SCHEMA, receiptPreview,
  type AgentId, type PolicyDecision, type Proposal,
} from "../../../../packages/policy/src/index.ts";
import type { EvidenceRecord } from "./ledger.ts";

export type AiDestination = { model: string; origin: string };
export type ReceiptDestination = { publisher: string; aggregator: string };
export type ApiStatus = {
  online: boolean;
  ai: AiDestination | null;
  walrus: ReceiptDestination | null;
};
export const offline: ApiStatus = { online: false, ai: null, walrus: null };

function validOrigin(value: unknown, allowLocal = true): value is string {
  if (typeof value !== "string" || !value || value.length > 320) return false;
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === "https:" || (allowLocal && url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
  } catch { return false; }
}

/** Unknown optional providers never disable local review or JSON downloads. */
export function apiStatus(h: unknown): ApiStatus {
  if (!h || typeof h !== "object") return offline;
  const { ok, service, network, ai, walrus } = h as {
    ok?: unknown; service?: unknown; network?: unknown;
    ai?: Record<string, unknown>; walrus?: Record<string, unknown>;
  };
  if (ok !== true || service !== "lofi-citadel-api" || (network !== "mainnet" && network !== "testnet") ||
      (ai?.mode !== "deterministic-local" && ai?.mode !== "external-openai-compatible") ||
      walrus?.receiptSchema !== RECEIPT_SCHEMA || walrus.requiresConfirmation !== true) return offline;
  return {
    online: true,
    ai: ai.configured === true && ai.mode === "external-openai-compatible" &&
      typeof ai.model === "string" && /^[a-zA-Z0-9._:/-]{1,128}$/.test(ai.model) && validOrigin(ai.origin)
      ? { model: ai.model, origin: ai.origin } : null,
    walrus: validOrigin(walrus.publisher) && validOrigin(walrus.aggregator, false)
      ? { publisher: walrus.publisher, aggregator: walrus.aggregator } : null,
  };
}

export async function fetchApiHealth(): Promise<ApiStatus> {
  try {
    const response = await fetch("/api/health", {
      signal: AbortSignal.timeout(3000), cache: "no-store", redirect: "error",
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return offline;
    return apiStatus(await response.json());
  } catch { return offline; }
}

export class SharingStopped extends Error {}
const pending = new Set<string>();

/** Health is asynchronous. Check both the displayed provider and the active
 * view again immediately before POST. Deduplicate across view remounts. */
async function post(path: string, id: string, body: unknown, timeout: number, permitted: (health: ApiStatus) => boolean) {
  const key = path + "/" + id;
  if (pending.has(key)) throw new SharingStopped("An earlier request for this review is still in progress.");
  pending.add(key);
  try {
    const health = await fetchApiHealth();
    if (!health.online || !permitted(health)) {
      throw new SharingStopped("Nothing shared. The review, selection or service changed. Reopen the details to try again.");
    }
    const res = await fetch("/api/" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout), redirect: "error",
    });
    if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw new Error("No API confirmation.");
    return await res.json();
  } finally { pending.delete(key); }
}

export async function syncEvidenceToApi(record: EvidenceRecord, selected: () => boolean) {
  if (record.kind === "handoff") throw new SharingStopped("Wallet requests stay in this browser.");
  const data = await post("evidence", record.id, record, 5000, selected);
  const saved = data?.record;
  if (!saved || saved.id !== record.id || saved.kind !== record.kind || saved.createdAt !== record.createdAt ||
      saved.proposal?.id !== record.proposal.id || saved.decision?.fingerprint !== record.decision.fingerprint ||
      saved.decision?.evaluatedAt !== record.decision.evaluatedAt || saved.decision?.decision !== record.decision.decision) {
    throw new Error("The API did not confirm this record.");
  }
}

export function safeReceiptUrl(url: unknown, blobId: unknown) {
  if (typeof url !== "string" || typeof blobId !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(blobId)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password &&
      !parsed.search && !parsed.hash && parsed.pathname.endsWith("/v1/blobs/" + blobId)
      ? parsed : null;
  } catch { return null; }
}

export async function uploadEvidenceToWalrus(record: EvidenceRecord, destination: ReceiptDestination, selected: () => boolean) {
  if (record.kind === "handoff") throw new SharingStopped("Wallet requests stay in this browser.");
  const { publisher, aggregator } = destination;
  const data = await post("archive/walrus", record.id, {
    evidenceId: record.id, payload: record, confirmPublish: true,
    disclosure: { publisher, aggregator, summary: receiptPreview({ ...record, kind: record.kind }) },
  }, 25_000, health => health.walrus?.publisher === publisher && health.walrus.aggregator === aggregator && selected());
  const link = safeReceiptUrl(data?.aggregatorUrl, data?.blobId);
  if (data?.ok !== true || !link || link.origin !== aggregator) {
    throw new Error("No valid receipt link was confirmed. Check the publisher before trying again.");
  }
  return {
    blobId: data.blobId as string, aggregatorUrl: link.href,
    warning: data.warning ? "Published, but the local API could not save the link." : undefined,
  };
}

export interface ExternalNote { agentId: AgentId; title: string; summary: string; advisory: true }
export async function externalExplanation(
  proposal: Proposal, decision: PolicyDecision, destination: AiDestination, current: () => boolean,
): Promise<ExternalNote[]> {
  const { model, origin } = destination;
  const data = await post("tribunal", proposal.id, {
    proposal, decision, externalAdvisory: true,
    disclosure: { model, origin, summary: advisoryPreview({ proposal, decision }) },
  }, 16_000, health => health.ai?.model === model && health.ai.origin === origin && current());
  const notes = data?.notes;
  if (data?.advisory !== true || data.provider !== "external:" + model || !Array.isArray(notes) ||
      !notes.length || notes.length > AGENT_IDS.length || !notes.every((n: ExternalNote) =>
        n?.advisory === true && AGENT_IDS.includes(n.agentId) &&
        typeof n.title === "string" && n.title.trim() && n.title.length <= 120 &&
        typeof n.summary === "string" && n.summary.trim() && n.summary.length <= 500) ||
      new Set(notes.map(n => n.agentId)).size !== notes.length) {
    throw new Error("No validated commentary was returned. The local result still applies.");
  }
  return notes.map(({agentId,title,summary}) => ({ agentId, title, summary, advisory:true }));
}
