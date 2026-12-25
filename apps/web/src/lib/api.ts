/**
 * Thin client for the optional local @citadel/api backend.
 * Every call degrades gracefully when the API server is offline so the web app
 * always stays usable in standalone client-side mode.
 */

export interface ApiHealth {
  ok: boolean;
  service: string;
  network: string;
  packageId: string;
  vaultId: string;
  ai: {
    configured: boolean;
    mode: "external-openai-compatible" | "deterministic-local";
    model: string | null;
  };
  walrus: {
    publisher: string;
    aggregator: string;
  };
  deepbook: {
    poolId: string;
    packageId: string;
    dbusdcType: string;
  };
}

export async function fetchApiHealth(): Promise<ApiHealth | null> {
  try {
    const res = await fetch("/api/health", { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    return (await res.json()) as ApiHealth;
  } catch {
    return null;
  }
}

export async function syncEvidenceToApi(record: unknown): Promise<boolean> {
  try {
    const res = await fetch("/api/evidence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(record),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function uploadEvidenceToWalrus(params: {
  evidenceId?: string;
  payload: unknown;
}): Promise<{ ok: boolean; blobId?: string; aggregatorUrl?: string; error?: string }> {
  try {
    const res = await fetch("/api/archive/walrus", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(22_000),
    });
    const data = (await res.json()) as {
      ok: boolean;
      blobId?: string;
      aggregatorUrl?: string;
      error?: string;
    };
    return data;
  } catch (err) {
    // Fallback: try direct browser PUT to Walrus Testnet publisher if API server isn't running
    try {
      const direct = await fetch("https://publisher.walrus-testnet.walrus.space/v1/blobs?epochs=1", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params.payload, null, 2),
        signal: AbortSignal.timeout(20_000),
      });
      if (!direct.ok) {
        return { ok: false, error: `Walrus HTTP ${direct.status} (and API server offline)` };
      }
      const d = (await direct.json()) as {
        newlyCreated?: { blobObject?: { blobId?: string } };
        alreadyCertified?: { blobId?: string };
      };
      const blobId = d.newlyCreated?.blobObject?.blobId ?? d.alreadyCertified?.blobId;
      if (!blobId) return { ok: false, error: "Walrus response missing blobId" };
      return {
        ok: true,
        blobId,
        aggregatorUrl: `https://aggregator.walrus-testnet.walrus.space/v1/blobs/${blobId}`,
      };
    } catch {
      return { ok: false, error: err instanceof Error ? err.message : "Walrus & API unavailable" };
    }
  }
}
