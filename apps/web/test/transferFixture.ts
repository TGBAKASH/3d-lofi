import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase58 } from "@mysten/sui/utils";
import { normalizeSuiAddress } from "../../../packages/policy/src/index.ts";
import type { TransferParams } from "../src/lib/review.ts";
import { checkSimulation } from "../src/lib/transferReceipt.ts";

/** Build deterministic, unsigned test data only. No client or wallet exists. */
export function transferFixture(params: TransferParams, customize?: (tx: Transaction) => void) {
  const tx = new Transaction();
  const sender = normalizeSuiAddress(params.sender);
  tx.setSender(sender);
  tx.setGasBudget(3_000_000n);
  tx.setGasPrice(1_000n);
  tx.setGasPayment([{ objectId: "0xbc", version: "1", digest: toBase58(new Uint8Array(32).fill(42)) }]);
  const [coin] = tx.splitCoins(tx.gas, [params.amount]);
  tx.transferObjects([coin], params.recipient);
  customize?.(tx);
  const bytes = new TransactionDataBuilder(tx.getData()).build();
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const gasUsed = { computationCost: "1000000", storageCost: "1500000", storageRebate: "500000" };
  const coinType = "0x2::sui::SUI";
  const response = {
    $kind: "Transaction" as const, gasPaymentMocked: false,
    Transaction: {
      digest, sender, bcs: bytes.slice(), status: { success: true },
      effects: { transactionDigest: digest, status: { success: true }, gasUsed },
      balanceChanges: [
        { coinType, address: sender, amount: String(-BigInt(params.amount) - 2_000_000n) },
        { coinType, address: params.recipient, amount: params.amount },
      ],
    },
  };
  return { bytes, response, report: checkSimulation(params, bytes, response) };
}
