import assert from "node:assert/strict";
import { runBrowserTest, waitForSceneSize } from "./browser-fixture.mjs";

const motion = process.argv.includes("--motion");
const name = motion ? "world-motion" : "world";
await runBrowserTest(name, async ({page, go, shot, sceneShot, click, button, visible, field, requests, warnings}) => {
  // Count actual canvas draws. A resize or a lazy Gate texture can finish
  // after the new heading and even after several browser animation frames.
  await page.addInitScript(()=>{
    window.worldDraws={count:0,last:0};
    const clear=WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear=function(...args){
      if(this.canvas?.closest?.(".citadel-canvas")){
        window.worldDraws.count++;
        window.worldDraws.last=performance.now();
      }
      return clear.apply(this,args);
    };
  });
  const map = page.locator(".district-nav");
  const canvas = page.locator(".citadel-canvas canvas");
  async function frame() {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())))));
    await waitForSceneSize(page);
  }
  const capture = async id => {
    await frame();
    await page.locator(".district-panel .pending").first().waitFor({state:"hidden"});
    if (id.includes("sheet")) await shot(id);
    else await sceneShot(id);
  };
  const area = page.locator(".map-readout");
  async function district(label) {
    await click(label,map);
    await page.getByRole("heading",{name:label,exact:true}).first().waitFor();
    await page.locator(".district-panel .panel, .district-panel .lab-content").first().waitFor();
  }
  const start = Date.now();
  await go("citadel/gate");
  await canvas.waitFor({timeout:35_000});
  await page.locator(".world-loading").waitFor({state:"hidden",timeout:45_000});
  await visible("First opening +2h");
  console.log("Scene ready",Date.now()-start,"ms. GLBs",requests.filter(r=>r.endsWith(".glb")).length);
  assert.equal(requests.filter(r=>r.endsWith(".glb")).length,17);
  assert.equal(requests.filter(r=>r.endsWith("/citadel_atelier.glb")).length,1);
  assert.equal(requests.filter(r=>r.endsWith("/archive_ledger.glb")).length,1);
  assert.equal(requests.filter(r=>r.endsWith("/gate_clock.glb")).length,1);
  assert.equal(await button(motion?"Pause motion":"Resume motion").count(),1);
  await capture("01-gate");
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x+box.width*.49,box.y+box.height*.51);
  await page.getByText(/1\.35 SUI left/).first().waitFor();
  assert.equal(await field("Preview time").inputValue(),"120");
  await click("Return clock to now");
  assert.equal(await field("Preview time").inputValue(),"0");
  await click("Preview change +2h");
  assert.match(await area.innerText(),/1\.35 SUI left/);
  assert.match(await area.innerText(),/Approval threshold reached/);
  assert.equal(await field("Preview time").inputValue(),"120");
  await capture("02-clock");
  await click("Try a priority conflict");
  await click("Compare",area);
  await visible("Which request fits first?");
  await area.getByText("Strict · +8h").waitFor();
  await area.getByText("Flexible · Now").waitFor();
  await page.locator(".stage-results").evaluate(el=>el.scrollIntoView({block:"center"}));
  await capture("02a-staged");
  await page.mouse.click(box.x+box.width*.45,box.y+box.height*.49);
  await area.getByText("Strict · +2h").waitFor();
  await area.getByText("Flexible · +8h").waitFor();
  assert.equal(await field("Amount in SUI").inputValue(),"0.95");
  await capture("02b-staged");
  await page.mouse.click(box.x+box.width*.54,box.y+box.height*.5);
  await area.getByText("Flexible · Now").waitFor();
  await click("Next request");
  assert.equal(await field("Amount in SUI").inputValue(),"0.95");
  await click("Previous request");
  assert.equal(await field("Amount in SUI").inputValue(),"0.5");
  await click("Time slider");
  assert.equal(await field("Preview time").inputValue(),"0");
  await click("Reset example");
  await click("Preview change +2h");
  await click("Show all districts");
  await page.locator('[data-beacon=tribunal][style]').waitFor({timeout:25000});
  await capture("03-map");
  const beacons = page.getByRole("group",{name:"District locations"});
  const assertBeacons = async () => {
    const locations = await beacons.locator("button").evaluateAll(buttons=> buttons.map(el=>{
      const r = el.getBoundingClientRect();
      return {label:el.innerText, width:r.width, center:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    }));
    assert.equal(locations.length,6);
    for (const loc of locations) assert(loc.width > 0 && loc.center, "Beacon must be clickable "+JSON.stringify(loc));
  };
  await assertBeacons();
  await click("Tribunal",beacons);
  await visible("Review an instruction");
  await capture("04-council");
  await click("Changed recipient");
  await visible(/Details differ/);
  await click("Focus SENTINEL");
  await visible(/The proposed command differs/);
  await capture("05-sentinel");
  for (const name of ["ROUTER","RIPPLE","ARCHIVIST","GLACIER"]) {
    await click("Next guardian");
    assert.match(await area.innerText(),new RegExp(name));
    await capture("06-"+name.toLowerCase());
  }
  await click("All guardians");
  await capture("07-blocked");
  for (const place of ["Archive","Treasury","Red-Team","Execution"]) {
    await district(place);
    await capture("08-"+place.toLowerCase());
  }
  await district("The Gate");
  await frame();
  assert.equal(await field("Preview time").inputValue(),"120");
  if (motion) await click("Pause motion");
  await frame();
  await page.mouse.move(0,0);
  const sceneOnly = () => page.screenshot({clip:{
    x:box.x+box.width*.23, y:box.y+box.height*.22,
    width:box.width*.54, height:box.height*.39,
  }});
  await frame();
  await page.locator(".district-panel .pending").first().waitFor({state:"hidden"});
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForFunction(()=>window.worldDraws.count>0 && performance.now()-window.worldDraws.last>=450 &&
    !document.querySelector(".citadel-canvas canvas[data-camera-moving]"),undefined,{timeout:12000});
  const paints=()=>page.evaluate(()=>window.worldDraws.count);
  const before=await paints();
  const still = await sceneOnly();
  await page.waitForTimeout(600);
  assert((await sceneOnly()).equals(still), "Paused scene must remain still");
  assert.equal(await paints(),before,"The settled Gate must not draw an unchanged frame");
  await click("Resume motion");
  await page.waitForFunction(n=>window.worldDraws.count>n+2,before,{timeout:10000});
  assert(!(await sceneOnly()).equals(still), "Resumed scene must animate");
  await click("Pause motion");
  await click("Reset camera");
  await page.setViewportSize({width:390,height:844});
  await capture("09-phone");
  await click("Try a priority conflict");
  await click("Compare",area);
  await area.getByText("Flexible · Now").waitFor();
  await capture("09a-phone-staged");
  const small = await canvas.boundingBox();
  await page.mouse.click(small.x+small.width*.45,small.y+small.height*.5);
  await area.getByText("Strict · +2h").waitFor();
  await click("Time slider");
  await click("Show all districts");
  await page.locator('[data-beacon=archive][style]').waitFor();
  await capture("10-phone-map");
  await assertBeacons();
  await click("Tribunal",beacons);
  await click("Focus SENTINEL");
  await capture("11-phone-guardian");
  await click("Expand workspace");
  await capture("12-phone-sheet");
  await click("Show map");
  await click("Operations");
  await visible("Local review");
  assert(await button(/SENTINEL.*Policy inspector/).getAttribute("aria-expanded") === "true");
  assert.equal(requests.some(r=>r.includes("SimulateTransaction")||r.includes("ExecuteTransaction")),false);
  assert.equal(warnings.some(w=>w.includes("WebGLShadowMap")||w.includes("INVALID_OPERATION")),false);
});
