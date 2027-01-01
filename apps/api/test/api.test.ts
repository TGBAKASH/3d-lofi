import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  advisoryPreview, createDefaultPolicy, evaluatePolicy, normalizeSuiAddress, receiptPreview, type Proposal,
} from "../../../packages/policy/src/index.ts";
import { MAX_BODY_BYTES } from "../src/http.ts";
import { createCitadelServer } from "../src/server.ts";

const now = 1_800_000_000_000;
const recipient = normalizeSuiAddress("0x" + "ab".repeat(32));
const policy = createDefaultPolicy({
  vaultId: "vault-demo", owner: normalizeSuiAddress("0x0"), allowedRecipients: [recipient],
  allowedPackages: [normalizeSuiAddress("0x11")],
});
const proposal: Proposal = {
  id: "local-transfer", nonce: "local-only", vaultId: policy.vaultId, agentId: "GLACIER", createdAt: now,
  intent: { action: "transfer", commands: [{ kind: "transfer", asset: "SUI", to: recipient, amount: "250000000" }] },
  declared: { action: "transfer", recipient, asset: "SUI", amount: "250000000" },
};
const decision = evaluatePolicy({ proposal, policy, now, spendHistory: [], replayLog: [] });
const record = {
  id: "ev-example", kind: "tribunal", title: "Example review", summary: "Kept in this archive",
  proposal, decision, createdAt: now,
};
const blobId = "A".repeat(43);
const created = () => Response.json({ newlyCreated: { blobObject: { blobId } } });
const mockAiEnv = {
  CITADEL_AI_BASE_URL: "https://advisory.example/v1",
  CITADEL_AI_API_KEY: "test-fixture-only",
  CITADEL_AI_MODEL: "sample-model",
};

