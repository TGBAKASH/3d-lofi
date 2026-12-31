import assert from "node:assert/strict";
import test from "node:test";
import type { ControlSnapshot, Payment } from "../../../packages/policy/src/mandate.ts";
import { parseRegister, reconcileRegister, type RegisterRow } from "../src/control/register.ts";

const header = "reference,recipient,amount_sui";
const address = "0x" + "0".repeat(62) + "ab";
const other = "0x" + "de".repeat(32);
const max = "18446744073709551615";
const csv = (...rows: string[]) => [header, ...rows].join("\n");
const entry = (reference: string, amount = "1", recipient = address): RegisterRow => ({ reference, recipient, amount });

test("BOM, CRLF, optional quotes, whitespace and blank lines preserve normalized entries in file order", () => {
  const source = [
    '\uFEFF"ReFeReNcE", "RECIPIENT" , Amount_Sui ',
    "  ",
    ' "Z9/ab_c-2" , "0xAb" , "0.000000001" ',
    "",
    " abc , " + other + " , 4.2 ",
    "1".repeat(40) + ",0x00AB,42",
    "",
  ].join("\r\n");
  assert.deepEqual(parseRegister(source), [
    entry("Z9/AB_C-2"), entry("ABC", "4200000000", other), entry("1".repeat(40), "42000000000"),
  ]);
});

test("decimal SUI is converted exactly across the safe-integer boundary up to the final u64 MIST", () => {
  assert.deepEqual(parseRegister(csv(
    "LO1,0xab,9007199.254740992",
    "LO2,0xab,9007199.254740993",
    "MAX,0xab,18446744073.709551615",
  )), [entry("LO1", "9007199254740992"), entry("LO2", "9007199254740993"), entry("MAX", max)]);
  for (const amount of [
    "", "0", "0.000000000", ".1", "1.", "0.0000000001", "1.1234567890", "+1", "-1", "1e9",
    "0x10", "NaN", "Infinity", "1 000", '"1,000"', '"1,5"', "18446744073.709551616", "18446744074",
  ]) assert.throws(() => parseRegister(csv("BAD,0xab," + amount)), "Unexpectedly accepted " + amount);
});

test("invalid headers and broken CSV cannot produce a partial register", () => {
  const valid = "GOOD,0xab,1";
  for (const first of [
    "", "reference,amount_sui,recipient", "recipient,recipient,amount_sui", "reference,recipient,amount",
    "reference;recipient;amount_sui", "reference,recipient,amount_sui,extra", "reference,recipıent,amount_sui",
  ]) assert.throws(() => parseRegister(first + "\n" + valid));
  for (const bad of [
    "BAD,0xab", "BAD,0xab,2,", ",,", '"BAD,0xab,2', '"BAD"x,0xab,2', 'B"AD,0xab,2',
    '"B""AD",0xab,2', '"B\nAD",0xab,2', "BAD,,2", "BAD,0xab,", "\uFEFFBAD,0xab,2", header,
  ]) assert.throws(() => parseRegister(csv(valid, bad, "END,0xab,3")), "Unexpectedly accepted " + bad);
  assert.throws(() => parseRegister(""));
  assert.throws(() => parseRegister(csv("", "   ")));
});

test("references and addresses follow the queue grammar before normalization", () => {
  // Some non-ASCII letters turn into ordinary ASCII identifiers after uppercasing.
  for (const ref of ["", "ab", "A".repeat(41), "-AB", "_AB", "/AB", "A B", "A.B", "Aß", "AıB", "A\u200bB", "=123"]) {
    assert.throws(() => parseRegister(csv(ref + ",0xab,1")), "Unexpectedly accepted reference " + ref);
  }
  for (const recipient of ["0x", "0x0", "0x" + "0".repeat(64), "ab", "0x1g", "0x" + "a".repeat(65), "0x1 2"]) {
    assert.throws(() => parseRegister(csv("BAD," + recipient + ",1")), "Unexpectedly accepted address " + recipient);
  }
});

test("the 500-row cap ignores blank lines but counts repeated references separately", () => {
  const rows = Array.from({ length: 500 }, () => "ABC,0xab,1");
  assert.equal(parseRegister(csv("", ...rows, "", "  ")).length, 500);
  assert.throws(() => parseRegister(csv(...rows, "ABC,0xab,1")));
  assert.throws(() => parseRegister(csv("ABC,0xab,1", " ".repeat(1_048_576))));
});

const now = 1_800_000_000_000;
const version = "TEST-mandate";
function payment(row: RegisterRow, status: Payment["status"] = "pending"): Payment {
  return {
    ...row, id: "id-" + row.reference, status, purpose: "Invoice payment", policy: version,
    createdAt: now - 120_000, expiresAt: status === "expired" ? now : now + 480_000,
    maker: { id: "m", name: "Maker", role: "maker" }, version: status === "pending" ? 1 : 2,
    required: ["treasury"], approvals: status === "approved" ? [{ id: "t", name: "Treasury", role: "treasury" }] : [],
  };
}
function snapshot(held: string, ...payments: Payment[]): ControlSnapshot {
  return {
    mode: "team", actor: { id: "a", name: "Reader", role: "auditor" }, now, held, payments,
    mandate: { version, limit: max, perRequest: max, dualAt: max, ttlMs: 600_000,
      recipients: [{ name: "A", address }, { name: "B", address: other }] },
    events: [], authorizesExecution: false,
  };
}

