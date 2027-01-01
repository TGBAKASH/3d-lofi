import { isValidSuiAddress, normalizeSuiAddress } from "../../../../packages/policy/src/index.ts";

// Internal safety guard for synthetic test addresses so they can never reach signing.
const RESERVED_TEST_ADDRESSES = new Set([
  "0x" + "ab".repeat(32),
  "0x" + "de".repeat(32),
  "0x" + "ce".repeat(32),
  "0x" + "ba".repeat(32),
]);

/** Internal check preventing synthetic test addresses from being treated as verified payees. */
export function sampleAddress(value: string) {
  return RESERVED_TEST_ADDRESSES.has(normalizeSuiAddress(value));
}

export function testnetAccount(account: { address: string; chains: readonly string[] } | null) {
  return networkAccount(account,"testnet");
}

export function networkAccount(account: { address: string; chains: readonly string[] } | null,network: "mainnet"|"testnet") {
  if (!account?.chains.includes("sui:"+network) || !isValidSuiAddress(account.address)) return null;
  const value = normalizeSuiAddress(account.address);
  return value === normalizeSuiAddress("0x0") ? null : value;
}
