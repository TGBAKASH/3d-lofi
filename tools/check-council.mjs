import assert from "node:assert/strict";
import { PerspectiveCamera, Vector3 } from "three";
import { framing, sealSeat } from "../apps/web/src/world/layout.ts";
import { seats, topics } from "../apps/web/src/world/council.ts";
import { runBrowserTest } from "./browser-fixture.mjs";

const motion = process.argv.includes("--motion");
assert(!process.argv.includes("--live-reads"), "This check is entirely local.");
await runBrowserTest(motion?"council-motion":"council",async ({
  page,context,go,sceneShot,shot,click,button,field,visible,requests,warnings,origin,
})=>{
  const canvas=page.locator(".citadel-canvas canvas");
  const strip=page.locator(".council-strip");
  const notes=page.locator(".council-focus");
  const key="lofi-citadel-v1";
  const ledger=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)??"null")?.state,key);
  const count=async()=> (await ledger())?.evidence.length ?? 0;
  const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>
    requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
  const settle=async(ms=0)=>{
    // Camera flight time is frame-clamped. A software renderer can take
    // much longer to arrive than a desktop GPU, so observe actual arrival.
    await frames();
    await page.locator(".citadel-canvas canvas[data-camera-moving]").waitFor({state:"hidden",timeout:35_000});
    if (motion && ms) await page.waitForTimeout(ms);
    await frames();
  };
  const ready=async()=>{
    await canvas.waitFor({timeout:35_000});
    await page.locator(".world-loading").waitFor({state:"hidden",timeout:45_000});
    await settle(500);
  };
  const marks=async id=>strip.locator('[data-seat="'+id+'"] [data-mark]').evaluateAll(
    marks=>marks.map(mark=>mark.dataset.mark));
  const allMarks=()=>strip.locator("[data-mark]").count();
  const focus=async (selector)=>page.waitForFunction(s=>document.activeElement?.matches(s),selector);
  const focusSeat=id=>focus('[data-seat="'+id+'"]');
  async function pick(id) {
    const box=await canvas.boundingBox();
    const aspect=box.width/box.height;
    const camera=new PerspectiveCamera(46,aspect,.16,450);
    const {pos,look}=framing("tribunal",false,null,aspect);
    camera.position.set(...pos); camera.lookAt(...look); camera.updateMatrixWorld();
    const point=new Vector3(...sealSeat(seats.indexOf(id)).position).project(camera);
    const x=box.x+box.width*(1+point.x)/2,y=box.y+box.height*(1-point.y)/2;
    assert(await canvas.evaluate((el,[x,y])=>document.elementFromPoint(x,y)===el,[x,y]),
      "Seal obscured by another control "+[id,x,y]);
    await page.mouse.click(x,y);
    await notes.getByText(new RegExp(id)).first().waitFor();
  }
  const inspect=async id=>{
    await click("See "+topics[id].toLowerCase()+" checks",notes);
    await focus("#council-"+id);
    const region=page.locator("#council-"+id);
    assert(await region.evaluate(el=>{
      const first=el.querySelector("li").getBoundingClientRect();
      return el.contains(document.elementFromPoint(first.left+9,first.top+12));
    }),"First rule should be visible for "+id);
    return region.locator("[data-rule]").evaluateAll(rows=>rows.map(row=>row.dataset.rule));
  };
  const back=async()=>{
    await click("All guardians",notes);
    await strip.waitFor();
    await settle();
  };

  await go("citadel/tribunal"); await ready();
  await visible("Review an instruction");
  assert.equal(await allMarks(),0);
  await sceneShot("01-idle");
  await pick("RIPPLE");
  await visible(/Check an instruction to see/);
  await back();
  assert.equal(await count(),0);
  await click("Changed recipient");
  await visible(/Details differ/);
  assert.equal(await allMarks(),13);
  assert.deepEqual(await marks("SENTINEL"),["fail","fail"]);
  assert.deepEqual(await marks("ROUTER"),["warn","pass","pass"]);
  assert.equal(await count(),1);
  await settle(700);
  await sceneShot("02-mismatch");

  const tested=new Set();
  for (const id of seats) {
    await pick(id); await settle();
    const checks=await inspect(id);
    if (id==="SENTINEL") {
      assert.deepEqual(checks,["DATA_INTEGRITY","RECIPIENT_ALLOWLIST"]);
      await sceneShot("03-recipient");
    }
    for (const rule of checks) {
      assert(!tested.has(rule),rule+" appears twice");
      tested.add(rule);
    }
    await back();
  }
  assert.equal(tested.size,13);
  assert.equal(await count(),1);
  await button("Focus GLACIER").focus();
  const press=key=>page.keyboard.press(key);
  await press("ArrowRight"); await focusSeat("SENTINEL");
  await press("End"); await focusSeat("ROUTER");
  await press("ArrowRight"); await focusSeat("RIPPLE");
  await press("ArrowLeft"); await focusSeat("ROUTER");
  await press("Home"); await focusSeat("RIPPLE");
  await press("Enter"); await focusSeat("close");
  await press("ArrowRight"); await visible(/ARCHIVIST · Evidence keeper/);
  await press("Escape"); await focusSeat("ARCHIVIST");
  assert.equal(await count(),1);
  await field("Transfer instruction").fill("Send SUI");
  await click("Check request");
  assert.deepEqual(await marks("SENTINEL"),["skip","skip"]);
  assert.deepEqual(await marks("GLACIER"),["fail","pass","skip"]);
  await settle(); await sceneShot("04-missing");
  await field("Transfer instruction").fill("Send 0.5 SUI to treasury");
  await click("Check request");
  assert.deepEqual(await marks("RIPPLE"),["warn","pass","pass","pass"]);
  assert.equal(await count(),3);
  await page.setViewportSize({width:390,height:844});
  await settle(); await sceneShot("05-phone-approval");
  await pick("RIPPLE"); await settle();
  assert.equal((await inspect("RIPPLE"))[0],"HUMAN_APPROVAL");
  await sceneShot("06-phone-limit");
  await back();
  await page.setViewportSize({width:320,height:680});
  await settle(); await sceneShot("07-narrow");
  await pick("ROUTER"); await settle();
  assert.equal((await inspect("ROUTER"))[0],"SIMULATION");
  await back();
  await click("0.25 SUI");
  await visible("Within limits");
  assert.equal(await count(),4);
  await click("Focus ROUTER");
  await click("Operations");
  await page.locator(".ops-main #council-ROUTER").scrollIntoViewIfNeeded();
  await shot("08-operations");
  assert.match(await page.locator("#council-ROUTER").innerText(),/fresh simulation/);
  await click("3D Citadel"); await ready();
  await back();

  // A policy edit in another local tab invalidates the review, including
  // the map, without making another record or running a second request.
  const other=await context.newPage();
  await other.setViewportSize({width:1440,height:900});
  await other.goto(origin+"/#ops/tribunal");
  await other.getByRole("button",{name:"Pause transfers",exact:true}).click();
  await strip.getByText("Review out of date").waitFor();
  assert.equal(await allMarks(),0);
  await settle(550); await sceneShot("09-stale");
  await click("Focus ROUTER");
  await notes.getByText(/Recheck the request/).waitFor();
  assert.equal(await notes.getByRole("button",{name:/See .* checks/}).count(),0);
  await back();
  // A same-version conflicting edit must hide the map's outcomes as well.
  await other.evaluate(k=>{
    const saved=JSON.parse(localStorage.getItem(k));
    saved.state.policy.paused=false;
    localStorage.setItem(k,JSON.stringify(saved));
  },key);
  await strip.getByText("Saved activity unavailable").waitFor();
  assert.equal(await allMarks(),0);
  await other.close();
  const after=await ledger();
  assert.equal(after.evidence.length,4);
  assert.deepEqual(after.spendHistory,[]);
  assert.deepEqual(after.replayLog,[]);
  assert(!requests.some(r=>r.startsWith("POST ")));
  assert(!warnings.some(w=>/INVALID_OPERATION|Shader Error/.test(w)));
});
