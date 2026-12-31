import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "../http.ts";
import { endpoint, type ProviderOptions } from "../providers.ts";
import { publicError, unavailable } from "./shared.ts";

export interface Stats {
  hits: number;
  misses: number;
  shared: number;
  stale: number;
  upstream: number;
  retries: number;
  failures: number;
  limited: number;
  upstreamMs: number;
}
export function newStats(): Stats {
  return { hits:0, misses:0, shared:0, stale:0, upstream:0, retries:0, failures:0, limited:0, upstreamMs:0 };
}

interface Entry { data: unknown; at: number }
export class ReadCache {
  private entries = new Map<string,Entry>();
  private active = new Map<string,Promise<unknown>>();
  private cool = new Map<string,number>();
  private stats: Stats;
  private clock: () => number;
  private max: number;
  constructor(stats: Stats, clock = Date.now, max = 160) { this.stats=stats; this.clock=clock; this.max=max; }

  async read<T>(key: string, ttl: number, load: () => Promise<T>, fallback?: (previous: T, reason: string) => T, maxAge = 15*60_000): Promise<T> {
    const now = this.clock();
    const old = this.entries.get(key);
    if (old && now >= old.at && now - old.at < ttl) { this.stats.hits++; return old.data as T; }
    const active = this.active.get(key);
    if (active) { this.stats.shared++; return active as Promise<T>; }
    const recover = (e: unknown): T => {
      if (old && fallback && now >= old.at && this.clock() - old.at <= maxAge) {
        this.stats.stale++;
        return fallback(old.data as T, publicError(e));
      }
      throw e;
    };
    if ((this.cool.get(key) ?? 0) > now) return recover(unavailable("Provider is cooling down. Retry shortly."));
    if (this.active.size >= 36) throw new ApiError(429, "Too many active reads. Please retry shortly.");
    this.stats.misses++;
    const run = Promise.resolve().then(load).then(data => {
      this.cool.delete(key);
      if (ttl > 0) {
        this.entries.delete(key);
        this.entries.set(key, {data, at:this.clock()});
        if (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
      }
      return data;
    }).catch(e => {
      if (this.cool.size >= this.max) this.cool.delete(this.cool.keys().next().value!);
      this.cool.set(key,this.clock()+5_000);
      return recover(e);
    }).finally(() => this.active.delete(key));
    this.active.set(key,run);
    return run;
  }
}

// Preserve unquoted JSON decimals, even when an upstream uses exponent notation.
// Node 24 supplies the original numeric lexeme before binary rounding in context.
export function parseProviderJson(text: string): unknown {
  return JSON.parse(text, function(_key: string, value: unknown, context?: { source?: string }) {
    if (typeof value !== "number") return value;
    const s = context?.source;
    if (!s || s.length > 120) throw Error("Unreadable number");
    return Number.isSafeInteger(value) && /^-?\d+$/.test(s) ? value : s;
  });
}
export class WindowLimit {
  private requests = new Map<string,number[]>();
  allow(key: string, now: number, cap: number, window: number) {
    const times = (this.requests.get(key) ?? []).filter(t => t > now - window);
    if (times.length >= cap) return false;
    if (this.requests.size >= 512 && !this.requests.has(key)) this.requests.delete(this.requests.keys().next().value!);
    times.push(now);
    this.requests.set(key,times);
    return true;
  }
}

async function bounded(res: Response, max: number) {
  if (!res.body || Number(res.headers.get("content-length")) > max) {
    await res.body?.cancel();
    throw unavailable("Provider response exceeds the size limit.");
  }
  const reader = res.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    length += next.value.byteLength;
    if (length > max) { await reader.cancel(); throw unavailable("Provider response exceeds the size limit."); }
    chunks.push(next.value);
  }
  try { return parseProviderJson(new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks))); }
  catch { throw unavailable("Provider returned malformed data."); }
}

export class Transport {
  readonly options: ProviderOptions;
  readonly stats = newStats();
  readonly cache: ReadCache;
  readonly now: () => number;
  private limit = new WindowLimit();
  private until = new Map<string,number>();
  constructor(options: ProviderOptions, clock = Date.now) {
    this.options=options; this.now=clock;
    this.cache=new ReadCache(this.stats,clock);
  }

  rpc(network: "testnet" | "mainnet", kind: "GRAPHQL" | "GRPC", backup = false) {
    const key = "GLACIER_"+network.toUpperCase()+"_"+kind+(backup?"_BACKUP":"");
    const value = this.options.env[key];
    if (value) {
      const url = endpoint(value);
      if (!url || !url.startsWith("https://")) throw new ApiError(503,"Invalid private RPC configuration.");
      return url;
    }
    if (backup) return "";
    if (this.options.env.NODE_ENV === "production") throw new ApiError(503,"A dedicated Sui provider is required in production.");
    return kind === "GRAPHQL" ? "https://graphql."+network+".sui.io/graphql" : "https://fullnode."+network+".sui.io:443";
  }
  budget(url: string) {
    const host = new URL(url).host;
    const gecko = host === "api.geckoterminal.com";
    if ((this.until.get(host) ?? 0) > this.now() || !this.limit.allow(host,this.now(),gecko?24:84,gecko?60_000:30_000)) {
      this.stats.limited++;
      throw new ApiError(429,"Provider limit reached. Retry after a short pause.");
    }
    this.stats.upstream++;
  }
  async json(label: string, url: string, opts: {body?: unknown; max?: number; timeout?: number; backup?: string; retry?: boolean} = {}): Promise<unknown> {
    const deadline = this.options.timeoutMs ?? opts.timeout ?? 7_000;
    const overall = AbortSignal.timeout(deadline);
    let last = unavailable(label+" is unavailable.");
    for (let attempt=0;attempt<(opts.retry === false?1:2);attempt++) {
      const target = attempt && opts.backup || url;
      if (attempt) {
        this.stats.retries++;
        await delay(180,undefined,{signal:overall}).catch(()=>{});
        if (overall.aborted) break;
      }
      const start = this.now();
      try {
        this.budget(target);
        const res = await this.options.fetcher(target,{
          redirect:"error",signal:opts.backup && !attempt ? AbortSignal.any([overall,AbortSignal.timeout(Math.ceil(deadline*0.6))]) : overall,
          ...(opts.body === undefined ? {} : {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(opts.body)}),
        });
        if (res.ok) return await bounded(res,opts.max ?? 1_250_000);
        await res.body?.cancel();
        if (res.status === 429) {
          const raw = res.headers.get("retry-after");
          const ms = raw && /^\d+$/.test(raw) ? Number(raw)*1000 : 30_000;
          this.until.set(new URL(target).host, this.now()+Math.max(1000,Math.min(ms,300_000)));
          this.stats.limited++;
          throw new ApiError(429,label+" is rate limited. Retry later.");
        }
        last = unavailable(label+" returned HTTP "+res.status+".");
        if (res.status < 500 && res.status !== 408) break;
      } catch (e) {
        if (e instanceof ApiError) {
          last=e;
          if (e.status !== 429 || !opts.backup) break;
        }
      } finally { this.stats.upstreamMs+=this.now()-start; }
      if (overall.aborted) break;
    }
    this.stats.failures++;
    if (overall.aborted) throw new ApiError(504,label+" timed out.");
    throw last;
  }
}
