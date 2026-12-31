/**
 * LOFI CITADEL (`citadel-desk`) — Isolated Cloudflare Edge Worker.
 *
 * Completely separate from any other Cloudflare project (zero shared KV, DO, secrets, or origin).
 * Serves built static assets from `apps/web/dist` with strict CSP/HSTS headers and proxies
 * `/api/*` to the isolated Oracle backend over HTTPS authenticated by `X-Citadel-Edge-Secret`.
 */

const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://fullnode.testnet.sui.io https://graphql.testnet.sui.io https://fullnode.mainnet.sui.io https://graphql.mainnet.sui.io https://publisher.walrus-testnet.walrus.space https://aggregator.walrus-testnet.walrus.space blob: data:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "upgrade-insecure-requests",
].join('; ');

const JSON_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
const HSTS = 'max-age=31536000; includeSubDomains';
const MAX_POST_BYTES = 512 * 1024;
const WINDOW_MS = 60_000;
const GET_LIMIT = 60;
const POST_LIMIT = 20;
const MAX_BUCKETS = 2048;

const buckets = new Map();

function checkRateLimit(ip, isPost) {
  const now = Date.now();
  const limit = isPost ? POST_LIMIT : GET_LIMIT;
  const key = `${isPost ? 'P' : 'G'}:${ip}`;
  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) buckets.delete(k);
    }
    if (buckets.size > MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
  }
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (b.count >= limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  }
  b.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function baseHeaders(isHtml, extra = {}) {
  const h = new Headers(extra);
  h.set('Strict-Transport-Security', HSTS);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('Content-Security-Policy', isHtml ? HTML_CSP : JSON_CSP);
  return h;
}

function jsonError(status, error, extraHeaders = {}) {
  const h = baseHeaders(false, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  return new Response(JSON.stringify({ ok: false, error }), { status, headers: h });
}

function applyAssetHeaders(res, cacheControl) {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const isHtml = ct.includes('text/html');
  const h = baseHeaders(isHtml, res.headers);
  if (cacheControl) h.set('Cache-Control', cacheControl);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

async function readBodyBounded(request) {
  const declared = Number(request.headers.get('content-length') || '0');
  if (declared > MAX_POST_BYTES) return { tooLarge: true };
  if (!request.body) return { bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_POST_BYTES) {
        await reader.cancel();
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: merged };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    // Enforce real 404 on missing hashed assets instead of returning SPA index.html
    if (url.pathname.startsWith('/assets/')) {
      const assetRes = await env.ASSETS.fetch(request);
      const ct = (assetRes.headers.get('content-type') || '').toLowerCase();
      if (assetRes.status === 404 || ct.includes('text/html')) {
        return new Response('Asset not found', {
          status: 404,
          headers: baseHeaders(false, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          }),
        });
      }
      return applyAssetHeaders(assetRes, 'public, max-age=31536000, immutable');
    }

    if (url.pathname.startsWith('/api/')) {
      // Strict same-origin CORS only
      if (origin && origin !== url.origin) {
        return jsonError(403, 'Origin is not allowed.');
      }

      if (request.method === 'OPTIONS') {
        const h = baseHeaders(false, {
          Vary: 'Origin',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'content-type, authorization, x-citadel-practice',
          'Access-Control-Max-Age': '600',
        });
        if (origin) h.set('Access-Control-Allow-Origin', origin);
        return new Response(null, { status: 204, headers: h });
      }

      if (request.method !== 'GET' && request.method !== 'POST') {
        return jsonError(405, 'Method not allowed.');
      }

      const ip = request.headers.get('CF-Connecting-IP') || 'anon';
      const rl = checkRateLimit(ip, request.method === 'POST');
      if (!rl.allowed) {
        return jsonError(429, 'Rate limit exceeded. Retry shortly.', {
          'Retry-After': String(rl.retryAfterSec),
        });
      }

      if (!env.CITADEL_API_ORIGIN || !env.CITADEL_EDGE_SECRET) {
        return jsonError(503, 'Edge backend not configured.');
      }

      const fwdHeaders = new Headers();
      fwdHeaders.set('X-Citadel-Edge-Secret', env.CITADEL_EDGE_SECRET);
      fwdHeaders.set('Origin', url.origin);
      for (const name of ['content-type', 'authorization', 'x-citadel-practice', 'accept']) {
        const val = request.headers.get(name);
        if (val) fwdHeaders.set(name, val);
      }

      let body;
      if (request.method === 'POST') {
        const read = await readBodyBounded(request);
        if (read.tooLarge) return jsonError(413, 'Request exceeds the 512 KiB limit.');
        body = read.bytes;
      }

      const upstreamUrl = `${env.CITADEL_API_ORIGIN.replace(/\/$/, '')}${url.pathname}${url.search}`;
      try {
        const upRes = await fetch(upstreamUrl, {
          method: request.method,
          headers: fwdHeaders,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(12_000),
        });
        if (upRes.status >= 300 && upRes.status < 400) {
          return jsonError(502, 'Unexpected upstream redirect.');
        }
        const outHeaders = baseHeaders(false, {
          'Content-Type': upRes.headers.get('content-type') || 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          Vary: 'Origin',
        });
        if (origin) outHeaders.set('Access-Control-Allow-Origin', origin);
        return new Response(upRes.body, { status: upRes.status, headers: outHeaders });
      } catch {
        return jsonError(502, 'Backend service temporarily unavailable.');
      }
    }

    const res = await env.ASSETS.fetch(request);
    return applyAssetHeaders(res, 'no-cache');
  },
};
