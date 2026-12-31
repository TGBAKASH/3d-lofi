import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  advisoryPreview, ATTACK_SCENARIOS, createDefaultPolicy, evaluatePolicy, isValidSuiAddress, normalizeSuiAddress,
  parseInstruction, scenarioContext, VERIFIED_TESTNET_DEEPBOOK,
} from "../../../packages/policy/src/index.ts";
import { getAiStatus, requestAdvisory } from "./aiProvider.ts";
import { createArchive, evidence, evidenceId } from "./archiveStore.ts";
import { ApiError, checkOrigin, fail, readBody, sendJson } from "./http.ts";
import * as input from "./input.ts";
import { createMarketReader } from "./market.ts";
import { createLiquidity } from "./liquidity/service.ts";
import { createControls } from "./control.ts";
import { localOperator, openVerification, readCommand } from "./verification.ts";
import { createNetwork, testnetClient, type Network } from "./testnet.ts";
import type { ProviderOptions } from "./providers.ts";
import { publish, receipt, RECEIPT_SCHEMA, walrusConfig } from "./walrus.ts";

const PACKAGE_ID = "0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd";
const VAULT_ID = "0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d";
const SAFE_RECIPIENT = normalizeSuiAddress("0x" + "ab".repeat(32));
const SAFE_PACKAGE = normalizeSuiAddress("0x" + "11".repeat(32));

function readPolicy(value: unknown) {
  return input.optional(value, input.policy) ?? createDefaultPolicy({
    vaultId: "vault-demo", owner: normalizeSuiAddress("0x0"),
    allowedRecipients: [SAFE_RECIPIENT], allowedPackages: [SAFE_PACKAGE],
  });
}

const routes = new Map([
  ...["pools","pool","vaults","history","status","risk","margin-pools","margin-history","margin-concentration","margin-prices","suilend-reserves"].map(path=>["/api/liquidity/"+path,["GET"]] as [string,string[]]),
  ...["position","positions","activity","quote","fee-preview","fee-prepare","fee-receipt","margin-supply","margin-accounts"].map(path=>["/api/liquidity/"+path,["POST"]] as [string,string[]]),
  ["/api/verify", ["GET", "POST"]],
  ["/api/control", ["GET", "POST"]],
  ["/api/market/sui-usdc", ["GET"]],
  ["/api/health", ["GET"]], ["/api/evidence", ["GET", "POST"]],
  ["/api/propose", ["POST"]], ["/api/evaluate", ["POST"]], ["/api/tribunal", ["POST"]],
  ["/api/redteam/scenarios", ["GET"]], ["/api/redteam/run", ["POST"]], ["/api/archive/walrus", ["POST"]],
]);

