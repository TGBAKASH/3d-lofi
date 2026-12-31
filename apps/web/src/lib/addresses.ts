import { isValidSuiAddress, normalizeSuiAddress } from "../../../../packages/policy/src/index.ts";

export const SAMPLE_RECIPIENT = "0x" + "ab".repeat(32);
export const ALTERNATE_RECIPIENT = "0x" + "de".repeat(32);

/** The two built-in examples never identify a verified payee. */
export function sampleAddress(value: string) {
  const address = normalizeSuiAddress(value);
  return address === SAMPLE_RECIPIENT || address === ALTERNATE_RECIPIENT;
}

export function testnetAccount(account: { address: string; chains: readonly string[] } | null) {
  return networkAccount(account,"testnet");
}

export function networkAccount(account: { address: string; chains: readonly string[] } | null,network: "mainnet"|"testnet") {
  if (!account?.chains.includes("sui:"+network) || !isValidSuiAddress(account.address)) return null;
  const value = normalizeSuiAddress(account.address);
  return value === normalizeSuiAddress("0x0") ? null : value;
}
