import { DEEPBOOK_SUI_USDC, saleDecimal } from "./executionCapacity.ts";

export const BPS = 10_000n;
export const LOT = saleDecimal(DEEPBOOK_SUI_USDC.sizeStep, 9, "Venue lot");
export const MINIMUM = saleDecimal(DEEPBOOK_SUI_USDC.minimum, 9, "Venue minimum");
export const VALUE = 10n ** 15n; // MIST × trillionths of USDC/SUI → millionths of USDC.
export const min = (a: bigint, b: bigint) => a < b ? a : b;
export const ceil = (a: bigint, b: bigint) => a / b + (a % b > 0n ? 1n : 0n);
export const floor = (a: bigint, b: bigint) => -ceil(-a, b);
/** Signed losses round towards higher risk at 0.01 bp. Display only. */
export const ppm = (a: bigint, b: bigint) => b ? ceil(a * 1_000_000n, b) : null;

export function whole(n: number, lo: number, hi: number, label: string) {
  if (!Number.isInteger(n) || n < lo || n > hi) {
    throw new Error(label + " must be a whole number from " + lo + " to " + hi + ".");
  }
  return n;
}
