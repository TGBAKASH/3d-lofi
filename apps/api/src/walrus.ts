/**
 * Real Walrus Testnet HTTP publisher integration.
 * Never fabricates blob IDs: reports exact upstream status or error.
 */

export const WALRUS_PUBLISHER =
  process.env.WALRUS_PUBLISHER_URL?.replace(/\/+$/, "") ||
  "https://publisher.walrus-testnet.walrus.space";

export const WALRUS_AGGREGATOR =
  process.env.WALRUS_AGGREGATOR_URL?.replace(/\/+$/, "") ||
  "https://aggregator.walrus-testnet.walrus.space";

export interface WalrusStoreResult {
  ok: boolean;
  blobId?: string;
  aggregatorUrl?: string;
  alreadyCertified?: boolean;
  error?: string;
  status?: number;
}

export async function storeEvidenceOnWalrus(payload: unknown, epochs = 1): Promise<WalrusStoreResult> {
  const body = JSON.stringify(payload, null, 2);
  try {
    const res = await fetch(`${WALRUS_PUBLISHER}/v1/blobs?epochs=${epochs}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Walrus HTTP ${res.status}: ${text.slice(0, 240)}` };
    }
    const data = JSON.parse(text) as {
      newlyCreated?: { blobObject?: { blobId?: string } };
      alreadyCertified?: { blobId?: string };
    };
    const blobId = data.newlyCreated?.blobObject?.blobId ?? data.alreadyCertified?.blobId;
    if (!blobId) {
      return { ok: false, status: res.status, error: "Walrus response did not contain a blobId." };
    }
    return {
      ok: true,
      blobId,
      aggregatorUrl: `${WALRUS_AGGREGATOR}/v1/blobs/${blobId}`,
      alreadyCertified: Boolean(data.alreadyCertified),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Walrus publisher unreachable",
    };
  }
}
