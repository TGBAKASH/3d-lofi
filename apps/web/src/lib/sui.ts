import { createDAppKit } from "@mysten/dapp-kit-react";
import { SuiGrpcClient } from "@mysten/sui/grpc";

export const TESTNET_FULLNODE = "https://fullnode.testnet.sui.io:443";

/** Published Move package id (citadel::citadel) on Sui Testnet. */
export const CITADEL_PACKAGE_ID =
  (import.meta.env.VITE_CITADEL_PACKAGE_ID as string | undefined) ??
  "0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd";

/** Vault created by create_vault on Testnet during setup. */
export const DEMO_VAULT_ID =
  (import.meta.env.VITE_CITADEL_VAULT_ID as string | undefined) ??
  "0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d";

export const SUI_COIN_TYPE = "0x2::sui::SUI";

export const dAppKit = createDAppKit({
  networks: ["testnet"],
  defaultNetwork: "testnet",
  createClient: (network) =>
    new SuiGrpcClient({
      network,
      baseUrl: TESTNET_FULLNODE,
    }),
  // Browser extensions register via Wallet Standard. The hosted Slush
  // initializer would contact a third party on every local rehearsal.
  slushWalletConfig: null,
  autoConnect: false,
  // Avoid persisting the extension name and last account in the browser.
  storage: null,
});