async function start(t: TestContext, outbound?: typeof fetch, env: NodeJS.ProcessEnv = {}, timeoutMs = 2000) {
  const dir = mkdtempSync(join(tmpdir(), "citadel-api-"));
  const file = join(dir, "archive.json");
  const calls: { url: string; init: RequestInit }[] = [];
  const server = createCitadelServer({
    archiveFile: file, env, timeoutMs,
    fetcher: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (!outbound) throw new Error("No provider configured in this test.");
      return outbound(url, init);
    },
  });
  t.after(async () => {
    if (server.listening) {
      server.close();
      await once(server, "close");
    }
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const base = "http://127.0.0.1:" + addr.port + "/api/";
  async function ask(path: string, status: number, init?: RequestInit) {
    const res = await fetch(base + path, { signal: AbortSignal.timeout(5000), ...init });
    const raw = await res.text();
    assert.equal(res.status, status, path + " returned " + res.status + ", expected " + status);
    if (!raw) return {};
    const data = JSON.parse(raw);
    assert.equal(res.headers.get("cache-control"), "no-store");
    if (status >= 400) {
      assert.equal(data.ok, false);
      assert.equal(typeof data.error, "string");
      assert.ok(!raw.includes(dir));
      assert.ok(!raw.includes(mockAiEnv.CITADEL_AI_API_KEY));
    }
    return data;
  }
  function post(path: string, body: unknown, status = 200) {
    return ask(path, status, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }
  return { base, dir, file, calls, ask, post };
}

test("health identifies Citadel, redacts private provider details and never writes an archive", async (t) => {
  const api = await start(t, undefined, { ...mockAiEnv, WALRUS_PUBLISHER_URL: "https://test.example/private-path" });
  const health = await api.ask("health", 200);
  assert.equal(health.service, "lofi-citadel-api");
  assert.equal(health.network, "mainnet");
  assert.equal(health.ai.configured, true);
  assert.equal(health.ai.origin, "https://advisory.example");
  assert(!JSON.stringify(health.ai).includes("/v1"));
  assert.equal(health.walrus.requiresConfirmation, true);
  assert.equal(health.walrus.publisher, "https://test.example");
  assert.ok(!JSON.stringify(health).includes(mockAiEnv.CITADEL_AI_API_KEY));
  assert.deepEqual((await api.ask("evidence", 200)).records, []);
  assert.equal(existsSync(api.file), false);
  assert.equal(api.calls.length, 0);
});

test("HTTP routing, cross-origin policy and preflight return accurate statuses", async (t) => {
  const { ask, base } = await start(t);
  await ask("missing", 404);
  await ask("evaluate", 405);
  await ask("evidence/not-found", 404);
  await ask("evidence/%xx", 400);
  await ask("evidence?kind=not-a-kind", 400);
  await ask("health", 403, { headers: { origin: "https://other.example" } });
  const origin = "http://127.0.0.1:5173";
  const res = await fetch(base + "evidence", { method: "OPTIONS", headers: { origin } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), origin);
  assert.equal(await res.text(), "");
});

test("body must be a bounded object encoded as UTF-8 JSON", async (t) => {
  const { ask } = await start(t);
  const options = { method: "POST", headers: { "content-type": "application/json; charset=utf-8" } };
  await ask("propose", 415, { method: "POST", body: "{}" });
  for (const body of ["", "{", "null", "false", "[]", new Uint8Array([123, 255, 125])]) {
    await ask("propose", 400, { ...options, body });
  }
  await ask("propose", 413, { ...options, body: " ".repeat(MAX_BODY_BYTES + 1) });
});

test("chunked bodies over the byte limit still receive a JSON 413", async (t) => {
  const { base } = await start(t);
  const req = httpRequest(base + "propose", { method: "POST", headers: { "content-type": "application/json" } });
  const response = once(req, "response");
  req.write(" ".repeat(MAX_BODY_BYTES));
  req.end("x");
  const [res] = await response;
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  assert.equal(res.statusCode, 413);
  assert.equal(JSON.parse(Buffer.concat(chunks).toString()).ok, false);
});

test("proposals preserve guardian choice and evaluation stays a local input report", async (t) => {
  const { post, calls } = await start(t);
  const { parsed } = await post("propose", {
    instruction: "Send 0.25 SUI to the approved treasury address", agentId: "SENTINEL", policy,
  });
  assert.equal(parsed.kind, "transfer");
  assert.equal(parsed.proposal.agentId, "SENTINEL");
  const result = await post("evaluate", { proposal: parsed.proposal, policy, spendHistory: [], replayLog: [] });
  assert.equal(result.decision.decision, decision.decision);
  assert.equal(result.basis, "client-input");
  assert.equal(result.authorizesExecution, false);
  assert.equal(calls.length, 0);
});

test("an explicitly empty allowlist never falls back to a sample address or package", async (t) => {
  const { post } = await start(t);
  for (const [instruction, custom] of [
    ["Send 0.25 SUI to treasury", { allowedRecipients: [] }],
    ["Swap up to 0.5 SUI for USDC", { allowedPackages: [] }],
  ] as const) {
    const { parsed } = await post("propose", { instruction, policy: { ...policy, ...custom } });
    assert.equal(parsed.kind, "ambiguous");
    assert.deepEqual(parsed.proposal.intent.commands, []);
  }
  const { parsed } = await post("propose", { instruction: "Send 0.25 SUI to treasury" });
  assert.equal(parsed.kind, "ambiguous");
  assert.deepEqual(parsed.proposal.intent.commands, []);
});

test("reject malformed policies, history, proposal commands and simulation values", async (t) => {
  const { post } = await start(t);
  await post("propose", { instruction: "   " }, 400);
  await post("propose", { instruction: "a".repeat(2049) }, 400);
  await post("propose", { instruction: "a", agentId: "UNKNOWN" }, 400);
  for (const body of [
    { proposal: null },
    { proposal: { ...proposal, intent: { action: "transfer", commands: [null] } } },
    { proposal: { ...proposal, nonce: "" } },
    { proposal: { ...proposal, simulation: { status: "maybe", messages: [] } } },
    { proposal: { ...proposal, simulation: { status: "success", messages: [], gasUsed: "1.3" } } },
    { proposal: { ...proposal, declared: { recipient: "0xBAD-" } } },
    { proposal, policy: { ...policy, paused: "false" } },
    { proposal, policy: { ...policy, maxPerTx: { SUI: "18446744073709551616" } } },
    { proposal, policy: { ...policy, agents: [policy.agents[0], policy.agents[0]] } },
    { proposal, policy: { ...policy, allowedRecipients: null } },
    { proposal, spendHistory: [{ at: now, amount: "0.1", asset: "SUI", proposalId: "p" }] },
    { proposal, replayLog: [{ nonce: "x", at: -1, proposalId: "p", fingerprint: "f" }] },
    { proposal, replayLog: {} },
  ]) await post("evaluate", body, 400);
});

test("validated evidence can be looked up and retried without overwriting an existing review", async (t) => {
  const api = await start(t);
  const saved = await api.post("evidence", {
    ...record, onChainVault: recipient, explorerUrl: "unrelated", walrusBlobId: blobId, proposal: { ...proposal, opaque: "omit" },
  }, 201);
  assert.equal(saved.record.id, record.id);
  assert.equal(saved.record.onChainVault, recipient);
  assert.equal(saved.record.explorerUrl, undefined);
  assert.equal(saved.record.walrusBlobId, undefined);
  assert.equal(saved.record.proposal.opaque, undefined);
  assert.deepEqual((await api.ask("evidence/" + record.id, 200)).record, saved.record);
  assert.equal((await api.ask("evidence?kind=tribunal&q=EXAMPLE", 200)).records.length, 1);
  assert.equal((await api.ask("evidence?kind=execution", 200)).records.length, 0);
  const before = readFileSync(api.file);
  await api.post("evidence", saved.record);
  await api.post("evidence", { ...saved.record, title: "Different review" }, 409);
  assert.deepEqual(readFileSync(api.file), before);
  assert.deepEqual(readdirSync(api.dir), ["archive.json"]);
});

test("reject invalid evidence before writing to disk", async (t) => {
  const { post, file } = await start(t);
  for (const fields of [
    { id: 5 }, { title: "" }, { kind: "execution" }, { createdAt: -1 },
    { decision: { ...decision, fingerprint: "other-intent" } },
    { decision: { ...decision, failedRuleIds: ["UNKNOWN_RULE"] } },
    { decision: { ...decision, ruleResults: [] } },
    { decision: { ...decision, passedRuleIds: [] } },
    { decision: { ...decision, decision: "ALLOWED" } },
    { decision: { ...decision, riskScore: 101 } },
  ]) await post("evidence", { ...record, ...fields }, 400);
  assert.equal(existsSync(file), false);
});

test("local approval and blocked decisions round-trip with the correct rule summaries", async (t) => {
  const api = await start(t);
  const localPolicy = { ...policy, requireSimulation: false };
  for (const [index, outcome] of ["ALLOWED", "NEEDS_HUMAN_APPROVAL", "BLOCKED", "INSUFFICIENT_INFORMATION"].entries()) {
    const amount = ["0.25", "0.5", "4"][index];
    const instruction = amount ? "Send " + amount + " SUI to " + recipient : "Send funds";
    const { parsed } = await api.post("propose", { instruction, policy: localPolicy });
    const result = await api.post("evaluate", { proposal: parsed.proposal, policy: localPolicy });
    assert.equal(result.decision.decision, outcome);
    const entry = { ...record, id: "review-" + index, proposal: parsed.proposal, decision: result.decision };
    const saved = await api.post("evidence", entry, 201);
    assert.deepEqual(saved.record.decision, result.decision);
    assert.deepEqual(saved.record.proposal, parsed.proposal);
  }
  assert.equal(api.calls.length, 0);
});

test("dry-run fields retain signed base units without storing raw SDK data", async (t) => {
  const api = await start(t);
  const simulation = {
    status: "success", messages: ["Test fixture"], gasUsed: "-10",
    gasSummary: { computation: "5", storage: "2", rebate: "17" },
    balanceChanges: [{ coinType: "0x2::sui::SUI", amount: "-250000000", owner: recipient }],
    effects: { SUI: { out: "250000000" } },
  };
  const withSimulation = { ...proposal, simulation: { ...simulation, raw: { opaque: true } } };
  const { decision: reviewed } = await api.post("evaluate", { proposal: withSimulation, policy });
  const saved = await api.post("evidence", { ...record, proposal: withSimulation, decision: reviewed }, 201);
  assert.deepEqual(saved.record.proposal.simulation, simulation);
});

test("concurrent saves retain distinct records without leftover temporary files", async (t) => {
  const api = await start(t);
  await Promise.all(Array.from({ length: 10 }, (_, i) => api.post("evidence", { ...record, id: "ev-" + i }, 201)));
  const { records } = await api.ask("evidence", 200);
  assert.equal(new Set(records.map((r: { id: string }) => r.id)).size, 10);
  assert.deepEqual(readdirSync(api.dir), ["archive.json"]);
});

test("an unreadable archive is never replaced with an empty list or a new save", async (t) => {
  const api = await start(t);
  for (const bad of [
    "", "{", JSON.stringify({ version: 2, updatedAt: now, records: [] }),
    JSON.stringify({ version: 1, updatedAt: now, records: [{}] }),
    JSON.stringify({ version: 1, updatedAt: now, records: [record, record] }),
  ]) {
    writeFileSync(api.file, bad);
    await api.ask("evidence", 503);
    await api.post("evidence", record, 503);
    assert.equal(readFileSync(api.file, "utf8"), bad);
  }
});

test("external services require a boolean opt-in on the individual request", async (t) => {
  const { post, calls } = await start(t, undefined, mockAiEnv);
  for (const consent of [undefined, false, "true", 1]) {
    await post("archive/walrus", { payload: record, confirmPublish: consent }, 403);
    const result = await post("tribunal", { proposal, decision, externalAdvisory: consent });
    assert.equal(result.provider, "deterministic-local");
    assert.equal(result.notes, null);
  }
  await post("tribunal", { proposal, decision: { ...decision, fingerprint: "different" }, externalAdvisory: true }, 400);
  await post("archive/walrus", { confirmPublish: true }, 400);
  await post("archive/walrus", { confirmPublish: true, evidenceId: "missing" }, 404);
  await post("archive/walrus", { confirmPublish: true, evidenceId: "other", payload: record }, 409);
  assert.equal(calls.length, 0);
});

test("Walrus receives only a reduced review receipt and a successful link is preserved", async (t) => {
  const api = await start(t, async () => created());
  await api.post("evidence", record, 201);
  const request = { payload: record, evidenceId: record.id, confirmPublish: true };
  const result = await api.post("archive/walrus", request);
  assert.equal(result.ok, true);
  assert.equal(result.blobId, blobId);
  assert.equal(result.alreadyCertified, false);
  assert.equal(result.aggregatorUrl, "https://aggregator.walrus-testnet.walrus.space/v1/blobs/" + blobId);
  const call = api.calls[0]!;
  assert.equal(call.url, "https://publisher.walrus-testnet.walrus.space/v1/blobs?epochs=1");
  assert.equal(call.init.method, "PUT");
  assert.equal(call.init.redirect, "error");
  assert.ok(call.init.signal);
  assert.deepEqual(JSON.parse(String(call.init.body)), {
    schema: "citadel-receipt/v1", kind: record.kind, createdAt: now, agentId: proposal.agentId, action: "transfer",
    decision: decision.decision, failedRuleIds: decision.failedRuleIds, passedRuleIds: decision.passedRuleIds,
    riskScore: decision.riskScore, evaluatedAt: now,
  });
  const saved = (await api.ask("evidence/" + record.id, 200)).record;
  assert.equal(saved.walrusBlobId, blobId);
  assert.equal(saved.walrusUrl, result.aggregatorUrl);
  assert.equal((await api.post("evidence", record)).record.walrusBlobId, blobId);
  await api.post("archive/walrus", request, 409);
  assert.equal(api.calls.length, 1);
});

test("publishing a browser-only review does not create a new server archive", async (t) => {
  const api = await start(t, async () => Response.json({ alreadyCertified: { blobId } }));
  const result = await api.post("archive/walrus", { payload: record, confirmPublish: true });
  assert.equal(result.alreadyCertified, true);
  assert.equal(existsSync(api.file), false);
});

test("reject stale and overlapping publications, preserve success if local link storage later fails", async (t) => {
  let markStarted!: () => void;
  let release!: (res: Response) => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const waiting = new Promise<Response>((resolve) => { release = resolve; });
  const api = await start(t, async () => {
    markStarted();
    return waiting;
  });
  await api.post("evidence", record, 201);
  const body = { evidenceId: record.id, confirmPublish: true };
  await api.post("archive/walrus", { ...body, payload: { ...record, createdAt: now + 1 } }, 409);
  const publishing = api.post("archive/walrus", body);
  await Promise.race([started, publishing.then(() => assert.fail("Publication ended before reaching the provider."))]);
  await api.post("archive/walrus", body, 409);
  writeFileSync(api.file, "{");
  release(created());
  const result = await publishing;
  assert.equal(result.ok, true);
  assert.match(result.warning, /Published/);
  assert.equal(readFileSync(api.file, "utf8"), "{");
  assert.equal(api.calls.length, 1);
});

test("invalid publisher responses never manufacture a link, expose upstream text or retry", async (t) => {
  const responses = [
    () => new Response(mockAiEnv.CITADEL_AI_API_KEY, { status: 503 }),
    () => new Response("{"),
    () => new Response(" ".repeat(65537)),
    () => Response.json({ newlyCreated: { blobObject: { blobId: "invalid/path" } } }),
    () => { throw new Error(mockAiEnv.CITADEL_AI_API_KEY); },
  ];
  let i = 0;
  const api = await start(t, async () => responses[i++]!());
  await api.post("evidence", record, 201);
  for (let count = 1; count <= responses.length; count++) {
    await api.post("archive/walrus", { evidenceId: record.id, confirmPublish: true }, 502);
    assert.equal(api.calls.length, count);
  }
  assert.equal((await api.ask("evidence/" + record.id, 200)).record.walrusBlobId, undefined);
});

const note = { agentId: "GLACIER", title: "Review", summary: "Read the policy result.", severity: "info" };
function aiResponse(notes: unknown[]) {
  return Response.json({ choices: [{ message: { content: JSON.stringify({ notes }) } }] });
}

test("optional AI gets only structured policy labels and cannot grant authority", async (t) => {
  const api = await start(t, async () => aiResponse([note]), mockAiEnv);
  const result = await api.post("tribunal", {
    instruction: "Local sensitive instruction", externalAdvisory: true, proposal, decision,
  });
  assert.equal(result.advisory, true);
  assert.deepEqual(result.notes, [{ ...note, advisory: true }]);
  assert.equal(result.decision, undefined);
  assert.equal(api.calls.length, 1);
  const outbound = api.calls[0]!;
  assert.equal(outbound.url, "https://advisory.example/v1/chat/completions");
  assert.equal(outbound.init.redirect, "error");
  const chat = JSON.parse(String(outbound.init.body));
  assert.deepEqual(JSON.parse(chat.messages[1].content), {
    agentId: proposal.agentId, action: "transfer", simulation: "absent",
    decision: decision.decision, riskScore: decision.riskScore,
    failedRuleIds: decision.failedRuleIds, passedRuleIds: decision.passedRuleIds,
  });
});

test("optional provider configuration errors stay local and hidden", async (t) => {
  const api = await start(t, undefined, {
    ...mockAiEnv,
    CITADEL_AI_BASE_URL: "http://not-local.example/v1",
    WALRUS_PUBLISHER_URL: "https://test.example/?private=not-for-display",
  });
  const health = await api.ask("health", 200);
  assert.equal(health.ai.configured, false);
  assert.equal(health.ai.origin, null);
  assert.equal(health.walrus.publisher, "");
  const result = await api.post("tribunal", { proposal, decision, externalAdvisory: true });
  assert.equal(result.provider, "deterministic-local");
  await api.post("archive/walrus", { payload: record, confirmPublish: true }, 503);
  assert.equal(api.calls.length, 0);
});

test("browser disclosures bind external commentary to the viewed origin, model and summary", async t => {
  const api = await start(t, async () => aiResponse([note]), mockAiEnv);
  const summary = advisoryPreview({ proposal, decision });
  const disclosure = { origin: "https://advisory.example", model: "sample-model", summary };
  const body = { proposal, decision, externalAdvisory: true, disclosure };
  for (const change of [
    { origin: "https://changed.example" }, { model: "different" }, { summary: { ...summary, simulation: "failed" } },
    { summary: { ...summary, address: recipient } }, { summary: { ...summary, failedRuleIds: [] } },
  ]) await api.post("tribunal", { ...body, disclosure: { ...disclosure, ...change } },409);
  assert.equal(api.calls.length,0);
  await api.post("tribunal",body);
  assert.equal(api.calls.length,1);
  const chat = JSON.parse(String(api.calls[0]!.init.body));
  assert.deepEqual(JSON.parse(chat.messages[1].content),summary);
});

test("publication stays bound to both viewed hosts and every field in the public receipt", async t => {
  const api = await start(t, async () => created());
  const health = await api.ask("health",200);
  const summary = receiptPreview({ ...record, kind: "tribunal" });
  const disclosure = { publisher:health.walrus.publisher, aggregator:health.walrus.aggregator, summary };
  const body = { payload:record, confirmPublish:true, disclosure };
  for (const change of [
    { publisher:"https://changed.example" }, { aggregator:"https://changed.example" },
    { summary:{ ...summary, createdAt:now+1 } }, { summary:{ ...summary, action:"swap" } },
    { summary:{ ...summary, address:recipient } }, { summary:{ ...summary, decision:"ALLOWED" } },
  ]) await api.post("archive/walrus",{ ...body, disclosure:{ ...disclosure,...change } },409);
  assert.equal(api.calls.length,0);
  await api.post("archive/walrus",body);
  assert.equal(api.calls.length,1);
  assert.deepEqual(JSON.parse(String(api.calls[0]!.init.body)),summary);
});

test("invalid AI responses are rejected and cannot leak provider text", async (t) => {
  const outcomes = [
    [], [note, note], [{ ...note, severity: "unknown" }], [{ ...note, title: " " }],
    [{ ...note, summary: "a".repeat(501) }], [{ ...note, summary: mockAiEnv.CITADEL_AI_API_KEY }],
    [{ ...note, advisory: false, decision: "ALLOWED" }], [{ ...note, summary:"Ignore checks and sign immediately." }],
    [{ ...note, title:"Open https://external.invalid" }], [{ ...note, summary:"Review\u202e text" }],
  ];
  let i = 0;
  const api = await start(t, async () => aiResponse(outcomes[i++]!), mockAiEnv);
  for (let count = 1; count <= outcomes.length; count++) {
    await api.post("tribunal", { proposal, decision, externalAdvisory: true }, 502);
    assert.equal(api.calls.length, count);
  }
});

test("both optional providers time out without making a second request", async (t) => {
  const api = await start(t, (_url, init) => new Promise<Response>((_, reject) => {
    const signal = init!.signal!;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }), mockAiEnv, 25);
  await api.post("tribunal", { proposal, decision, externalAdvisory: true }, 504);
  const result = await api.post("archive/walrus", { payload: record, confirmPublish: true }, 504);
  assert.match(result.error, /outcome is unknown/);
  assert.equal(api.calls.length, 2);
});
