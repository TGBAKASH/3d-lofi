import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeSuiAddress } from "../../../packages/policy/src/index.ts";
import { decodeGrant, readGrantList, type GrantPage } from "../src/lib/vaultGrants.ts";

const vault = normalizeSuiAddress("0xbeef");
const pkg = normalizeSuiAddress("0xab");
const valueType = pkg + "::citadel::AgentGrant";
const date = 1_780_000_000_000n;

function field(key = "0x42", enabled = true): GrantPage["dynamicFields"][number] {
  const bytes = Buffer.alloc(57);
  const address = Buffer.from(normalizeSuiAddress(key).slice(2), "hex");
  address.copy(bytes);
  bytes[32] = Number(enabled);
  bytes.writeBigUInt64LE(7n, 33);
  bytes.writeBigUInt64LE(18_446_744_073_709_551_615n, 41);
  bytes.writeBigUInt64LE(date, 49);
  return {
    $kind: "DynamicField", fieldId: normalizeSuiAddress("0x101"), type: "0x2::dynamic_field::Field<address," + valueType + ">",
    name: { type: "address", bcs: address }, valueType, value: { type: valueType, bcs: bytes },
  };
}

test("public Vault grant bytes are decoded in Move order without losing integer precision", () => {
  assert.deepEqual(decodeGrant(field(), pkg), {
    agent: normalizeSuiAddress("0x42"), enabled: true, perTxCap: "7", dailyCap: "18446744073709551615", grantedAt: String(date),
  });
  assert.equal(decodeGrant(field("0xab", false), "0xAB").enabled, false);
});

test("unrelated types, wrong key, invalid encodings and out-of-range grant dates are not displayed", () => {
  const f = field();
  const wrongBool = Buffer.from(f.value.bcs); wrongBool[32] = 2;
  const invalidDate = Buffer.from(f.value.bcs); invalidDate.fill(255,49);
  assert.throws(() => decodeGrant(f, vault));
  assert.throws(() => decodeGrant({ ...f, $kind: "DynamicObject", childId: vault }, pkg));
  assert.throws(() => decodeGrant({ ...f, valueType: vault + "::citadel::AgentGrant" }, pkg));
  assert.throws(() => decodeGrant({ ...f, value: { ...f.value, type: pkg + "::other::AgentGrant" } }, pkg));
  assert.throws(() => decodeGrant({ ...f, name: field("0x41").name }, pkg));
  assert.throws(() => decodeGrant({ ...f, name: { ...f.name, type: "vector<u8>" } }, pkg));
  assert.throws(() => decodeGrant({ ...f, name: { ...f.name, bcs: new Uint8Array(31) } }, pkg));
  for (const bcs of [wrongBool, invalidDate, f.value.bcs.slice(1), Buffer.concat([f.value.bcs, Buffer.alloc(1)])]) {
    assert.throws(() => decodeGrant({ ...f, value: { type: valueType, bcs } }, pkg));
  }
});

const end: GrantPage = { dynamicFields: [], hasNextPage: false, cursor: null };
const more: GrantPage = { dynamicFields: [field("0x1", false)], hasNextPage: true, cursor: "second" };

test("grant listing waits for every page, orders enabled addresses first and distinguishes an empty result", async () => {
  assert.deepEqual(await readGrantList(vault, pkg, async () => end), { vaultId: vault, grants: [] });
  const pages: (undefined | string)[] = [];
  const list = await readGrantList(vault, pkg, async cursor => {
    pages.push(cursor);
    return cursor === "second" ? { ...end, dynamicFields: [field()] } : more;
  });
  assert.deepEqual(pages, [undefined, "second"]);
  assert.deepEqual(list.grants.map(g => g.enabled), [true,false]);
  assert.equal(list.vaultId, vault);
});

test("grant list rejects partial, repeated, oversized or contradictory pages and network interruptions", async () => {
  for (const response of [
    { ...more, cursor: null }, { ...end, cursor: "unexpected" }, { ...more, dynamicFields: [] },
    { ...end, dynamicFields: [field(), field()] }, { ...end, dynamicFields: Array(51).fill(field()) },
  ]) await assert.rejects(readGrantList(vault, pkg, async () => response));
  let count = 0;
  await assert.rejects(readGrantList(vault, pkg, async () =>
    ({ ...more, dynamicFields: [], cursor: String(++count) })), /Incomplete/);
  assert.equal(count, 20);
  await assert.rejects(readGrantList(vault, pkg, async cursor => {
    if (cursor) throw new Error("Connection interrupted");
    return more;
  }), /Connection interrupted/);
});
