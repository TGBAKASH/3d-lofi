import { bcs } from "@mysten/sui/bcs";
import type { SuiClientTypes } from "@mysten/sui/client";
import { normalizeStructTag } from "@mysten/sui/utils";
import { isValidSuiAddress, normalizeSuiAddress } from "../../../../packages/policy/src/index.ts";
import { NETWORK_SHORT } from "./networkConfig.ts";

// Move field order for a citadel::AgentGrant stored under an address key.
// The daily cap is recorded but not enforced in the local Move revision.
export const grantStruct = bcs.struct("AgentGrant", {
  agent: bcs.Address, enabled: bcs.bool(),
  perTxCap: bcs.u64(), dailyCap: bcs.u64(), grantedAt: bcs.u64(),
});

export type VaultGrant = ReturnType<typeof grantStruct.parse>;
export type GrantPage = SuiClientTypes.ListDynamicFieldsResponse<{ value: true }>;
export type GrantList = { vaultId: string; grants: VaultGrant[] };
export const GRANT_PAGE_SIZE = 50;
const maxPages = 20;

export function decodeGrant(field: GrantPage["dynamicFields"][number], packageId: string): VaultGrant {
  const { name, value } = field;
  const expected = normalizeSuiAddress(packageId) + "::citadel::AgentGrant";
  if (!isValidSuiAddress(packageId) || field.$kind !== "DynamicField" || name.type !== "address" ||
      name.bcs?.byteLength !== 32 || value.bcs?.byteLength !== 57 ||
      normalizeStructTag(field.valueType) !== expected || normalizeStructTag(value.type) !== expected) {
    throw new Error("Unrecognized Citadel grant field.");
  }
  const grant = grantStruct.parse(value.bcs);
  const encoded = grantStruct.serialize(grant).toBytes();
  if (bcs.Address.parse(name.bcs) !== grant.agent || !encoded.every((byte, i) => value.bcs[i] === byte) ||
      !Number.isFinite(new Date(Number(grant.grantedAt)).getTime())) {
    throw new Error("The grant address, layout or grant date is inconsistent.");
  }
  return grant;
}

/** A partial page is never evidence that an address has no grant. */
export async function readGrantList(
  vaultId: string, packageId: string, load: (cursor?: string) => Promise<GrantPage>,
): Promise<GrantList> {
  if (!isValidSuiAddress(vaultId) || !isValidSuiAddress(packageId)) throw new Error("Check the selected vault and package.");
  let cursor: string | undefined;
  const cursors = new Set<string>();
  const entries = new Map<string, VaultGrant>();
  for (let page = 0; page < maxPages; page++) {
    const { dynamicFields, hasNextPage, cursor: next } = await load(cursor);
    if (!Array.isArray(dynamicFields) || dynamicFields.length > GRANT_PAGE_SIZE) break;
    for (const field of dynamicFields) {
      const grant = decodeGrant(field, packageId);
      if (entries.has(grant.agent)) throw new Error("Duplicate agent in the vault response.");
      entries.set(grant.agent, grant);
    }
    if (hasNextPage === false && !next) {
      const grants = Array.from(entries.values()).sort((a,b) =>
        Number(b.enabled) - Number(a.enabled) || Number(b.grantedAt) - Number(a.grantedAt) || a.agent.localeCompare(b.agent));
      return { vaultId: normalizeSuiAddress(vaultId), grants };
    }
    if (hasNextPage !== true || !next || cursors.has(next)) break;
    cursors.add(next);
    cursor = next;
  }
  throw new Error("Incomplete " + NETWORK_SHORT + " grant list.");
}