export function createCitadelServer(options: Partial<ProviderOptions> & {
  archiveFile?: string; controlFile?: string; reviewFile?: string; liquidityFile?: string; network?: Network; clock?:()=>number;
} = {}) {
  const env = options.env ?? process.env;
  const providers = { env, fetcher: options.fetcher ?? fetch, timeoutMs: options.timeoutMs };
  const readMarket = createMarketReader(providers);
  const liquidity = createLiquidity(providers, options.liquidityFile, options.clock);
  const controls = createControls(env, options.controlFile);
  let verification: ReturnType<typeof openVerification> | undefined;
  function verificationService(){
    // Team approvals and final budget checks share the same SQLite write lock.
    const team=controls.teamMandate;
    const path=team ? options.controlFile ?? fileURLToPath(new URL("../data/control.sqlite",import.meta.url)) :
      options.reviewFile ?? fileURLToPath(new URL("../data/reviews.sqlite",import.meta.url));
    return verification ??= openVerification({path,team,clock:options.clock,providers,
      network:options.network ?? createNetwork(testnetClient(providers.fetcher),options.clock)});
  }
  const archive = createArchive(options.archiveFile);
  const pending = new Set<string>();
  const { publisher, aggregator } = walrusConfig(env);
  const packageId = env.CITADEL_PACKAGE_ID ?? PACKAGE_ID;
  const vaultId = env.CITADEL_VAULT_ID ?? VAULT_ID;
  if (!isValidSuiAddress(packageId) || !isValidSuiAddress(vaultId)) throw new Error("Invalid Citadel Testnet identifiers.");

  async function publishReceipt(body: Record<string, unknown>) {
    if (body.confirmPublish !== true) throw new ApiError(403, "Explicit confirmation is required to publish a public receipt.");
    const selected = input.optional(body.payload, evidence);
    const id = input.optional(body.evidenceId, evidenceId) ?? selected?.id;
    if (!id) throw new ApiError(400, "Provide evidenceId or an evidence record.");
    if (selected && id !== selected.id) throw new ApiError(409, "Evidence id and payload do not match.");
    const existing = archive.get(id);
    const record = selected ?? existing;
    if (!record) throw new ApiError(404, "Evidence record not found.");
    // Browser requests bind consent to the exact displayed summary and
    // destinations, even if the local API restarts between health and POST.
    if (body.disclosure !== undefined && !isDeepStrictEqual(body.disclosure, {
      publisher: publisher ? new URL(publisher).origin : "",
      aggregator: aggregator ? new URL(aggregator).origin : "",
      summary: receipt(record),
    })) throw new ApiError(409, "The receipt or destination changed. Review the summary again.");
    if (existing && (existing.decision.fingerprint !== record.decision.fingerprint ||
        JSON.stringify(receipt(existing)) !== JSON.stringify(receipt(record)))) {
      throw new ApiError(409, "The selected receipt differs from the archived review.");
    }
    if (existing?.walrusBlobId) throw new ApiError(409, "This review already has a publication.");
    if (pending.has(id)) throw new ApiError(409, "Publication is in progress for this review.");
    pending.add(id);
    try {
      const result = await publish(providers, record);
      if (existing) {
        try {
          archive.attach(existing, result.blobId, result.aggregatorUrl);
        } catch {
          return { ...result, warning: "Published, but the local archive could not save the link." };
        }
      }
      return result;
    } finally {
      pending.delete(id);
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    checkOrigin(req, res, env.CITADEL_CORS_ORIGIN);
    const url = URL.parse(req.url ?? "/", "http://localhost");
    if (!url) throw new ApiError(400, "Invalid request URL.");
    const path = url.pathname;
    const byId = path.startsWith("/api/evidence/");
    const methods = byId ? ["GET"] : routes.get(path);
    if (!methods) throw new ApiError(404, "Not found.");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (!methods.includes(req.method ?? "")) {
      res.setHeader("allow", [...methods, "OPTIONS"].join(", "));
      throw new ApiError(405, "Method not allowed.");
    }
    if (path.startsWith("/api/liquidity/")) return sendJson(res,200,await liquidity.handle(req,url));
    if (path === "/api/verify") {
      if (url.search || req.headers["x-citadel-practice"]) throw new ApiError(400,"Use a review without query parameters or practice identities.");
      if (controls.teamMandate && req.method==="GET" && !req.headers.authorization) {
        return sendJson(res,200,{mode:"team",signInRequired:true,authorizesExecution:false});
      }
      if (!controls.teamMandate && (req.headers.authorization ||
          !["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"") ||
          !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host??""))) {
        throw new ApiError(403,"Local transfer review requires a loopback connection.");
      }
      const actor=controls.teamMandate ? controls.identify(req) : localOperator;
      const cmd=req.method==="POST"?readCommand(await readBody(req)):undefined;
      return sendJson(res,200,await verificationService().handle(actor,cmd));
    }
    if (path === "/api/control") {
      if (url.search) throw new ApiError(400, "Use the approval queue without query parameters.");
      return sendJson(res, 200, await controls.handle(req));
    }
    if (path === "/api/market/sui-usdc") {
      if (url.search || req.headers["transfer-encoding"] || Number(req.headers["content-length"]) > 0) {
        throw new ApiError(400, "This market read accepts no parameters or body.");
      }
      return sendJson(res, 200, await readMarket());
    }
    if (path === "/api/health") {
      return sendJson(res, 200, {
        ok: true, service: "lofi-citadel-api", network: "testnet", packageId, vaultId,
        ai: getAiStatus(env), deepbook: VERIFIED_TESTNET_DEEPBOOK,
        walrus: {
          publisher: publisher ? new URL(publisher).origin : "",
          aggregator: aggregator ? new URL(aggregator).origin : "",
          requiresConfirmation: true, receiptSchema: RECEIPT_SCHEMA,
        },
      });
    }
    if (byId) {
      let id: string;
      try {
        id = decodeURIComponent(path.slice("/api/evidence/".length));
      } catch {
        throw new ApiError(400, "Invalid evidence id.");
      }
      const record = archive.get(evidenceId(id));
      if (!record) throw new ApiError(404, "Evidence record not found.");
      return sendJson(res, 200, { record });
    }
    if (req.method === "GET" && path === "/api/evidence") {
      const q = url.searchParams.get("q") ?? "";
      if (q.length > 256) throw new ApiError(400, "Search query is too long.");
      return sendJson(res, 200, { records: archive.list(q, url.searchParams.get("kind") ?? undefined) });
    }
    if (path === "/api/redteam/scenarios") {
      return sendJson(res, 200, { scenarios: ATTACK_SCENARIOS.map(({ build: _build, ...rest }) => rest) });
    }

    const body = await readBody(req);
    if (path === "/api/evidence") {
      const { record, created } = archive.save(evidence(body));
      return sendJson(res, created ? 201 : 200, { record });
    }
    if (path === "/api/propose") {
      const policy = readPolicy(body.policy);
      const parsed = parseInstruction(input.text(body.instruction, "instruction", 2048), {
        vaultId: policy.vaultId,
        safeRecipient: policy.allowedRecipients[0] ?? "",
        safePackage: policy.allowedPackages[0] ?? "",
        agentId: input.optional(body.agentId, input.agent),
        tamperRecipient: input.optional(body.tamperRecipient, input.address),
      });
      return sendJson(res, 200, { parsed, ai: getAiStatus(env) });
    }
    if (path === "/api/evaluate") {
      const decision = evaluatePolicy({
        proposal: input.proposal(body.proposal),
        policy: readPolicy(body.policy),
        spendHistory: body.spendHistory === undefined ? [] : input.array(body.spendHistory, input.spend, 2000),
        replayLog: body.replayLog === undefined ? [] : input.array(body.replayLog, input.replay, 2000),
        now: Date.now(),
      });
      return sendJson(res, 200, { decision, basis: "client-input", authorizesExecution: false });
    }
    if (path === "/api/tribunal") {
      const { proposal, decision } = input.review(body);
      if (body.disclosure !== undefined) {
        const { model, origin } = getAiStatus(env);
        if (!model || !origin || !isDeepStrictEqual(body.disclosure, {
          model, origin, summary: advisoryPreview({ proposal, decision }),
        })) throw new ApiError(409, "The model or summary changed. Review it again.");
      }
      const advisory = await requestAdvisory(providers, body.externalAdvisory === true, proposal, decision);
      return sendJson(res, 200, advisory);
    }
    if (path === "/api/redteam/run") {
      const scenarioId = input.text(body.scenarioId, "scenario id");
      const policy = readPolicy(body.policy);
      const scenario = ATTACK_SCENARIOS.find((s) => s.id === scenarioId);
      if (!scenario) throw new ApiError(404, "Scenario not found.");
      const ctx = scenarioContext(policy);
      const built = scenario.build(ctx);
      const decision = evaluatePolicy({
        proposal: built.proposal, policy, spendHistory: built.spendHistory ?? [],
        replayLog: built.replayLog ?? [], now: ctx.now,
      });
      const detected = decision.decision === "BLOCKED" && decision.failedRuleIds.some((id) => id === scenario.expectedRule);
      return sendJson(res, 200, { scenarioId, name: scenario.name, detected, decision, proposal: built.proposal });
    }
    if (path === "/api/archive/walrus") return sendJson(res, 200, await publishReceipt(body));
    throw new ApiError(404, "Not found.");
  }

  return createServer({ headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 2_000 }, (req, res) => {
    handle(req, res).catch((err) => {
      if (!req.complete) {
        res.setHeader("connection", "close");
        req.resume();
      }
      fail(res, err);
    });
  }).on("close", controls.close).on("close",liquidity.close).on("close",()=>verification?.close());
}

if (import.meta.main) {
  const port = Number(process.env.CITADEL_API_PORT ?? process.env.PORT ?? 8788);
  const host = process.env.CITADEL_API_HOST ?? "127.0.0.1";
  const server = createCitadelServer();
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE"
      ? "[citadel-api] Port in use. Set CITADEL_API_PORT to the same free local port for the web and API servers."
      : "[citadel-api] Unable to start the local API. Check its host and port settings.");
    process.exitCode = 1;
  });
  server.listen(port, host, () => console.log("[citadel-api] Listening on port " + port + " for Sui Testnet reviews."));
}
