import assert from "node:assert/strict";
import { PerspectiveCamera, Vector3 } from "three";
import { framing, stations } from "../apps/web/src/world/layout.ts";
import { consoleYaw, pivotHeight, stepSeat } from "../apps/web/src/world/transferGeometry.ts";
import { addTestAccount } from "./account-fixture.mjs";
import { runBrowserTest, waitForSceneSize } from "./browser-fixture.mjs";
import { createSuiFixture } from "./sui-fixture.mjs";

const sui = createSuiFixture();
const motion = process.argv.includes("--motion");
const district = stations.find(s => s.id === "execution");
const start = 1_810_000_000_000;
await runBrowserTest(motion ? "execution-instrument-motion" : "execution-instrument", async ({
  page, context, go, click, button, visible, sceneShot, shot, requests, warnings, origin,
}) => {
  await page.addInitScript(addTestAccount, sui.sender);
  const canvas = page.locator(".citadel-canvas canvas");
  const readout = page.locator(".map-readout");
  const note = page.locator("#transfer-step-note");
  const step = i => page.locator("#transfer-step-"+i);
  const simulations = () => requests.filter(r => r.endsWith("/SimulateTransaction")).length;
  const at = seconds => page.clock.setFixedTime(new Date(start + 1000*seconds));
  const ledger = () => page.evaluate(() => {
    const { evidence, spendHistory, replayLog } = JSON.parse(localStorage.getItem("lofi-citadel-v1")).state;
    return { evidence, spendHistory, replayLog };
  });
  const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())))));
  async function settle() {
    await frames();
    await waitForSceneSize(page);
    await frames();
  }
  async function ready() {
    await canvas.waitFor({timeout:35_000});
    await page.locator(".world-loading").waitFor({state:"hidden",timeout:45_000});
    await settle();
  }
  // Project active key centers and individual scale divisions onto the real
  // screen. Hidden DOM substitutes cannot pass these pick and color checks.
  async function project() {
    const box = await canvas.boundingBox();
    const { width, height } = page.viewportSize();
    const aspect = box.width/box.height;
    const camera = new PerspectiveCamera(46,aspect,.16,450);
    const { pos,look } = framing("execution",false,null,aspect,width <= 940 && height <= 640);
    camera.position.set(...pos); camera.lookAt(...look); camera.updateMatrixWorld();
    return coords => {
      const p = new Vector3(...coords).applyAxisAngle(new Vector3(0,1,0),district.rotationY+consoleYaw)
        .add(new Vector3(...district.position)).project(camera);
      return [box.x+box.width*(1+p.x)/2,box.y+box.height*(1-p.y)/2];
    };
  }
  async function focused(i) {
    await page.waitForFunction(id => {
      const el = document.getElementById(id);
      if (!el || el !== document.activeElement || el.getAttribute("aria-pressed") !== "true") return false;
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    },"transfer-step-"+i);
    assert.equal(await page.locator('.transfer-steps [aria-pressed="true"]').count(),1);
  }
  async function pick(i) {
    const [x,y] = (await project())(stepSeat(i).position);
    assert(await canvas.evaluate((el,[x,y]) => document.elementFromPoint(x,y) === el,[x,y]),
      "Key obstructed at "+[x,y]);
    await page.mouse.click(x,y);
    await focused(i);
    await frames();
  }
  async function scale() {
    const toScreen = await project();
    const ticks = Array.from({length:24},(_,i) => {
      const a = Math.PI*(1-(i+.5)/24);
      return toScreen([3*Math.cos(a),pivotHeight+3*Math.sin(a),.096]).map(Math.floor);
    });
    const data = (await page.screenshot()).toString("base64");
    return page.evaluate(async ([data,ticks]) => {
      const image = new Image();
      image.src = "data:image/png;base64,"+data;
      await image.decode();
      const target = document.createElement("canvas");
      target.width = image.width; target.height = image.height;
      const ctx = target.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(image,0,0);
      return ticks.map(([x,y]) => {
        const [r,g,b] = ctx.getImageData(x,y,1,1).data;
        return g < 145 ? "." : r > b ? "a" : "b";
      }).join("");
    },[data,ticks]);
  }
  async function remaining(seconds) {
    await readout.getByText("· "+seconds+"s left",{exact:true}).waitFor();
    await page.locator(".review-countdown").getByText(seconds+"s left",{exact:true}).waitFor();
    await frames();
  }
  async function gimbal() {
    const [x,y] = (await project())([0,pivotHeight,0]);
    const r = Math.floor((await canvas.boundingBox()).height*.11);
    return page.screenshot({clip:{x:x-r,y:y-r,width:r*2,height:r*2}});
  }

  await at(0);
  // Render the moving instrument on a phone-sized software surface. Pause
  // once its movement has been observed to test demand-driven redraws too.
  if (motion) await page.setViewportSize({width:390,height:844});
  await go("citadel/execution");
  await ready();
  await visible("Choose a transfer first");
  if (motion) {
    await click("Pause motion");
    await frames();
    const initial = await gimbal();
    await click("Resume motion");
    await frames();
    await click("Pause motion");
    await frames();
    assert(!initial.equals(await gimbal()),"The instrument should rotate while playing");
    await page.setViewportSize({width:1440,height:900});
    await settle();
  }
  await sceneShot("01-empty");
  await click("Go to Tribunal");
  await click("Over limit");
  await visible("Local review");
  await click("Execution",page.locator(".district-nav"));
  await visible("Inspect RIPPLE checks");
  await settle();
  assert.equal(await step(0).getAttribute("data-tone"),"failed");
  await sceneShot("02-blocked");
  await click("Inspect RIPPLE checks");
  await page.waitForFunction(() => document.activeElement?.id === "council-RIPPLE");
  assert.equal(await page.locator("#council-RIPPLE [data-rule]").first().getAttribute("data-rule"),"PER_TX_LIMIT");
  await click("0.25 SUI");
  await click("Continue to simulation");
  await visible("Wallet disconnected");
  await settle();
  const before = await ledger();
  assert.equal(await step(1).getAttribute("aria-current"),"step");
  await pick(0);
  assert.match(await note.innerText(),/within the local rules/);
  await page.keyboard.press("ArrowLeft"); await focused(2);
  await page.keyboard.press("ArrowRight"); await focused(0);
  await page.keyboard.press("End"); await focused(2);
  await page.keyboard.press("Home"); await focused(0);
  assert.equal(await step(1).getAttribute("aria-current"),"step");
  assert(await button("Simulate on Testnet").isDisabled());
  const left = await gimbal();
  await page.waitForTimeout(300);
  assert(left.equals(await gimbal()),"Paused instrument changed while idle");
  await pick(1);
  assert(!left.equals(await gimbal()),"Selection did not turn the gimbal");
  for (const [width,height] of [[390,844],[320,680],[740,360],[1440,900]]) {
    await page.setViewportSize({width,height});
    await settle();
    for (const i of [2,0,1]) await pick(i);
    await sceneShot("03-keys-"+width);
  }
  await click("Operations");
  await step(2).click();
  await focused(2);
  assert.match(await note.innerText(),/Signing stays disabled/);
  await shot("04-operations");
  await click("3D Citadel");
  await ready();
  assert.deepEqual(await ledger(),before);
  assert.equal(simulations(),0);
  assert.equal(await scale(),".".repeat(24));

  // Only the explicit simulation button requests effects. The synthetic
  // account and in-memory transport cannot sign or submit anything.
  await click("Connect wallet");
  await click("Connect Read-only fixture");
  await visible("Simulation required");
  await pick(2);
  assert.equal(simulations(),0);
  await click("Simulate on Testnet");
  await visible("Simulation only");
  await remaining(120);
  assert.equal(await scale(),"b".repeat(24));
  assert.equal(simulations(),2);
  const after = await ledger();
  assert.equal(after.evidence.length,before.evidence.length+1);
  assert(await button("Continue to verified review").isDisabled());
  await pick(1);
  await sceneShot("05-dry-run");
  await at(60); await remaining(60);
  assert.equal(await scale(),"b".repeat(12)+".".repeat(12));
  assert.equal(await step(1).getAttribute("aria-pressed"),"true");
  await at(90); await remaining(30);
  assert.equal(await scale(),"a".repeat(6)+".".repeat(18));
  await sceneShot("06-expiring");
  await at(120);
  await visible("Previous simulation · expired");
  await step(1).getByText("Expired",{exact:true}).waitFor();
  await frames();
  assert.equal(await scale(),".".repeat(24));
  assert.equal(await page.locator(".review-countdown").count(),0);
  assert(await button("Continue to verified review").isDisabled());
  await sceneShot("07-expired");
  const tab = await context.newPage();
  await tab.goto(origin+"/#ops/gate");
  await tab.getByRole("button",{name:"Pause transfers"}).click();
  await visible("Recheck in Tribunal");
  await tab.close();
  await page.bringToFront();
  await settle();
  assert.equal(await step(0).getAttribute("aria-current"),"step");
  assert.equal(await step(0).getAttribute("aria-pressed"),"true");
  await sceneShot("08-stale");
  assert.deepEqual(await ledger(),after);
  assert.deepEqual(after.spendHistory,[]);
  assert.deepEqual(after.replayLog,[]);
  assert.equal(simulations(),2);
  assert.equal(await page.evaluate(() => window.accountFixture.signatureCalls()),0);
  assert(!requests.some(r => /ExecuteTransaction|walrus|\/api\/(evidence|archive)/.test(r)));
  assert(!warnings.some(w => /INVALID_OPERATION|Shader Error/.test(w)));
},{sui});
