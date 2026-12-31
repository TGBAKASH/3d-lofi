import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runBrowserTest } from "./browser-fixture.mjs";
import { exampleCase, exportCase, importCase, MAX_CASE, noShock, POOL_ID } from "../apps/web/src/risk/case.ts";

await runBrowserTest("depth-resilience", async ({ page, go, click, button, field, shot, requests, liveReads }) => {
  assert(!liveReads, "The loss comparisons use only offline inputs.");
  const now = Date.UTC(2026, 11, 26, 18);
  await page.clock.setFixedTime(now);
  const panel = page.getByRole("region", { name: "What if one bid disappears?" });
  const slider = panel.getByRole("slider");
  const select = panel.getByRole("combobox");
  const details = panel.locator(".loss-evidence");
  async function includes(...values) {
    const text = await panel.innerText();
    for (const value of values) assert(text.includes(value), "Missing " + value + " in " + text);
    assert(!/NaN|undefined|Infinity/.test(text));
  }
  async function capture(id, target = panel) {
    await page.evaluate(() => document.fonts.ready);
    await target.evaluate(node => node.scrollIntoView({block:"start"}));
    assert.equal(await page.locator(".desk-nav").evaluate(el => el.getBoundingClientRect().top), 0, id + " moved the entire page");
    const overflow = await panel.locator("div, h2, p, button, .loss-summary strong").evaluateAll(nodes =>
      nodes.filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
        .map(node => [node.className, node.scrollWidth, node.clientWidth]));
    assert.deepEqual(overflow, [], id + " overflow " + JSON.stringify(overflow));
    await shot(id);
  }
  const load = async (file) => {
    await page.locator(".source-tools input[type=file]").setInputFiles({
      name: "test-case.json", mimeType: "application/json", buffer: Buffer.from(file),
    });
    await click("Replace case");
  };
  await go("risk");
  await panel.waitFor();
  await click("Test remaining bids");
  assert(await panel.evaluate(el => el === document.activeElement));
  assert.equal(await page.evaluate(() => window.scrollY),0);
  await includes("Already failing", "0 of 6 tests", "-16,144.85 USDC margin");
  await capture("01-existing-shortfall");
  await click("Test first passing split before loss");
  await includes("2 of 6 tests", "246 SUI", "245.9", "+0.001175", "-0.005518", "-13,140.37 USDC margin");
  assert.equal(await field("Allocated outside").inputValue(), "32000");
  assert.equal(await panel.locator(".loss-proof-row").count(), 4);
  assert.equal(await panel.locator(".loss-cells i").count(), 6);
  await capture("02-first-failure");
  await slider.press("ArrowRight");
  await includes("Bid 3 · 1.989 USDC/SUI", "279.3", "+0.003672", "-0.002222");
  assert.equal(await select.inputValue(), "1");
  await slider.press("End");
  await includes("Bid 7 · 1.8 USDC/SUI", "Losing it leaves the split unchanged.");
  await button("Lower bid price").waitFor();
  assert(await button("Lower bid price").isDisabled());
  await button("Higher bid price").press("Enter");
  await includes("Bid 6 · 1.89 USDC/SUI");
  await select.selectOption("3");
  await includes("Bid 5 · 1.93 USDC/SUI", "72,412", "48,000 of 120,000");
  await click("Inspect 1.997 USDC/SUI");
  await includes("Bid 2 · 1.997 USDC/SUI");
  await click("2D");
  await click("Inspect bid group 4");
  await click("Test loss at 1.975 USDC/SUI");
  assert(await panel.evaluate(el => el === document.activeElement));
  await includes("Bid 4 · 1.975 USDC/SUI", "366.2");
  const result = page.waitForEvent("download");
  await click("Export case");
  const saved = JSON.parse(await readFile(await (await result).path(), "utf8"));
  const evidence = saved.calculations.singlePriceLoss;
  assert.equal(evidence.smallestBreakingLoss.firstFailure.marginUSDC, "-0.005518");
  assert.equal(evidence.passingFullRemovals, 2);
  await page.emulateMedia({media:"print"});
  const print = page.locator(".report-loss");
  await print.waitFor();
  const printed = await print.innerText();
  for (const text of ["2 of 6 tests", "245.9 SUI", "+0.001175", "246 SUI", "-0.005518"]) assert(printed.includes(text), printed);
  await page.emulateMedia({media:null});
  await print.waitFor({state:"detached"});
  evidence.passingFullRemovals = 6;
  await load(JSON.stringify(saved));
  await includes("2 of 6 tests", "File replay", "Bid 2 · 1.997 USDC/SUI");
  await click("Use book only");
  await click("Clear shocks");
  await includes("6 of 7 tests", "32,000–100,000 SUI", "175,557 SUI");
  await click("Test 32,000 SUI outside");
  await includes("7 of 7 tests", "None at one price", "+16.46 USDC margin");
  await capture("03-common-split");
  await field("Allocated outside").fill("32001");
  await includes("Check the outside allocation");
  assert.equal(await details.count(), 0);
  await field("Allocated outside").fill("32000");
  await field("Cut percentage").fill("100");
  await includes("No bids remain");
  assert.equal(await details.count(), 0);
  const sample = exampleCase();
  sample.shock = noShock;
  sample.source = {kind:"manual", bids:[{price:"3",size:"1.1"},{price:"2",size:"0.9"}]};
  Object.assign(sample.ticket, {quantity:"2",lotSize:"0.1",outsidePrice:"2",outsideCapacity:"2",referencePrice:"1",fixedCostUSDC:"0"});
  await load(exportCase(sample, now));
  await includes("0 of 2 tests", "1.1 SUI unfilled", "0.1 SUI left", "Cannot fill");
  await capture("04-insufficient-depth");
  await field("Allocated outside").fill("1.1");
  await includes("Below minimum", "Already failing");
  await field("Allocated outside").fill("2");
  await includes("The buyer takes the whole sale.", "2 of 2 tests");
  const large = exampleCase();
  large.shock = noShock;
  Object.assign(large.ticket, {
    quantity:"18446744073.7", lotSize:"0.1", referencePrice:"999999999999.999999999999",
    fixedCostUSDC:"18446744073709.551615", outsidePrice:"999999999999.999999999999",
    outsideCapacity:"18446744073.709551615",
  });
  large.source = {kind:"manual", bids:Array.from({length:200}, (_,i) => ({
    price:"999999999999." + String(999999999999-i), size:"18446744073.7",
  }))};
  await load(exportCase(large, now));
  await includes("200 of 200 tests", "Bid 1 · 999,999,999,999.999999999999");
  await slider.press("End");
  await includes("Bid 200 · 999,999,999,999.9999999998");
  assert.equal(await select.inputValue(),"199");
  await slider.press("Home");
  for (const width of [1440, 1024, 701, 600, 390, 320]) {
    await page.setViewportSize({width, height:width < 500 ? 760 : 900});
    await capture("05-large-" + width, details);
  }
  // A valid file can exceed the limit with indentation when the same
  // 200 fills appear in all five scenarios. Its compact export must replay.
  const dense = {
    ...large, ticket:{...large.ticket, referencePrice:"1", outsidePrice:"2"},
    source:{kind:"manual", bids:large.source.bids.map(row => ({
      price:row.price.padStart(40,"0"),size:"92233720.4".padStart(40,"0"),
    }))},
  };
  const file = exportCase(dense, now);
  assert(Buffer.byteLength(file) <= MAX_CASE);
  assert(Buffer.byteLength(JSON.stringify(JSON.parse(file), null, 2)) > MAX_CASE);
  assert.deepEqual(importCase(file), {...dense, imported:true});
  await load(file);
  await includes("0 of 200 tests", "92,233,714.1 SUI unfilled");
  const ticket = exampleCase();
  ticket.allocation = "32000";
  await load(exportCase(ticket,now));
  await includes("2 of 6 tests", "246 SUI");
  await capture("06-phone-summary");
  await capture("07-phone-proof", details);
  let reads = 0;
  await page.route("**/api/market/sui-usdc", async route => {
    reads++;
    assert.equal(route.request().method(), "GET");
    await route.fulfill({json:{
      schema:"citadel.market.v1", poolId:POOL_ID, observedAt:now-1000, fetchedAt:now,
      bids:[{price:"1",size:"50000"},{price:"0.999",size:"60000"}],
      referencePrice:"1.001", bestAsk:"1.002",
    }});
  });
  await click("Load DeepBook");
  await click("Use snapshot");
  await includes("Captured bids", "2 of 2 tests");
  await page.clock.setFixedTime(now+95_000);
  await panel.getByText(/Historical bids/).waitFor();
  assert.equal(reads, 1);
  assert.deepEqual(requests.filter(r => !r.startsWith("GET ")), []);
});
