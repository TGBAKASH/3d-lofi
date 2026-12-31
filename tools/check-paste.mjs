import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";

await runBrowserTest("paste", async ({page,context,origin,go,field,click,button,visible,shot,requests}) => {
  // A fresh headless Chromium context, synthetic values only. Pasting through
  // the browser catches native truncation that setting input.value misses.
  await context.grantPermissions(["clipboard-read","clipboard-write"], {origin});
  const paste = async (target, value) => {
    await target.focus();
    await page.evaluate(value => navigator.clipboard.writeText(value), value);
    await target.press("ControlOrMeta+a");
    await target.press("ControlOrMeta+v");
    const actual = await target.inputValue();
    assert.equal(actual.length,value.length, "Pasted value was shortened");
    assert.equal(actual,value);
  };
  const disabled = async (...names) => {
    for (const name of names) assert(await button(name).isDisabled(), name + " should be disabled");
  };
  const fits = async id => {
    const wide = await page.locator(".desk-main,.control-bay,.desk-parameters,.desk-dialog,.desk-number,.request-row,.library-inner")
      .evaluateAll(rows => rows.filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+2).map(e=>e.className));
    await shot(id);
    assert.deepEqual(wide,[]);
  };
  await go("ops/gate");
  const amount = field("Amount in SUI"), recipient = field("Recipient");
  const original = await recipient.inputValue();
  assert.equal(original.length,66);
  const longAmount = "0".repeat(31)+"10";
  await paste(amount,longAmount);
  await visible(/at most 32 characters/);
  assert.equal(await amount.getAttribute("aria-invalid"),"true");
  await page.locator(".plan-library summary").click();
  await disabled("Review in Tribunal","Save a copy","Export JSON");
  await fits("01-draft");
  await paste(amount,"1e1");
  await disabled("Review in Tribunal");
  await paste(amount,"0.75");
  await paste(recipient,original+"9");
  await visible(/Check the full recipient/);
  await disabled("Review in Tribunal","Save a copy","Export JSON");
  await page.setViewportSize({width:320,height:640});
  await recipient.scrollIntoViewIfNeeded();
  await fits("02-recipient-320");
  await paste(recipient,original);
  await paste(field("Plan name"),"A".repeat(64)+"B");
  await disabled("Save a copy","Export JSON");
  await visible(/at most 64 characters for the plan name/);
  await fits("03-name-320");
  await paste(field("Plan name"),"Saved after correction");
  assert(await button("Save a copy").isEnabled());
  assert(await button("Review in Tribunal").isEnabled());
  await page.setViewportSize({width:1366,height:860});
  await click("View in 3D");
  await page.locator(".citadel-canvas canvas").waitFor({timeout:40_000});
  await page.locator(".world-loading").waitFor({state:"hidden",timeout:45_000});
  await paste(recipient,original+" trailing words");
  await disabled("Review in Tribunal");
  await fits("04-gate");
  await click("Operations");
  assert.equal(await recipient.inputValue(),original+" trailing words");
  await disabled("Review in Tribunal");
  await go("risk");
  const tooLong = "0".repeat(39)+"12";
  for (const name of ["Sale size","Reference price","Cost reserve","Allocation step","Withdraw from the front","Outside price","Outside size limit","Allocated outside","Exchange fee","Loss tolerance"]) {
    const control = field(name);
    const was = await control.inputValue();
    await paste(control,/fee|tolerance/.test(name)?"000100":tooLong);
    assert.equal(await control.getAttribute("aria-invalid"),"true");
    await disabled("Print","Export case");
    await paste(control,was);
    assert(await button("Print").isEnabled(), "Correction failed in "+name);
  }
  await paste(field("Cut percentage"),"100.001");
  await field("Cut percentage").blur();
  await visible(/Use a cut from 0 to 100%/);
  await disabled("Print","Export case");
  assert.equal(await field("Cut percentage").inputValue(),"100.001");
  await fits("05-cut");
  await page.setViewportSize({width:320,height:680});
  await click(/^Edit parameters/);
  await field("Cut percentage").scrollIntoViewIfNeeded();
  await fits("06-cut-320");
  await paste(field("Cut percentage"),"0");
  assert(await button("Export case").isEnabled());
  await click("Edit bids");
  const dialog = page.getByRole("dialog"), mark = dialog.locator("input"), bids = dialog.locator("textarea");
  await paste(mark,tooLong);
  await click("Preview bids");
  await visible(/40 characters for the reference price/);
  await paste(mark,"2");
  await paste(bids,"2, 1".padEnd(32000," ")+"5");
  await click("Preview bids");
  await visible(/fewer than 32,000 characters/);
  await fits("07-bids-320");
  await paste(bids,"2, 1000\n1.9, 500");
  await click("Preview bids");
  await click("Use edited bids");
  await visible("Manual book");
  assert(await button("Export case").isEnabled());
  assert.equal(await page.evaluate(()=>localStorage.getItem("lofi-citadel-v1")),null);
  assert.equal(await page.evaluate(()=>localStorage.getItem("lofi-citadel-plans-v1")),null);
  assert(!requests.some(r=>r.startsWith("POST ")));
});
