import { createDAppKit } from "@mysten/dapp-kit-react";
import { SuiGrpcClient } from "@mysten/sui/grpc";

export const ACTIVE_NETWORK: "mainnet" | "testnet" =
  import.meta.env.VITE_CITADEL_NETWORK === "testnet" ? "testnet" : "mainnet";

export const NETWORK_LABEL = ACTIVE_NETWORK === "mainnet" ? "Sui Mainnet" : "Sui Testnet";

export const ACTIVE_FULLNODE =
  ACTIVE_NETWORK === "mainnet"
    ? "https://fullnode.mainnet.sui.io:443"
    : "https://fullnode.testnet.sui.io:443";

export const ACTIVE_GRAPHQL =
  ACTIVE_NETWORK === "mainnet"
    ? "https://graphql.mainnet.sui.io/graphql"
    : "https://graphql.testnet.sui.io/graphql";

/** Published Move package id (citadel::citadel). */
export const CITADEL_PACKAGE_ID =
  (import.meta.env.VITE_CITADEL_PACKAGE_ID as string | undefined) ??
  "0x578f539a59cfcf2ff42a79cefcaa81b7440b1ac8f69963a504852b0aa0d92309";

/** Real deployed Vault object ID (citadel::citadel::Vault). */
export const DEFAULT_VAULT_ID =
  (import.meta.env.VITE_CITADEL_VAULT_ID as string | undefined) ??
  "0xf768556134176fc42e00d0c81b370871e82a4f173d91615095cc75115d502d39";

export const SUI_COIN_TYPE = "0x2::sui::SUI";

export const dAppKit = createDAppKit({
  networks: [ACTIVE_NETWORK],
  defaultNetwork: ACTIVE_NETWORK,
  createClient: (network) =>
    new SuiGrpcClient({
      network,
      baseUrl: network === "mainnet" ? "https://fullnode.mainnet.sui.io:443" : "https://fullnode.testnet.sui.io:443",
    }),
  slushWalletConfig: null,
  autoConnect: false,
  storage: null,
});
