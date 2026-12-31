import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runBrowserTest } from "./browser-fixture.mjs";
import { POOL_ID, TRADE_SOURCE } from "../apps/web/src/risk/case.ts";

await runBrowserTest("desk",async({page,go,button,click,field,shot,visible,origin,requests,liveReads})=>{
  assert(!liveReads,"The desk suite uses fixed market responses.");
  const pageAt = async(width,height=900)=>page.setViewportSize({width,height});
  const screen=page.locator(".risk-screen");
  const decision=page.locator(".sale-outcome");
  const verdict=async (result,net)=>{
    await decision.getByText(result,{exact:true}).waitFor();
    assert((await decision.innerText()).includes(net),"Expected "+net+" in "+await decision.innerText());
  };
  const measure=async(id,target)=>{
    if(target)await page.locator(target).first().evaluate(el=>el.scrollIntoView({block:"start"}));
    await page.evaluate(()=>document.fonts.ready);
    const overflow=await screen.locator(".desk-nav, .desk-main, .desk-layout, .desk-parameters, .desk-decision, .desk-subpanel, .desk-dialog[open], .book-instrument, .book-rail, .route-curve, .source-line, .risk-output").evaluateAll(
      els=>els.filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+3).map(el=>[el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[],"Overflow in "+id+" "+JSON.stringify(overflow));
    await shot(id);
  };
  const ready3D=()=>page.locator(".book-model[data-ready=true] canvas").waitFor();
  const reset=async()=>{await click("Reset example");await click("Replace case");};
  async function download() {
    const result=page.waitForEvent("download");
    await click("Export case");
    const doc=await result;
    assert.equal(doc.suggestedFilename(),"citadel-sale-case.json");
    return JSON.parse(await readFile(await doc.path(),"utf-8"));
  }
  const upload=async file=>page.locator(".source-tools input[type=file]").setInputFiles({
    name:"case.json",mimeType:"application/json",buffer:Buffer.from(typeof file==="string"?file:JSON.stringify(file)),
  });
  let count=0, mode="full", release;
  let now=Date.UTC(2026,11,26,15);
  await page.clock.setFixedTime(now);
  await page.route("**/api/market/sui-usdc",async route=>{
    const req=route.request();
    assert.equal(req.url(),origin+"/api/market/sui-usdc");
    assert.equal(req.method(),"GET");assert(!req.postData());
    count++;
    if(mode==="pause")await new Promise(done=>{release=done;});
    const t=mode==="stale"?now-91_000:now;
    const snapshot={
      schema:"citadel.market.v1",poolId:POOL_ID,observedAt:t-1_000,fetchedAt:t,
      bids:Array.from({length:50},(_,i)=>({price:((1000-i)/1000).toFixed(3),size:String(3000+(i%4)*27)+".1"})),
      referencePrice:"1.001",bestAsk:"1.002",
      independent:mode==="single"?undefined:{source:TRADE_SOURCE,price:"1.0004",observedAt:t-74_500},
    };
    await route.fulfill({json:mode==="broken"?{error:"No feed"}:snapshot});
  });

  await pageAt(1440);
  await go();
  await page.locator(".summit-desk").click();
  await visible("Rehearse a sale");
  await verdict("Below floor","988,290.70");
  await ready3D();
  assert.equal(count,0);
  assert.equal(await screen.getAttribute("data-motion"),process.argv.includes("--motion")?"true":"false");
  await measure("01-mandate");
  await click("Walk through example");
  await verdict("Meets floor","996,882.10");
  await click("Next step"); await verdict("Below floor","988,290.70");
  await click("Next step"); await verdict("Below floor","989,962.53");
  await click("Next step"); await verdict("Meets floor","990,016.46");
  await measure("02-first-pass",".case-guide");
  await click("Next step");await visible("78,000–81,000 SUI");await verdict("Below floor","989,584.60");
  await click("Explore this case");
  await click("Test largest passing size");
  assert.equal(await field("Allocated outside").inputValue(),"81000");
  await verdict("Meets floor","USDC net");
  await click("One step more outside");await verdict("Below floor","USDC net");
  await click("Test upper boundary");await verdict("Below floor","USDC net");
  assert.equal(await field("Allocated outside").inputValue(),"82000");
  await click("Test minimum");
  assert.equal(await field("Allocated outside").inputValue(),"78000");
  await measure("03-narrow-window",".route-curve");
  await click("One step less outside");await verdict("Below floor","USDC net");
  await click("Restore previous case");await verdict("Below floor","988,290.70");
  await click("Test minimum");await verdict("Meets floor","990,016.46");
  await click("Test that split");await verdict("Below floor","989,962.53");
  await click("One step more outside");await verdict("Meets floor","990,016.46");
  const chart=page.getByRole("slider",{name:"Outside allocation in steps"});
  await chart.scrollIntoViewIfNeeded();
  const b=await chart.boundingBox();
  await page.mouse.click(b.x+b.width*.31,b.y+b.height*.51);
  assert.equal(await field("Allocated outside").inputValue(),"31000");
  await verdict("Below floor","989,962.53");
  assert.equal(await chart.getAttribute("aria-valuetext"),"31,000 SUI outside, 37.47 USDC below the floor");
  await chart.press("ArrowRight");
  await verdict("Meets floor","990,016.46");
  assert.equal(await chart.getAttribute("aria-valuetext"),"32,000 SUI outside, 16.46 USDC above the floor");
  await chart.press("Control+ArrowRight");
  assert.equal(await chart.getAttribute("aria-valuenow"),"32");
  await chart.press("PageUp");
  assert.equal(await chart.getAttribute("aria-valuenow"),"42");
  await chart.press("PageDown");
  assert.equal(await chart.getAttribute("aria-valuenow"),"32");
  await chart.press("End");assert.equal(await field("Allocated outside").inputValue(),"100000");
  await chart.press("Home");assert.equal(await field("Allocated outside").inputValue(),"0");
  await click("Test this quote and size");
  assert.equal(await field("Outside price").inputValue(),"1.94943625");
  assert.equal(await field("Allocated outside").inputValue(),"80000");
  await verdict("Meets floor","Exactly at the minimum");
  assert.equal(await chart.getAttribute("aria-valuetext"),"80,000 SUI outside, exactly at the floor");
  await field("Outside price").fill("1.949436249999");
  await verdict("Below floor","0.000001 USDC below");
  await reset();
  await click("Test limit");assert.equal(await field("Cut percentage").inputValue(),"15.17");
  await verdict("Meets floor","USDC net");
  await click("Exceed by 1 bp");assert.equal(await field("Cut percentage").inputValue(),"15.18");
  await verdict("Below floor","USDC net");await visible("No fit");
  await measure("04-stress-boundary",".desk-decision");

  await reset();
  await click("Overhead view");
  await page.locator(".book-model").scrollIntoViewIfNeeded();
  await page.waitForTimeout(650);
  const canvas=page.locator(".book-model canvas");
  const box=await canvas.boundingBox();
  await page.mouse.click(box.x+box.width*.5,box.y+box.height*.55);
  await visible("Bid 4 · USDC");
  await measure("05-picker",".book-instrument");
  await click("2D");
  await click("Inspect bid group 7");
  await visible("Bid 7 · USDC");
  await button("Next bid group").press("Enter");await visible("Bid 1 · USDC");
  await button("Previous bid group").press("Space");await visible("Bid 7 · USDC");
  await click("3D");await ready3D();
  await visible("Bid 7 · USDC");
  await page.emulateMedia({reducedMotion:"no-preference"});
  await button("Pause motion").waitFor();
  await page.emulateMedia({reducedMotion:"reduce"});
  await button("Resume motion").waitFor();
  await canvas.evaluate(el=>el.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
  await visible("3D unavailable · 2D view");
  await click("Inspect bid group 2");await visible("Bid 2 · USDC");
  await measure("06-recovered-2d",".book-instrument");
  await click("Retry 3D");await ready3D();await visible("Bid 2 · USDC");
  await field("Allocated outside").fill("200001");await visible("Allocation needed");
  assert(await button("Print").isDisabled());assert(await button("Export case").isDisabled());
  await click("Test minimum");
  await field("Exchange fee").fill("123.5");await visible("Check the inputs");
  assert(await button("Export case").isDisabled());assert.equal(await decision.count(),0);
  await field("Exchange fee").fill("10");await verdict("Meets floor","990,016.46");
  const saved=await download();
  assert.equal(saved.calculations.selected.marginUSDC,"16.46");
  saved.calculations.selected.netUSDC="555555555";
  saved.calculations.selected.result="shortfall";
  await click("Edit bids");
  const editor=page.getByRole("dialog");
  await editor.locator("textarea").fill("1.9, 10\n2, 3.01");
  await click("Preview bids");await visible(/Use multiples of 0.1 SUI on row 2/);
  await editor.locator("textarea").fill("1.85,50000\n2,1000\n1.850, 20000");
  await click("Preview bids");await click("Back to editing");
  assert((await editor.locator("textarea").inputValue()).includes("1.850"));
  await click("Preview bids");await click("Use edited bids");await visible("Manual book");
  await verdict("Cannot fill","398,000");assert.equal(await page.locator(".depth-table tbody tr").count(),2);
  await measure("07-partial",".desk-decision");
  await upload(saved);await visible(/Any saved results will be ignored/);
  await click("Keep current case");await visible("Manual book");
  await upload(saved);await click("Replace case");await verdict("Meets floor","990,016.46");
  await visible(/File replay/);
  for(const bad of ["{"," ".repeat(131073),{...saved,inputs:{...saved.inputs,allocation:"1"}}]) {
    await upload(bad);await visible(/This file could not be verified/);await verdict("Meets floor","990,016.46");
  }
  assert.equal(count,0);
  await click("Load DeepBook");await visible("Review market snapshot");
  now+=95_000;await page.clock.setFixedTime(now);await click("Use snapshot");
  await visible(/The preview expired/);await verdict("Meets floor","990,016.46");
  await click("Load DeepBook");await click("Use snapshot");
  await visible(/Captured snapshot/);await visible("Use comparison trade");
  assert.equal(await field("Outside size limit").inputValue(),"0");
  assert.equal(await field("Allocated outside").inputValue(),"0");
  // The comparison trade was already 74.5 seconds old at retrieval.
  now+=15_500;
  await page.clock.setFixedTime(now);
  await click("Use comparison trade");assert.equal(await field("Reference price").inputValue(),"1.0004");
  await click("Use midpoint 1.001");assert.equal(await field("Reference price").inputValue(),"1.001");
  await click("Show all 50 prices");assert.equal(await page.locator(".depth-table tbody tr").count(),50);
  await click("Show first 8");
  await measure("08-book",".snapshot-line");
  const snapshotFile=await download();
  // Change the clock only during the click so a timer cannot hide the
  // control before its handler runs. At +1 ms the trade just expired.
  // At -30,501 ms only fetchedAt is more than 15 seconds in the future.
  for (const clickTime of [now+1, now-30_501]) {
    const trade=button("Use comparison trade");
    assert(await trade.isEnabled());
    await trade.evaluate((el,at)=>{
      const read=Date.now;
      try { Date.now=()=>at; el.click(); } finally { Date.now=read; }
    },clickTime);
    assert.equal(await field("Reference price").inputValue(),"1.001","A stale reading cannot replace the midpoint");
  }
  now+=500;await page.clock.setFixedTime(now);await visible(/Historical comparison only/);
  await visible(/Captured snapshot/);
  await click("Pin case");
  const pinWarning=page.locator(".pin-origin .pin-historical");
  await page.locator(".pin-origin").waitFor();
  assert.equal(await pinWarning.count(),0,"A fresh pin should have no warning");
  now+=76_000;await page.clock.setFixedTime(now);
  await page.locator(".snapshot-line").getByText(/Historical snapshot/).waitFor();
  await pinWarning.waitFor();
  assert.equal(await pinWarning.textContent(),"Historical snapshot · ");
  await click("Unpin case");
  await page.locator(".pin-origin").waitFor({state:"detached"});
  assert.equal(count,2,"No auto refresh");
  mode="single";
  await field("Outside price").fill("1.04");
  await click("Refresh DeepBook");await click("Use snapshot");
  await visible(/Independent trade unavailable/);
  assert.equal(await field("Outside price").inputValue(),"1.04");
  for (mode of ["stale","broken"]) {
    await click("Refresh DeepBook");await visible(/No current order book/);
    assert.equal(await field("Outside price").inputValue(),"1.04");await visible(/Independent trade unavailable/);
  }
  mode="pause";await click("Refresh DeepBook");await button("Cancel").waitFor();
  await field("Sale size").fill("12300");
  assert.equal(typeof release,"function");release();
  await click("Use snapshot");await visible(/Inputs changed while loading/);
  assert.equal(await field("Sale size").inputValue(),"12300");
  await upload(snapshotFile);await click("Replace case");await visible(/Imported time · unverified/);
  assert.equal(await button("Use comparison trade").count(),0);
  await measure("09-historical",".source-line");
  await reset();
  await click("Test minimum");
  await page.getByRole("link",{name:"Transfer lab",exact:true}).click();
  await page.locator(".ops-main").waitFor();
  await page.locator(".ops-sidebar a[href='#risk']").click();
  await verdict("Meets floor","990,016.46");
  await ready3D();
  for(const width of [1160,1024,820,600,390,320]){
    await pageAt(width,width<500?760:900);
    await measure("10-"+width,".desk-title");
    if(width<=940){
      await click(/Edit parameters/);
      await measure("11-controls-"+width,".desk-parameters");
      await click(/Hide parameters/);
      await measure("12-model-"+width,".book-instrument");
      await measure("13-curve-"+width,".route-curve");
      assert.equal((await page.locator(".desk-nav").boundingBox()).y,0,"Navigation must remain visible while scrolling the chart");
    }
  }
  // Touch cancellation must leave the case intact when scrolling over the
  // allocation chart. Use real browser touch events, including pointer capture.
  const session=await page.context().newCDPSession(page);
  try {
    await session.send("Emulation.setTouchEmulationEnabled",{enabled:true});
    const {x,y,width,height}=await chart.boundingBox();
    const touch=(type,ratio)=>session.send("Input.dispatchTouchEvent",{
      type,touchPoints:ratio===undefined?[]:[{x:x+width*ratio,y:y+height/2}],
    });
    const preview=page.locator(".curve-preview");
    assert.equal(await chart.getAttribute("aria-valuenow"),"32");
    await touch("touchStart",.8);
    await preview.waitFor();
    await touch("touchCancel");
    await preview.waitFor({state:"hidden"});
    assert.equal(await chart.getAttribute("aria-valuenow"),"32");
    await touch("touchStart",.31);
    await touch("touchEnd");
    await verdict("Below floor","989,962.53");
    await touch("touchStart",.31);
    await touch("touchMove",.8);
    await preview.getByText("80,000 SUI").waitFor();
    await touch("touchEnd");
    await preview.waitFor({state:"hidden"});
    assert.equal(await chart.getAttribute("aria-valuenow"),"80");
  } finally {
    await session.send("Emulation.setTouchEmulationEnabled",{enabled:false});
    await session.detach();
  }
  await chart.press("ArrowLeft");
  assert.equal(await chart.getAttribute("aria-valuenow"),"79");
  await measure("13-narrow-keyboard",".route-curve");
  await click("Edit bids");await measure("14-narrow-editor");await page.keyboard.press("Escape");
  await editor.waitFor({state:"hidden"});
  assert.equal(await screen.locator("[data-wallet], .wallet-button").count(),0);
  assert.equal(count,6);
  assert.deepEqual(requests.filter(r=>!r.startsWith("GET ")),[]);
  assert.deepEqual(requests.filter(r=>r.includes("market/")),[]);
});