test("only active reservations count and the report retains the exact snapshot without changing inputs", () => {
  const rows = parseRegister(csv("APP,0xAB,0.5", "PEN,0xab,0.000000001"));
  const data = snapshot("500000001", payment(rows[1]!), payment(rows[0]!, "approved"),
    payment(entry("REJ"), "rejected"), payment(entry("EXP"), "expired"),
    payment(entry("WDN"), "withdrawn"), payment(entry("INV"), "invalidated"));
  const before = structuredClone({ rows, data });
  const result = reconcileRegister(rows, data);
  assert.deepEqual({ rows, data }, before);
  const { rows: findings, ...summary } = result;
  assert.deepEqual(summary, {
    asOf: now, mandate: version, expected: "500000001", held: "500000001",
    matched: 2, exceptions: 0, authorizesExecution: false,
  });
  assert.equal(findings.length, 2);
  for (const row of rows) {
    const p = data.payments.find(p => p.reference === row.reference);
    assert.deepEqual(findings.find(f => f.reference === row.reference),
      { reference: row.reference, payment: p, expected: [row], issues: [] });
  }
});

test("equal gross totals can hide opposite one-MIST differences and a changed recipient", () => {
  const rows = [entry("AAA", "7"), entry("BBB", "9007199254740993"), entry("CCC", "3", other), entry("DDD", "2")];
  const data = snapshot("9007199254741005",
    payment(rows[0]!), payment(entry("BBB", "9007199254740992", other)),
    payment(entry("CCC", "4", other)), payment(entry("DDD", "2", other), "approved"));
  const result = reconcileRegister(rows, data);
  assert.equal(result.expected, result.held);
  assert.equal(result.matched, 1);
  assert.equal(result.exceptions, 3);
  assert.equal(result.rows.at(-1)?.reference, "AAA");
  assert.deepEqual(Object.fromEntries(result.rows.map(r => [r.reference, [...r.issues].sort()])), {
    AAA: [], BBB: ["amount", "recipient"], CCC: ["amount"], DDD: ["recipient"],
  });
});

test("a closed request is missing and a different active reference with equal amount and recipient is unlisted", () => {
  const expected = entry("OLD");
  const current = payment(entry("NEW"), "approved");
  const data = snapshot("1", payment(expected, "expired"), current);
  const result = reconcileRegister([expected], data);
  assert.equal(result.exceptions, 2);
  assert.equal(result.matched, 0);
  assert.deepEqual(result.rows.find(r => r.reference === "OLD"),
    { reference: "OLD", expected: [expected], payment: null, issues: ["missing"] });
  assert.deepEqual(result.rows.find(r => r.reference === "NEW"),
    { reference: "NEW", expected: [], payment: current, issues: ["unlisted"] });
});

test("duplicate references retain each occurrence and gross totals can exceed u64", () => {
  const rows = parseRegister(csv("dup,0xab,0.000000001", "DUP,0x00ab,0.000000001",
    "Dup," + other + ",18446744073.709551615"));
  const active = payment(rows[0]!);
  const report = reconcileRegister(rows, snapshot("1", active));
  assert.equal(report.expected, "18446744073709551617");
  assert.equal(report.held, "1");
  assert.equal(report.matched, 0);
  assert.equal(report.exceptions, 1);
  assert.equal(report.rows.length, 1);
  const finding = report.rows[0]!;
  assert.deepEqual(finding.expected, rows);
  assert.deepEqual(finding.payment, active);
  assert.deepEqual([...finding.issues].sort(), ["amount", "duplicate", "recipient"]);
  const identical = reconcileRegister(rows.slice(0, 2), snapshot("1", active));
  assert.deepEqual(identical.rows[0]!.issues, ["duplicate"]);
  const absent = reconcileRegister(rows, snapshot("0"));
  assert.deepEqual([...absent.rows[0]!.issues].sort(), ["duplicate", "missing"]);
  assert.equal(absent.exceptions, 1);
});

test("disjoint full books yield all 1,000 findings without truncating either side", () => {
  const rows = parseRegister(csv(...Array.from({ length: 500 }, (_, i) => "REG-" + i + ",0xab,1")));
  const holds = Array.from({ length: 500 }, (_, i) => payment(entry("QUE-" + i, String(i + 1))));
  const report = reconcileRegister(rows, snapshot("125250", ...holds));
  assert.equal(report.expected, "500000000000");
  assert.equal(report.exceptions, 1000);
  assert.equal(report.matched, 0);
  assert.equal(new Set(report.rows.map(r => r.reference)).size, 1000);
  assert.equal(report.rows.filter(r => r.issues.includes("missing")).length, 500);
  assert.equal(report.rows.filter(r => r.issues.includes("unlisted")).length, 500);
});
