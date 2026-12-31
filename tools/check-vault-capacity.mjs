import assert from "node:assert/strict";
import { GrpcTypes as rpc } from "@mysten/sui/grpc";
import { vaultStruct } from "../apps/web/src/lib/networkData.ts";
import { runBrowserTest } from "./browser-fixture.mjs";
import { createSuiFixture } from "./sui-fixture.mjs";

// Keep the general SDK fixture unchanged. Only alter the values inside the
// synthetic vault payload to exercise an almost exhausted shared period.
const fixture = createSuiFixture();
let patch = { spentToday: "1800000000" };
let unavailable = false;
const sui = {
  request(path, body) {
    const method = path.split("/").at(-1);
    if (method !== "GetObject" && method !== "BatchGetObjects") return fixture.request(path, body);
    if (unavailable) return fixture.request(path, Buffer.alloc(0));
    const wire = fixture.request(path, body);
    if (wire[0] !== 0) return wire;
    const end = 5 + wire.readUInt32BE(1);
    const message = rpc[method + "Response"].fromBinary(wire.subarray(5,end));
    const objects = message.objects ? message.objects.map(o => o.result.object) : [message.object];
    for (const item of objects) if (item?.objectId === fixture.vaultId) {
      const values = vaultStruct.parse(item.contents.value);
      item.contents.value = vaultStruct.serialize({...values,...patch}).toBytes();
    }
    const next = rpc[method + "Response"].toBinary(message);
    assert.equal(next.length, end - 5);
    return Buffer.concat([wire.subarray(0,5),next,wire.subarray(end)]);
  },
};

