import { ApiError } from "./http.ts";

export interface ProviderOptions {
  env: NodeJS.ProcessEnv;
  fetcher: typeof fetch;
  timeoutMs?: number;
}

/** HTTPS outside local development. Never follow redirects or expose provider error bodies. */
export function endpoint(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value.trim());
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) return;
    if (url.username || url.password || url.search || url.hash) return;
    return url.href.replace(/\/+$/, "");
  } catch {
    return;
  }
}

const MAX_RESPONSE = 64 * 1024;

export async function providerJson(
  options: ProviderOptions, name: string, url: string, init: RequestInit, deadlineMs: number,
): Promise<unknown> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? deadlineMs);
  try {
    const res = await options.fetcher(url, { ...init, signal, redirect: "error" });
    if (!res.ok || !res.body || Number(res.headers.get("content-length")) > MAX_RESPONSE) {
      await res.body?.cancel();
      throw new ApiError(502, name + (res.ok ? " returned an invalid response." : " returned HTTP " + res.status + "."));
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_RESPONSE) {
        await reader.cancel();
        throw new ApiError(502, name + " response exceeded the size limit.");
      }
      chunks.push(part.value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (signal.aborted) throw new ApiError(504, name + " timed out. The outcome is unknown.");
    throw new ApiError(502, name + " did not return a usable response.");
  }
}
