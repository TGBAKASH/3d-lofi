// A clean browser with a synthetic Wallet Standard account. There are no
// keys, no transport to a real node and no implementation of signing.
export function addTestAccount(sender) {
  const chain=typeof sender==="object"?sender.chain:"sui:testnet";
  const listeners = new Set();
  const account = (address, chain = "sui:testnet") => ({
    address, chains: [chain], features: ["sui:signTransaction", "sui:signAndExecuteTransaction"],
    publicKey: new Uint8Array(32).fill(12),
  });
  let selected = account(typeof sender==="object"?sender.address:sender,chain);
  let connected = false;
  let refused = false;
  let signatureCalls = 0;
  const unavailable = () => {
    signatureCalls++;
    throw new Error("No signing capability in a read-only test");
  };
  const wallet = {
    name: "Read-only fixture", version: "1.0.0", chains: sender?.chains ?? [chain],
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
    get accounts() { return connected ? [selected] : []; },
    features: {
      "standard:connect": { version: "1.0.0", connect: async () => {
        if (refused) throw new Error("Connection cancelled in fixture");
        connected = true;
        return { accounts: [selected] };
      } },
      "standard:events": { version: "1.0.0", on: (type, listener) => {
        if (type === "change") listeners.add(listener);
        return () => listeners.delete(listener);
      } },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => { connected = false; } },
      "sui:signTransaction": { version: "2.0.0", signTransaction: unavailable },
      "sui:signAndExecuteTransaction": { version: "2.0.0", signAndExecuteTransaction: unavailable },
    },
  };
  window.accountFixture = {
    reject: flag => { refused = flag; },
    select: (value, chain) => {
      selected = account(value, chain);
      for (const listener of listeners) listener({ accounts: wallet.accounts });
    },
    signatureCalls: () => signatureCalls,
  };
  window.addEventListener("wallet-standard:app-ready", event => event.detail.register(wallet), { once: true });
}
