import assert from "node:assert/strict";
import { PerspectiveCamera, Vector3 } from "three";
import { framing, stations } from "../apps/web/src/world/layout.ts";
import { runBrowserTest, waitForSceneSize } from "./browser-fixture.mjs";

const motion = process.argv.includes("--motion");
const folder = motion ? "instruments-motion" : "instruments";
await runBrowserTest(folder, async ({page, go, sceneShot:shot, button, click, visible, requests, warnings}) => {
  const nav = page.locator(".district-nav");
  const canvas = page.locator(".citadel-canvas canvas");
  const panel = page.locator(".district-panel");
  const readout = page.locator(".map-readout");
  const start = 1_810_000_000_000;
  const at = time=>page.clock.setFixedTime(new Date(time));
  const frames = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>
    requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
  const settle = async (ms=0)=>{
    // The pause banner changes the CSS height first. Fiber measures its
    // parent asynchronously, clears the WebGL buffer on resize, then draws
    // on demand. Wait for the new 1x buffer and camera before sampling it.
    await frames();
    await waitForSceneSize(page);
    if (motion && ms) await page.waitForTimeout(ms);
    await frames();
  };
  async function district(label) {
    await click(label,nav);
    await page.getByRole("heading",{name:label,level:1,exact:true}).waitFor();
    await panel.locator(".panel").first().waitFor();
    await settle();
  }
  async function ready() {
    await canvas.waitFor({timeout:35_000});
    await page.locator(".world-loading").waitFor({state:"hidden",timeout:45_000});
    // Headless SwiftShader can queue hundreds of frames faster than it
    // paints them. A one-byte readback synchronizes the command queue
    // without touching the live, non-preserved framebuffer.
    if (motion) await canvas.evaluate(el=>{
      const gl=el.getContext("webgl2");
      const sync=gl.createBuffer(), byte=new Uint8Array(1);
      const target=gl.COPY_READ_BUFFER;
      const previous=gl.getParameter(gl.COPY_READ_BUFFER_BINDING);
      gl.bindBuffer(target,sync);
      gl.bufferData(target,1,gl.STATIC_READ);
      gl.bindBuffer(target,previous);
      function sample() {
        if (!el.isConnected || gl.isContextLost()) return gl.deleteBuffer(sync);
        const current=gl.getParameter(gl.COPY_READ_BUFFER_BINDING);
        gl.bindBuffer(target,sync);
        gl.getBufferSubData(target,0,byte);
        gl.bindBuffer(target,current);
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    await settle(500);
  }
  // Project known world-space fixture points into CSS pixels. Only the real
  // canvas receives clicks. A hidden button or a state setter cannot pass.
  async function pick(id,position,yaw) {
    const box = await canvas.boundingBox();
    const aspect = box.width/box.height;
    const {pos,look} = framing(id,false,null,aspect);
    const camera = new PerspectiveCamera(46,aspect,.16,450);
    camera.position.set(...pos);
    camera.lookAt(...look);
    camera.updateMatrixWorld();
    const station = stations.find(s=>s.id===id);
    const point = new Vector3(...position).applyAxisAngle(new Vector3(0,1,0),yaw??station.rotationY)
      .add(new Vector3(...station.position)).project(camera);
    const x=box.x+box.width*(1+point.x)/2, y=box.y+box.height*(1-point.y)/2;
    assert(await canvas.evaluate((el,[x,y])=>document.elementFromPoint(x,y)===el,[x,y]),
      "Scene control is obscured at "+[id,x,y]);
    await page.mouse.move(x,y);
    await page.mouse.click(x,y);
  }
  const focus = async id=>page.waitForFunction(id=>{
    const el=document.getElementById(id);
    if (!el || document.activeElement!==el) return false;
    const r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  },id);
  const key = "lofi-citadel-v1";
  const read = () => page.evaluate(k=>JSON.parse(localStorage.getItem(k)).state,key);
  await at(start);
  await go("citadel/treasury");
  await ready();
  const level = async n=>{
    await readout.getByText(n+" SUI left",{exact:true}).waitFor();
    await page.waitForFunction(n=>document.querySelector(".treasury-meter .payment-amount")?.textContent===n+" SUI",n);
  };
  await level("2");
  await shot("01-full");
  const latches = [
    [[0,7.32,0],"local-limits","Show Local SUI limits"],
    [[3.24,4.62,.3],"local-recipients","Show Approved recipients"],
    [[0,1.97,.55],"local-guardians","Show Guardian permissions"],
    [[-3.24,4.62,.3],"testnet-vault","Show Testnet vault"],
  ];
  async function latch(index) {
    const [point,id,label]=latches[index];
    await pick("treasury",point);
    await focus(id);
    assert.equal(await button(label,readout).getAttribute("aria-pressed"),"true");
  }
  for (const i of [1,2,3,0]) await latch(i);
  await pick("treasury",latches[2][0]);
  await focus("local-guardians");
  await pick("treasury",[0,4.62,.06]);
  await focus("local-limits");
  await click("Pause local transfers");
  await readout.getByText("Local transfers paused").waitFor();
  await settle(500);
  await shot("02-paused");
  await click("Resume local transfers");
  await level("2");
  const state=await read();
  assert(!state.evidence.length && !state.spendHistory.length);
  state.spendHistory=[
    {asset:"SUI",at:start-86_400_000+60_000,proposalId:"fixture",amount:"1250000000"},
    {asset:"SUI",at:start-86_400_000+130_000,proposalId:"fixture2",amount:"125000000"},
  ];
  await page.evaluate(([k,state])=>localStorage.setItem(k,JSON.stringify({version:0,state})),[key,state]);
  await page.reload();
  await ready();
  await level("0.625");
  await shot("03-partial");
  await at(start+60_000);
  await level("1.875");
  await settle(500);
  await shot("04-released");
  await page.setViewportSize({width:375,height:812});
  await settle();
  for (const i of [1,2,3,0]) await latch(i);
  await shot("05-phone");
  await page.setViewportSize({width:1440,height:900});
  await at(start+130_000);
  await level("2");
  await settle();
  await district("Red-Team");
  await shot("06-index");
  const selectExample = async n => {
    const x=(n-5)*1.26;
    await pick("redteam",[x,3.49,6.44-.041*x*x]);
    await focus("example-heading");
    await panel.getByText("Example "+n+" / 9",{exact:true}).waitFor();
    await settle(440);
  };
  for (const n of [1,2,3,4,5,6,7,8,9]) await selectExample(n);
  assert.equal((await read()).evidence.length,0,"choosing a file must not run it");
  await shot("07-tab-nine");
  await click("Check example");
  await visible("The expected rule applied.");
  await settle(440);
  await shot("08-one-result");
  await click("Check all 9");
  await visible("9 as expected · 0 different");
  await selectExample(5);
  await shot("09-all-results");
  assert.equal((await read()).evidence.length,10);
  await page.setViewportSize({width:375,height:812});
  await settle();
  await selectExample(1);
  await selectExample(9);
  await selectExample(3);
  await shot("10-phone-tabs");
  assert.equal((await read()).evidence.length,10);
  const after=await read();
  assert.deepEqual(after.spendHistory,state.spendHistory);
  assert.deepEqual(after.replayLog,[]);
  assert(!requests.some(r=>/SimulateTransaction|ExecuteTransaction|walrus|\/api\/evidence/.test(r)));
  assert(!warnings.some(w=>/INVALID_OPERATION|Shader Error/.test(w)));
});
