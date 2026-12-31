import { ledgerCurrent, useCitadel } from "./store";

/** Serialize user-initiated wallet prompts. A second tab must recheck its
 * ledger after another tab records a result. Never queue a delayed prompt. */
export async function withWallet<T>(action: () => Promise<T>) {
  async function run() {
    if (useCitadel.getState().walletPending || !ledgerCurrent()) throw new Error("Wallet review is unavailable.");
    useCitadel.setState({ walletPending: true });
    try { return await action(); }
    finally { useCitadel.setState({ walletPending: false }); }
  }
  if (!navigator.locks) return run();
  return navigator.locks.request("citadel-testnet-review", { ifAvailable: true }, lock => {
    if (!lock) throw new Error("A wallet prompt is already open.");
    return run();
  });
}
