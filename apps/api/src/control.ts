import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import { normalizeSuiAddress, MAX_U64 } from "../../../packages/policy/src/index.ts";
import type { Actor, ControlCommand, ControlSnapshot, ControlUnconfigured, Mandate } from "../../../packages/policy/src/mandate.ts";
import { openControlBook } from "./controlBook.ts";
import { ApiError, readBody } from "./http.ts";
import { address, array, object, oneOf, text } from "./input.ts";

const roles = ["maker", "risk", "treasury", "auditor"] as const;

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new ApiError(400, "Check the " + field + ".");
}
function strict(row: Record<string, unknown>, fields: string[]) {
  check(Object.keys(row).length === fields.length && fields.every(k => Object.hasOwn(row, k)), "request fields");
}
function label(value: unknown, name: string, max: number, min = 1) {
  const s = text(value, name, max).trim();
  check(s.length >= min && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(s), name);
  return s;
}
function mist(value: unknown) {
  check(typeof value === "string" && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= MAX_U64, "amount in MIST");
  return value;
}
function payee(value: unknown) {
  const recipient = normalizeSuiAddress(address(value));
  check(recipient !== normalizeSuiAddress("0x0"), "recipient");
  return recipient;
}
function command(body: Record<string, unknown>): ControlCommand {
  const action = oneOf(body.action, ["submit", "reject", "withdraw", "approve"], "action");
  const key = text(body.key, "retry key", 64);
  check(/^[a-zA-Z0-9_-]{16,64}$/.test(key), "retry key");
  const policy = label(body.policy, "mandate version", 80);
  if (action === "submit") {
    strict(body, ["action", "key", "policy", "reference", "purpose", "recipient", "amount"]);
    const reference = label(body.reference, "business reference", 40, 3);
    check(/^[A-Z0-9][A-Z0-9/_-]*$/.test(reference), "business reference");
    return { key, action, policy, reference, purpose: label(body.purpose, "purpose", 160, 5),
      recipient: payee(body.recipient), amount: mist(body.amount) };
  }
  strict(body, ["action", "key", "policy", "id", "version", "note"]);
  const { version } = body;
  check(typeof version === "number" && Number.isSafeInteger(version) && version > 0, "payment version");
  return { key, action, policy, id: label(body.id, "payment ID", 64), version, note: label(body.note, "decision note", 240, 5) };
}

// A single team per database. The roster and the limits are server configuration.
// Only high-entropy token digests are provisioned. Neither bearer values nor
// their digests belong in the payment log, browser storage or responses.
function readTeam(raw: string) {
  const config = object(JSON.parse(raw), "team");
  strict(config, ["operators", "mandate"]);
  const operators = array(config.operators, value => {
    const row = object(value, "operator");
    strict(row, ["id", "name", "role", "sha256"]);
    const id = label(row.id, "operator id", 48);
    check(/^[a-z][a-z0-9_-]*$/.test(id) && id !== "system", "operator id");
    const actor: Actor = { id, name: label(row.name, "name", 64), role: oneOf(row.role, roles, "role") };
    const digest = text(row.sha256, "operator digest", 64);
    check(/^[a-f0-9]{64}$/.test(digest), "operator digest");
    return { actor, digest };
  }, 128);
  check(new Set(operators.map(o => o.actor.id)).size === operators.length &&
    new Set(operators.map(o => o.digest)).size === operators.length &&
    roles.every(role => operators.some(o => o.actor.role === role)), "operator roster");
  const m = object(config.mandate, "mandate");
  strict(m, ["version", "limit", "perRequest", "dualAt", "ttlMs", "recipients"]);
  const recipients = array(m.recipients, value => {
    const row = object(value, "recipient");
    strict(row, ["name", "address"]);
    return { name: label(row.name, "recipient name", 64), address: payee(row.address) };
  }, 256);
  check(recipients.length && new Set(recipients.map(r => r.address)).size === recipients.length &&
    new Set(recipients.map(r => r.name.toLowerCase())).size === recipients.length, "recipient list");
  const ttlMs = m.ttlMs;
  check(typeof ttlMs === "number" && Number.isSafeInteger(ttlMs) && ttlMs >= 60_000 && ttlMs <= 7 * 86_400_000, "hold duration");
  const mandate: Mandate = { version: label(m.version, "mandate version", 32), limit: mist(m.limit),
    perRequest: mist(m.perRequest), dualAt: mist(m.dualAt), ttlMs, recipients };
  check(BigInt(mandate.perRequest) <= BigInt(mandate.limit) && BigInt(mandate.dualAt) <= BigInt(mandate.limit), "mandate limits");
  // A client holding an old preview must refresh even if an edited mandate
  // accidentally kept its human-readable name. Rotating a key alone is neutral.
  const binding = JSON.stringify([mandate, operators.map(o => o.actor)]);
  mandate.version += "-" + createHash("sha256").update(binding).digest("hex").slice(0, 16);
  return { mandate, operators };
}

export function createControls(env: NodeJS.ProcessEnv, file?: string) {
  let team: ReturnType<typeof readTeam> | undefined;
  if (env.CITADEL_CONTROL_TEAM !== undefined) {
    try { team = readTeam(env.CITADEL_CONTROL_TEAM); }
    catch { throw new Error("Invalid CITADEL_CONTROL_TEAM. Review the roster and mandate configuration."); }
  }
  let book: ReturnType<typeof openControlBook> | undefined;

  function identify(req: IncomingMessage): Actor {
    if (!team) {
      throw new ApiError(503, "Approval queue is not configured on this deployment.");
    }
    const bearer = req.headers.authorization;
    if (bearer && /^Bearer [0-9a-f]{64}$/.test(bearer)) {
      const digest = createHash("sha256").update(bearer.slice(7)).digest();
      for (const o of team.operators) {
        if (timingSafeEqual(digest, Buffer.from(o.digest, "hex"))) return o.actor;
      }
    }
    throw new ApiError(401, "Sign in with a valid operator token.");
  }

  async function handle(req: IncomingMessage): Promise<ControlSnapshot | ControlUnconfigured | { mode: "team"; signInRequired: true; authorizesExecution: false }> {
    if (!team) {
      if (req.method === "GET") {
        return { mode: "unconfigured", configured: false, authorizesExecution: false };
      }
      throw new ApiError(503, "Approval queue is not configured. Set CITADEL_CONTROL_TEAM to enable team review.");
    }
    if (req.method === "GET" && !req.headers.authorization) {
      return { mode: "team", signInRequired: true, authorizesExecution: false };
    }
    const actor = identify(req);
    const input = req.method === "POST" ? command(await readBody(req)) : undefined;
    const now = Date.now();
    if (!book) {
      const path = file ?? fileURLToPath(new URL("../data/control.sqlite", import.meta.url));
      book = openControlBook(path);
    }
    return {
      mode: "team", actor, mandate: team.mandate, now,
      ...book.run(actor, team.mandate, now, input), authorizesExecution: false,
    } satisfies ControlSnapshot;
  }
  return { handle, teamMandate: team?.mandate, identify, close: () => { book?.close(); book = undefined; } };
}
