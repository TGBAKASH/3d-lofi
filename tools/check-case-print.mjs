import assert from "node:assert/strict";
import { join } from "node:path";
import { runBrowserTest } from "./browser-fixture.mjs";
import { exampleCase, noShock, POOL_ID, TRADE_SOURCE } from "../apps/web/src/risk/case.ts";

await runBrowserTest("case-print", async ({ page, go, click, out, liveReads }) => {
  assert(!liveReads, "The print suite only uses local fixtures.");
  const at = Date.UTC(2026, 11, 26, 15);
  await page.clock.setFixedTime(at);
  const report = page.locator(".case-report");
  const body = report.locator(".report-ledger tbody");
  const load = async inputs => {
    await page.locator(".source-tools input[type=file]").setInputFiles({
      name: "test-case.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({schema: "lofi.citadel.execution-case.v1", inputs})),
    });
    await click("Replace case");
  };
  async function capture(name, count, expected, format = "A4") {
    await report.waitFor({state:"detached"});
    assert.equal(await page.locator(".depth-audit tbody tr").count(), Math.min(count, 8));
    await page.evaluate(() => document.fonts.ready);
    // First exercise the actual beforeprint event with the screen still active.
    const pdf = await page.pdf({path:join(out, name + ".pdf"), format, printBackground:false});
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    const pages = pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length;
    assert(pages >= 2 && pages <= 10, name + " had " + pages + " pages");
    await report.waitFor({state:"detached"});
    await page.emulateMedia({media:"print"});
    await report.waitFor();
    assert(!await page.locator(".desk-main").isVisible());
    assert(!await page.locator(".desk-nav").isVisible());
    assert.equal(await body.locator("tr").count(), count);
    const content = await report.innerText();
    for (const part of expected) assert(content.includes(part), name + " missing " + part + " in " + content);
    assert(!/undefined|NaN|Infinity/.test(content));
    const overflowing = await report.locator("section,dl,dd,td,th,p").evaluateAll(nodes =>
      nodes.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.textContent));
    assert.deepEqual(overflowing, []);
    // Remove the override so the next PDF can switch back to print itself.
    await page.emulateMedia({media:null});
    await report.waitFor({state:"detached"});
    console.log(name, pages, "pages,", count, "ledger rows");
  }
  await go("risk");
  await page.locator(".sale-outcome").waitFor();
  await page.setViewportSize({width:700, height:900});
  await capture("example", 7, ["Below floor", "988,290.70", "990,000.00", "32,000", "15.17%"]);
  await click("Test minimum");
  await capture("minimum", 7, ["Meets floor", "990,016.46", "+16.46", "468,000"], "Letter");
  const snapshot = {
    schema:"citadel.market.v1", poolId:POOL_ID, observedAt:at-101000, fetchedAt:at-100000,
    bids:Array.from({length:50}, (_, i) => ({price:((1000-i)/1000).toFixed(3),size:"300.1"})),
    referencePrice:"1.001", bestAsk:"1.002",
    independent:{source:TRADE_SOURCE, price:"1.0004", observedAt:at-174500},
  };
  await load({...exampleCase(), source:{kind:"snapshot",snapshot}});
  await capture("incomplete", 50, ["Insufficient depth", "485,295.1 SUI unfilled", "Unverified file",
    "14:58:19.000 UTC", "14:58:20.000 UTC", "14:57:05.500 UTC", "Historical comparison only.", "0.951"]);
  const large = exampleCase();
  large.shock = noShock;
  large.allocation = "10000000000.2";
  large.ticket = {
    ...large.ticket, quantity:"18446744073.7", lotSize:"0.1", referencePrice:"999999999999.999999999999",
    fixedCostUSDC:"18446744073709.551615", outsidePrice:"999999999999.999999999999",
    outsideCapacity:"18446744073.709551615",
  };
  large.source = {kind:"manual", bids:Array.from({length:200}, (_, i) => ({
    price:"999999999999." + String(999999999999-i), size:"18446744073.7",
  }))};
  await load(large);
  await capture("extreme", 200, ["999,999,999,999.9999999998", "18,446,744,073.709551615", "18,446,744,073,709.551615"], "Letter");
  const tiny = exampleCase();
  tiny.ticket = {...tiny.ticket, quantity:"1", lotSize:"0.1"};
  tiny.allocation = "0.9";
  await load(tiny);
  await capture("subminimum", 7, ["Below book minimum", "0.1 SUI unfilled", "0.9 of 1 SUI total"]);
  const boundary = exampleCase();
  boundary.ticket = {...boundary.ticket, quantity:"10", lotSize:"0.1", outsideCapacity:"0.1", fixedCostUSDC:"0"};
  boundary.allocation = "0.1";
  boundary.ticket.referencePrice = "1";
  await load(boundary);
  await capture("any-positive", 7, ["Any positive quote", "9.9 SUI requested on book"]);
  boundary.ticket.referencePrice = "1000000000000";
  await load(boundary);
  await capture("out-of-range", 7, ["Above the supported price range", "No passing split"]);
});
