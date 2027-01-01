import type { Bid } from "../../../packages/policy/src/executionCapacity.ts";
import { noShock, type DeskCase } from "../src/risk/case.ts";

export const exampleLevels: Bid[] = [
  { price: "2", size: "200000" },
  { price: "1.997", size: "150000" },
  { price: "1.989", size: "150000" },
  { price: "1.975", size: "120000" },
  { price: "1.93", size: "120000" },
  { price: "1.89", size: "150000" },
  { price: "1.8", size: "250000" },
];

export function exampleCase(): DeskCase {
  return {
    source: { kind: "example", bids: exampleLevels },
    ticket: {
      quantity: "500000", lotSize: "1000", referencePrice: "2", maximumLossBps: "100",
      exchangeFeeBps: "10", fixedCostUSDC: "20", outsidePrice: "1.982", outsideCapacity: "100000",
    },
    shock: { ...noShock, removeBestLevel: true },
    allocation: "0",
  };
}
