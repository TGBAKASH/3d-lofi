import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";
import { calculateCase, cash, exampleCase, exportCase, signedCash } from "../apps/web/src/risk/case.ts";

await runBrowserTest("depth-instrument", async ({page,go,button,click,field,shot,requests,liveReads}) => {
  assert(!liveReads, "Use offline books only.");
  const instrument = page.getByRole("region", {name:"Bid depth"});
  const rail = instrument.locator(".book-rail");
  const scenarios=page.getByRole("table",{name:"Sale scenarios"});
  const chosen=scenarios.getByRole("row").filter({hasText:"Selected split"});
  const selected = async (bid, values) => {
    await rail.getByText("Bid "+bid+" · USDC", {exact:true}).waitFor();
    assert.deepEqual(await rail.locator("b").allTextContents(), values);
  };
  const load = async (data) => {
    await page.locator(".source-tools input[type=file]").setInputFiles({
      name:"sample.json", mimeType:"application/json", buffer:Buffer.from(exportCase(data, Date.now())),
    });
    await click("Replace case");
  };
  const check = async (name) => {
    await instrument.evaluate(node => node.scrollIntoView({block:"start"}));
    assert.equal(await page.locator(".desk-nav").evaluate(el => el.getBoundingClientRect().top),0,name+" moved navigation");
    const overflow = await instrument.locator("div, button, span, b").evaluateAll(nodes => nodes
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
      .map(node => [node.className, node.scrollWidth, node.clientWidth]));
    assert.deepEqual(overflow, [], name+" overflow: "+JSON.stringify(overflow));
    await shot(name);
  };
  await go("risk");
  await click("Overhead view");
  await click("2D");
  const data = exampleCase();
  data.source = {kind:"manual", bids:Array.from({length:200}, (_,i) => ({
    price:((2000-i)/1000).toFixed(3), size:"5000",
  }))};
  await load(data);
  await selected("1–12", ["2–1.989","55,000","0","5,000"]);
  // Group totals cannot be loss-tested as though they belonged to one price.
  assert.equal(await instrument.locator(".depth-loss-link").count(),0);
  await button("Inspect bids 1–12").press("Enter");
  assert.equal(await instrument.locator(".book-projection button").count(),12);
  await selected(1, ["2","0","0","5,000"]);
  await button("Next bid").press("Space");
  await selected(2, ["1.999","5,000","0","0"]);
  await click("Inspect bid 12");
  await selected(12, ["1.989","5,000","0","0"]);
  await click("Next bid");
  await selected(1, ["2","0","0","5,000"]);
  await click("All 200 prices");
  await click("Inspect bid group 8");
  await selected("88–100", ["1.913–1.901","65,000","0","0"]);
  await check("01-groups");
  await click("Inspect bids 88–100");
  await click("Inspect bid 96");
  await selected(96, ["1.905","5,000","0","0"]);
  await field("Allocated outside").fill("32000");
  await selected(96, ["1.905","0","5,000","0"]);
  await click("Inspect bid 95");
  await selected(95, ["1.906","3,000","2,000","0"]);
  await field("Allocated outside").fill("32001");
  await selected(95, ["1.906","—","5,000","0"]);
  await chosen.getByRole("cell",{name:"Check split",exact:true}).waitFor();
  await scenarios.getByRole("row").filter({hasText:"Least outside"}).getByRole("cell",{name:"No fit",exact:true}).waitFor();
  await rail.getByText("Available", {exact:true}).waitFor();
  assert.equal(await instrument.locator(".depth-loss-link").count(),0);
  await field("Allocated outside").fill("32000");
  await check("02-levels");
  await click("Test loss at 1.906 USDC/SUI");
  await page.locator("#bid-loss:focus").waitFor();
  await page.getByText("Bid 95 · 1.906 USDC/SUI", {exact:true}).waitFor();
  await click("3D");
  const canvas = instrument.locator(".book-model[data-ready=true] canvas");
  await canvas.scrollIntoViewIfNeeded();
  await selected(95, ["1.906","3,000","2,000","0"]);
  assert.equal(await button("Overhead view").getAttribute("aria-pressed"),"true");
  // The overhead camera aligns the centre of the rendered bed with bid 94.
  await canvas.click();
  await selected(94, ["1.907","5,000","0","0"]);
  await check("03-picked");
  await page.setViewportSize({width:320,height:760});
  await check("04-narrow");
  await canvas.evaluate(el => el.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
  await button("Retry 3D").waitFor();
  await selected(94, ["1.907","5,000","0","0"]);
  await click("All 200 prices");
  await selected("88–100", ["1.913–1.901","38,000","27,000","0"]);
  assert.equal(await button("Inspect bid group 8").getAttribute("aria-pressed"), "true");
  await click("Inspect bid group 16");
  await click("Inspect bids 188–200");
  await click("Previous bid");
  await selected(200, ["1.801","0","5,000","0"]);
  await check("05-last-price");
  const extreme = exampleCase();
  extreme.source = {kind:"manual", bids:Array.from({length:200}, (_,i) => ({
    price:"999999999999."+String(999999999999-i), size:"18446744073.7",
  }))};
  await load(extreme);
  await button("Inspect bids 1–12").waitFor();
  await check("06-narrow-extreme");
  await click("Inspect bids 1–12");
  await click("Next bid");
  await selected(2, ["999,999,999,999.999999999998","500,000","18,446,244,073.7","0"]);
  await check("07-narrow-level");
  const split = calculateCase(extreme).allocation(0n);
  await scenarios.locator("td small").first().waitFor();
  assert.equal(await scenarios.getByRole("columnheader").count(),3);
  assert.equal(await scenarios.getByRole("rowheader").count(),5);
  assert.equal(await scenarios.getByRole("cell").count(),10);
  await chosen.getByRole("cell",{name:cash(split.net),exact:true}).waitFor();
  await chosen.getByRole("cell",{name:signedCash(split.margin),exact:true}).waitFor();
  for (const width of [320,390,1024,1440]) {
    await page.setViewportSize({width,height:width<500?760:900});
    await page.locator(".desk-cases").evaluate(node=>node.scrollIntoView({block:"start"}));
    await page.waitForFunction(()=>[...document.querySelectorAll(".scenario-value")].every(el=>
      el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1));
    const issues=await page.locator(".desk-main,.desk-cases,.desk-cases table,.desk-cases tbody tr,.scenario-value").evaluateAll(nodes =>
      nodes.filter(el=>el.scrollWidth>el.clientWidth+1 ||
        (el.classList.contains("scenario-value") && el.clientHeight>parseFloat(getComputedStyle(el).lineHeight)+1))
        .map(el=>[el.className,el.clientWidth,el.scrollWidth]));
    assert.deepEqual(issues,[],width+"px scenario overflow or broken amount");
    if(width===320) await shot("08-extreme-scenarios");
  }
  await page.setViewportSize({width:320,height:760});
  await load(exampleCase());
  await selected(1, ["2","0","0","200,000"]);
  await scenarios.locator("td small").first().waitFor({state:"hidden"});
  await chosen.getByRole("cell",{name:"988,290.70",exact:true}).waitFor();
  await page.locator(".desk-cases").evaluate(node=>node.scrollIntoView({block:"start"}));
  await shot("09-standard-scenarios");
  assert.equal(await instrument.locator(".depth-zoom").count(),0);
  assert.deepEqual(requests.filter(r=>!r.startsWith("GET ") || r.includes("market/")), []);
});
