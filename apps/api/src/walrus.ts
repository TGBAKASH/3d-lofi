import type { StoredEvidence } from "./archiveStore.ts";
import { receiptPreview as receipt } from "../../../packages/policy/src/disclosures.ts";
import { ApiError } from "./http.ts";
import { endpoint, providerJson, type ProviderOptions } from "./providers.ts";

export { receiptPreview as receipt, RECEIPT_SCHEMA } from "../../../packages/policy/src/disclosures.ts";

export function walrusConfig(env: NodeJS.ProcessEnv) {
  const publisher = endpoint(env.WALRUS_PUBLISHER_URL || "https://publisher.walrus-testnet.walrus.space");
  const aggregator = endpoint(env.WALRUS_AGGREGATOR_URL || "https://aggregator.walrus-testnet.walrus.space");
  return { publisher, aggregator };
}

export async function publish(options: ProviderOptions, record: StoredEvidence) {
  const { publisher, aggregator } = walrusConfig(options.env);
  if (!publisher || !aggregator) throw new ApiError(503, "Walrus endpoints are not configured correctly.");
  const data = await providerJson(options, "Walrus publisher", publisher + "/v1/blobs?epochs=1", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(receipt(record)),
  }, 20_000) as {
    newlyCreated?: { blobObject?: { blobId?: unknown } };
    alreadyCertified?: { blobId?: unknown };
  } | null;
  const blobId = data?.newlyCreated?.blobObject?.blobId ?? data?.alreadyCertified?.blobId;
  if (typeof blobId !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(blobId)) {
    throw new ApiError(502, "Walrus did not confirm a valid blob id.");
  }
  return {
    ok: true, blobId, aggregatorUrl: aggregator + "/v1/blobs/" + blobId, alreadyCertified: Boolean(data?.alreadyCertified),
  };
}