await runBrowserTest("vault-capacity",async ({page,go,visible,field,button,click,shot,requests,liveReads}) => {
  assert(!liveReads, "The capacity rehearsal only uses the in-memory fixture.");
  const at = Date.UTC(2026,11,25,23,59,45);
  await page.clock.setFixedTime(at);
  const panel = page.locator(".vault-capacity");
  const summary = panel.locator("summary");
  const amount = field("Vault payment in SUI");
  const path = panel.getByRole("combobox", {name:"Vault payment path",exact:true});
  const result = panel.locator(".capacity-result");
  const saved = () => page.evaluate(() => localStorage.getItem("lofi-citadel-v1"));
  const reads = () => requests.filter(req => req.startsWith("POST "));
  const grantReads = () => requests.filter(req => req.endsWith("/ListDynamicFields")).length;
  const check = async (...parts) => {
    const body = await panel.innerText();
    for (const part of parts) assert(body.includes(part),"Missing " + part + " in " + body);
    assert(!/undefined|NaN|Infinity/.test(body));
  };
  const capture = async id => {
    await panel.evaluate(el => el.scrollIntoView({block:"start"}));
    await page.evaluate(() => document.fonts.ready);
    const overflow = await panel.locator("div, p, dl, dt, dd, button, label, span").evaluateAll(nodes =>
      nodes.filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map(el => [el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[],"Capacity overflow " + JSON.stringify(overflow));
    await shot(id);
  };

  await go("ops/treasury");
  await visible("Vault balance");
  const initial = await saved();
  assert.equal(await amount.count(),0);
  assert.equal(grantReads(),0);
  const initialReads = reads();
  await summary.press("Enter");
  await amount.waitFor();
  assert.equal(await amount.inputValue(),"");
  await check("Owner withdrawal", "0.2 SUI", "0.5 SUI", "2026-12-26 00:00:00.000 UTC", "still ahead");
  await click("Use stored maximum");
  assert.equal(await amount.inputValue(),"0.2");
  await check("Fits both periods", "200000000 MIST", "2.3 SUI", "1.8 SUI");
  await click("Add 1 MIST");
  assert.equal(await amount.inputValue(),"0.200000001");
  await check("Fits only in a new period", "Shared allowance is short by 0.000000001 SUI (1 MIST)",
    "2.299999999 SUI", "1.799999999 SUI");
  assert.equal(await panel.getByText("Allowance left in stored period").count(),0);
  await capture("01-one-mist");
  await page.clock.setFixedTime(at + 15_000);
  await panel.getByText(/That time has passed/).waitFor();
  await check("Fits only in a new period", "0.2 SUI of 2 SUI");
  await click("Use reset maximum");
  assert.equal(await amount.inputValue(),"0.5");
  await click("Add 1 MIST");
  await check("Exceeds the limits", "Vault transfer limit is short by 0.000000001 SUI (1 MIST)");
  assert.equal(await panel.getByText("Balance after payment").count(),0);
  for (const raw of ["0","-1","1e1","1.1234567899","18446744073.709551616","0".repeat(37) + "0.21"]) {
    await amount.fill(raw);
    assert.equal(await amount.inputValue(),raw);
    assert.equal(await amount.getAttribute("aria-invalid"),"true");
    assert.equal(await result.count(),0);
    assert(await button("Add 1 MIST").isDisabled());
  }
  await amount.fill("0.1");
  assert.deepEqual(reads(), initialReads,"Opening and editing the rehearsal must not issue network reads");
  assert.deepEqual(await saved(),initial);

  fixture.state.grants = "mixed";
  await click("Read grants");
  await visible("1 enabled · 2 total");
  const withGrants = reads();
  await path.selectOption(fixture.agent);
  await check(fixture.agent,"Within legacy bounds only","Agent limit 0.1 SUI","0.4 SUI is excluded");
  await click("Add 1 MIST");
  await check("Agent transfer cap is short by 0.000000001 SUI (1 MIST)");
  await capture("02-agent-limit");
  await path.selectOption(fixture.disabledAgent);
  await check("This grant is disabled.", "Spending disabled");
  assert(await button("Use stored maximum").isDisabled());
  assert.deepEqual(reads(),withGrants);
  await path.selectOption(fixture.agent);

  await page.clock.setFixedTime(at + 75_000);
  await panel.getByText(/Refresh the vault/).waitFor();
  assert.equal(await result.count(),0);
  assert.equal(await panel.locator(".vault-ceilings").count(),0);
  await click("Refresh vault");
  await panel.getByText(/Refresh the grants/).waitFor();
  assert.equal(await amount.inputValue(),"0.100000001");
  assert.equal(await path.inputValue(),fixture.agent);
  assert.equal(await result.count(),0);
  await capture("03-stale-grant");
  fixture.state.grants = "invalid";
  await click("Refresh grants");
  await visible(/Could not verify the full grant list/);
  assert.equal(await result.count(),0);
  assert.equal(await path.inputValue(),fixture.agent);
  fixture.state.grants = "empty";
  await click("Retry grants");
  await visible("No agent grants found");
  await check("missing from the latest verified list");
  assert.equal(await result.count(),0);
  await path.selectOption("");
  await check("Fits both periods");

  fixture.state.paused = true;
  await click("Refresh vault");
  await panel.getByText(/Vault paused/).waitFor();
  await check("Spending disabled","Neither payment path can spend.");
  assert(await button("Use stored maximum").isDisabled());
  unavailable = true;
  await click("Refresh vault");
  await visible(/Could not verify this vault/);
  await check("Refresh the selected vault");
  assert.equal(await result.count(),0);
  unavailable = false;
  fixture.state.paused = false;
  const max = "18446744073709551615";
  patch = {balance:max, dailyLimit:max, perTxLimit:max, spentToday:"1"};
  await click("Refresh vault");
  await visible("Vault balance");
  await click("Use stored maximum");
  await check("18446744073.709551614 SUI","Fits both periods");
  await click("Add 1 MIST");
  await check("18446744073.709551615 SUI","Fits only in a new period","(1 MIST)");
  assert(await button("Add 1 MIST").isDisabled());
  await capture("04-u64");
  for (const width of [1100, 810, 390, 320]) {
    await page.setViewportSize({width,height:width < 500 ? 780 : 900});
    await capture("05-vault-" + width);
  }
  fixture.state.grants = "many";
  await click("Refresh grants");
  await visible("37 enabled · 57 total");
  await path.selectOption(fixture.agent);
  await amount.fill(".1");
  await capture("06-mobile-agent");
  await click("Change vault");
  assert.equal(await panel.count(),0);
  await field("Vault object ID").fill(fixture.otherVaultId);
  await click("Preview vault");
  await visible("Paused");
  assert.equal(await panel.count(),0);
  await click("Cancel");
  await visible("Vault balance");
  await summary.press("Enter");
  await amount.waitFor();
  assert.equal(await amount.inputValue(),"");
  assert.equal(await path.inputValue(),"");
  assert.deepEqual(await saved(),initial);
  assert.equal(grantReads(),5);
  assert(!reads().some(req => !/\/(GetObject|BatchGetObjects|ListDynamicFields)$/.test(req)), JSON.stringify(reads()));
}, {sui});
