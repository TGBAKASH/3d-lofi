import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  ATTACK_SCENARIOS,
  createDefaultPolicy,
  evaluatePolicy,
  normalizeSuiAddress,
  parseInstruction,
  scenarioContext,
  VERIFIED_TESTNET_DEEPBOOK,
  type PolicyDecision,
  type Proposal,
  type ReplayRecord,
  type SpendRecord,
  type VaultPolicy,
} from "../../../packages/policy/src/index.ts";
import { getAiStatus, requestExternalAdvisory } from "./aiProvider.ts";
import { getEvidence, listEvidence, saveEvidence, type StoredEvidence } from "./archiveStore.ts";
import { storeEvidenceOnWalrus, WALRUS_AGGREGATOR, WALRUS_PUBLISHER } from "./walrus.ts";

const PORT = Number(process.env.CITADEL_API_PORT ?? process.env.PORT ?? 8787);
const HOST = process.env.CITADEL_API_HOST ?? "127.0.0.1";
const MAX_BODY_BYTES = 512 * 1024;

const CITADEL_PACKAGE_ID =
  process.env.CITADEL_PACKAGE_ID ??
  "0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd";
const DEMO_VAULT_ID =
  process.env.CITADEL_VAULT_ID ??
  "0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d";
const SAFE_RECIPIENT = normalizeSuiAddress("0x" + "ab".repeat(32));
const SAFE_PACKAGE = normalizeSuiAddress("0x" + "11".repeat(32));

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    "access-control-allow-origin": process.env.CITADEL_CORS_ORIGIN ?? "http://localhost:5173",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body too large");
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function defaultPolicy(): VaultPolicy {
  return createDefaultPolicy({
    vaultId: "vault-demo",
    owner: normalizeSuiAddress("0x" + "00".repeat(32)),
    allowedRecipients: [SAFE_RECIPIENT],
    allowedPackages: [SAFE_PACKAGE],
  });
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": process.env.CITADEL_CORS_ORIGIN ?? "http://localhost:5173",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const path = url.pathname;

  if (req.method === "GET" && path === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      service: "lofi-citadel-api",
      network: "testnet",
      packageId: CITADEL_PACKAGE_ID,
      vaultId: DEMO_VAULT_ID,
      ai: getAiStatus(),
      walrus: {
        publisher: WALRUS_PUBLISHER,
        aggregator: WALRUS_AGGREGATOR,
      },
      deepbook: VERIFIED_TESTNET_DEEPBOOK,
    });
    return;
  }

  if (req.method === "GET" && path === "/api/evidence") {
    const q = url.searchParams.get("q") ?? undefined;
    const kind = url.searchParams.get("kind") ?? undefined;
    sendJson(res, 200, { records: listEvidence(q, kind) });
    return;
  }

  if (req.method === "GET" && path.startsWith("/api/evidence/")) {
    const id = decodeURIComponent(path.slice("/api/evidence/".length));
    const item = getEvidence(id);
    if (!item) {
      sendJson(res, 404, { error: "Evidence record not found" });
      return;
    }
    sendJson(res, 200, { record: item });
    return;
  }

  if (req.method === "POST" && path === "/api/evidence") {
    const body = await readJsonBody(req);
    if (!body.id || !body.title || !body.proposal || !body.decision) {
      sendJson(res, 400, { error: "Missing required evidence fields (id, title, proposal, decision)" });
      return;
    }
    const record = saveEvidence({
      id: String(body.id),
      kind: (body.kind as StoredEvidence["kind"]) ?? "tribunal",
      createdAt: typeof body.createdAt === "number" ? body.createdAt : Date.now(),
      title: String(body.title).slice(0, 180),
      summary: String(body.summary ?? "").slice(0, 600),
      proposal: body.proposal as Record<string, unknown>,
      decision: body.decision as Record<string, unknown>,
      txDigest: typeof body.txDigest === "string" ? body.txDigest : undefined,
      explorerUrl: typeof body.explorerUrl === "string" ? body.explorerUrl : undefined,
      walrusBlobId: typeof body.walrusBlobId === "string" ? body.walrusBlobId : undefined,
      walrusUrl: typeof body.walrusUrl === "string" ? body.walrusUrl : undefined,
      source: "api",
    });
    sendJson(res, 201, { record });
    return;
  }

  if (req.method === "POST" && path === "/api/propose") {
    const body = await readJsonBody(req);
    const instruction = typeof body.instruction === "string" ? body.instruction : "";
    const policy = (body.policy as VaultPolicy | undefined) ?? defaultPolicy();
    const tamperRecipient =
      typeof body.tamperRecipient === "string" && body.tamperRecipient.trim()
        ? body.tamperRecipient.trim()
        : undefined;
    const parsed = parseInstruction(instruction, {
      vaultId: policy.vaultId,
      safeRecipient: policy.allowedRecipients[0] ?? SAFE_RECIPIENT,
      safePackage: policy.allowedPackages[0] ?? SAFE_PACKAGE,
      tamperRecipient,
    });
    sendJson(res, 200, { parsed, ai: getAiStatus() });
    return;
  }

  if (req.method === "POST" && path === "/api/evaluate") {
    const body = await readJsonBody(req);
    if (!body.proposal || typeof body.proposal !== "object") {
      sendJson(res, 400, { error: "proposal object is required" });
      return;
    }
    const proposal = body.proposal as Proposal;
    const policy = (body.policy as VaultPolicy | undefined) ?? defaultPolicy();
    const spendHistory = (body.spendHistory as SpendRecord[] | undefined) ?? [];
    const replayLog = (body.replayLog as ReplayRecord[] | undefined) ?? [];
    const decision = evaluatePolicy({
      proposal,
      policy,
      spendHistory,
      replayLog,
      now: Date.now(),
    });
    sendJson(res, 200, { decision });
    return;
  }

  if (req.method === "POST" && path === "/api/tribunal") {
    const body = await readJsonBody(req);
    const instruction = typeof body.instruction === "string" ? body.instruction : "";
    const proposal = body.proposal as Proposal | undefined;
    const decision = body.decision as PolicyDecision | undefined;
    if (!proposal || !decision) {
      sendJson(res, 400, { error: "proposal and decision are required" });
      return;
    }
    const advisory = await requestExternalAdvisory({ instruction, proposal, decision });
    sendJson(res, 200, advisory);
    return;
  }

  if (req.method === "GET" && path === "/api/redteam/scenarios") {
    sendJson(res, 200, {
      scenarios: ATTACK_SCENARIOS.map(({ build: _build, ...rest }) => rest),
    });
    return;
  }

  if (req.method === "POST" && path === "/api/redteam/run") {
    const body = await readJsonBody(req);
    const scenarioId = typeof body.scenarioId === "string" ? body.scenarioId : "";
    const policy = (body.policy as VaultPolicy | undefined) ?? defaultPolicy();
    const scenario = ATTACK_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) {
      sendJson(res, 404, { error: "Scenario not found" });
      return;
    }
    const ctx = scenarioContext(policy);
    const built = scenario.build(ctx);
    const decision = evaluatePolicy({
      proposal: built.proposal,
      policy,
      spendHistory: built.spendHistory ?? [],
      replayLog: built.replayLog ?? [],
      now: ctx.now,
    });
    const detected =
      decision.decision === "BLOCKED" && decision.failedRuleIds.includes(scenario.expectedRule as never);
    sendJson(res, 200, { scenarioId, name: scenario.name, detected, decision, proposal: built.proposal });
    return;
  }

  if (req.method === "POST" && path === "/api/archive/walrus") {
    const body = await readJsonBody(req);
    const evidenceId = typeof body.evidenceId === "string" ? body.evidenceId : undefined;
    const payload = body.payload ?? (evidenceId ? getEvidence(evidenceId) : undefined);
    if (!payload) {
      sendJson(res, 400, { error: "payload or valid evidenceId is required" });
      return;
    }
    const result = await storeEvidenceOnWalrus(payload, 1);
    if (result.ok && evidenceId) {
      const existing = getEvidence(evidenceId);
      if (existing) {
        saveEvidence({
          ...existing,
          walrusBlobId: result.blobId,
          walrusUrl: result.aggregatorUrl,
        });
      }
    }
    sendJson(res, result.ok ? 200 : 502, result);
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    const msg = err instanceof Error ? err.message : "Internal server error";
    sendJson(res, msg === "Request body too large" ? 413 : 500, { error: msg });
  });
});

server.listen(PORT, HOST, () => {
  const ai = getAiStatus();
  console.log(
    `[citadel-api] listening on http://${HOST}:${PORT} | ai=${ai.mode}${ai.model ? `:${ai.model}` : ""} | package=${CITADEL_PACKAGE_ID}`,
  );
});
