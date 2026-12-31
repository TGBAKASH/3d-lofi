import { toBaseUnits } from "../../../../packages/policy/src/amounts.ts";
import { isValidSuiAddress, normalizeSuiAddress } from "../../../../packages/policy/src/canonical.ts";
import type { ControlSnapshot, Payment } from "../../../../packages/policy/src/mandate.ts";

export type RegisterRow = { reference: string; recipient: string; amount: string };
export type RegisterIssue = "duplicate" | "missing" | "unlisted" | "amount" | "recipient";
export type RegisterReport = {
  asOf: number;
  mandate: string;
  held: string;
  expected: string;
  matched: number;
  exceptions: number;
  authorizesExecution: false;
  rows: { reference: string; expected: RegisterRow[]; payment: Payment | null; issues: RegisterIssue[] }[];
};

// The three allowed fields cannot contain a literal comma, newline or quote.
// Permit spreadsheet-style quoting, but never repair malformed cells or
// produce a partial report from the remaining lines of a bad file.
function cells(line: string, index: number) {
  const fields = line.split(",", 4);
  if (fields.length !== 3) throw new Error(`Line ${index} must have three columns.`);
  return fields.map(raw => {
    const field = raw.trim();
    if (!field.includes('"')) return field;
    if (!/^"[^"]*"$/.test(field)) throw new Error(`Check the quotes on line ${index}.`);
    return field.slice(1, -1).trim();
  });
}

export function parseRegister(csv: string): RegisterRow[] {
  if (csv.length > 1_048_576) throw new Error("Choose a register up to 1 MiB.");
  const input = csv.replace(/^\uFEFF/, "");
  if (/[^\x20-\x7e\r\n]/.test(input)) throw new Error("Use plain ASCII references, addresses and decimal amounts.");
  let header = false;
  const result: RegisterRow[] = [];
  const lines = input.split(/\r\n|[\r\n]/);
  for (const [i, raw] of lines.entries()) {
    if (!raw.trim()) continue;
    const line = i + 1;
    const fields = cells(raw, line);
    if (!header) {
      if (fields.join(",").toLowerCase() !== "reference,recipient,amount_sui") {
        throw new Error("Use the header reference,recipient,amount_sui in this order.");
      }
      header = true;
      continue;
    }
    if (result.length >= 500) throw new Error("Choose a register with up to 500 payment rows.");
    const reference = fields[0]!.toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/_-]{2,39}$/.test(reference)) {
      throw new Error(`Check the business reference on line ${line}.`);
    }
    const recipient = fields[1]!;
    if (!isValidSuiAddress(recipient) || /^0x0+$/i.test(recipient)) {
      throw new Error(`Enter a nonzero Sui address on line ${line}.`);
    }
    const value = fields[2]!;
    const amount = /^\d{1,20}(?:\.\d{1,9})?$/.test(value) ? toBaseUnits(value, "SUI") : null;
    if (!amount || amount === "0") throw new Error(`Check the positive SUI amount on line ${line}. Use up to nine decimal places.`);
    result.push({ reference, recipient: normalizeSuiAddress(recipient), amount });
  }
  if (!result.length) throw new Error("Include a header and at least one payment row.");
  return result;
}

/** Reconcile the entire active book regardless of UI filters. The ledger
 * enforces unique references. The input file has no such guarantee. */
export function reconcileRegister(register: RegisterRow[], data: ControlSnapshot): RegisterReport {
  const byReference = new Map<string, RegisterRow[]>();
  let expected = 0n;
  for (const row of register) {
    const group = byReference.get(row.reference);
    if (group) group.push(row);
    else byReference.set(row.reference, [row]);
    expected += BigInt(row.amount);
  }
  const holds = new Map<string, Payment>();
  for (const p of data.payments) {
    if (p.status === "pending" || p.status === "approved") holds.set(p.reference, p);
  }
  const exceptions: RegisterReport["rows"] = [];
  const matches: RegisterReport["rows"] = [];
  for (const reference of new Set([...byReference.keys(), ...holds.keys()])) {
    const rows = byReference.get(reference) ?? [];
    const payment = holds.get(reference) ?? null;
    const issues: RegisterIssue[] = [];
    if (rows.length > 1) issues.push("duplicate");
    if (!payment) issues.push("missing");
    else if (!rows.length) issues.push("unlisted");
    else {
      if (rows.some(r => r.amount !== payment.amount)) issues.push("amount");
      if (rows.some(r => r.recipient !== payment.recipient)) issues.push("recipient");
    }
    const output = issues.length ? exceptions : matches;
    output.push({ reference, expected: rows, payment, issues });
  }
  return {
    asOf: data.now, mandate: data.mandate.version, held: data.held, expected: String(expected),
    matched: matches.length, exceptions: exceptions.length, authorizesExecution: false,
    rows: [...exceptions, ...matches],
  };
}
