const envNetwork =
  typeof import.meta !== "undefined" && (import.meta as { env?: Record<string, string | undefined> }).env
    ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_CITADEL_NETWORK
    : undefined;

export const ACTIVE_NETWORK: "mainnet" | "testnet" =
  envNetwork === "testnet" ? "testnet" : "mainnet";

export const NETWORK_SHORT = ACTIVE_NETWORK === "mainnet" ? "Mainnet" : "Testnet";
export const NETWORK_LABEL = "Sui " + NETWORK_SHORT;
export const ACTIVE_CHAIN_ID = ("sui:" + ACTIVE_NETWORK) as "sui:mainnet" | "sui:testnet";
