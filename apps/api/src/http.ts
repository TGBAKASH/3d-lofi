import type { IncomingMessage, ServerResponse } from "node:http";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function fail(res: ServerResponse, error: unknown): void {
  if (res.destroyed || res.headersSent) return;
  const safe = error instanceof ApiError ? error : new ApiError(500, "Unable to process this request.");
  sendJson(res, safe.status, { ok: false, error: safe.message });
}

export function checkOrigin(req: IncomingMessage, res: ServerResponse, origin?: string): void {
  const allowed = origin
    ? [origin]
    : ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"];
  res.setHeader("vary", "Origin");
  if (req.headers.origin) {
    if (!allowed.includes(req.headers.origin)) throw new ApiError(403, "Origin is not allowed.");
    res.setHeader("access-control-allow-origin", req.headers.origin);
  }
  res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type, authorization, x-citadel-practice");
}

export const MAX_BODY_BYTES = 512 * 1024;

export async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "Use application/json for the request body.");
  }
  const tooLarge = new ApiError(413, "Request exceeds the 512 KiB limit.");
  if (Number(req.headers["content-length"]) > MAX_BODY_BYTES) throw tooLarge;
  const chunks: Buffer[] = [];
  let bytes = 0;
  // Leave the socket open long enough to return a 413 even for chunked bodies.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw tooLarge;
    chunks.push(chunk);
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new ApiError(400, "Expected valid UTF-8 JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new ApiError(400, "Expected one JSON object.");
  }
  return data as Record<string, unknown>;
}
