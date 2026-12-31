/** Offline visual regression, interaction and rendering-budget checks.
 * --isolated builds an independent Vite copy for concurrent development.
 * The default uses the production assets created by npm run build. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PerspectiveCamera, Vector3 } from "three";
import { framing, sealSeat, slots } from "../apps/web/src/world/layout.ts";
import { seats } from "../apps/web/src/world/council.ts";

const isolated = process.argv.includes("--isolated");
const motion = process.argv.includes("--motion");
const quick = process.argv.includes("--quick");
const baseline = isolated && process.argv.includes("--baseline");
const web = resolve("apps/web");
const requireWeb = createRequire(join(web, "package.json"));
const vite = await import(pathToFileURL(requireWeb.resolve("vite")).href);
const work = resolve("build/mission-1227/world");
const outDir = isolated ? join(work, "dist") : join(web, "dist");
const out = join(work, baseline ? "before" : motion ? "motion" : quick ? "working" : "review");
await mkdir(out, { recursive:true });
if (isolated) {
  await vite.build({ root:web, logLevel:"warn", build:{outDir, emptyOutDir:false} });
}
assert(existsSync(join(outDir, "index.html")), "Build the app before running this check.");
const executablePath = [
  process.env.CITADEL_CHROMIUM_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium",
].find(p => !!p && existsSync(p));
let server, browser, page;
const metrics = { requests:[], warnings:[], errors:[], timings:{}, frames:{},interactions:{} };
try {
  server = await vite.preview({ root:web, configFile:false, logLevel:"error", build:{outDir},
    preview:{host:"127.0.0.1", port:0, open:false} });
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath, headless:true,
    args:["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
  const context = await browser.newContext({ viewport:{width:1440, height:900}, locale:"en-US",
    reducedMotion: motion ? "no-preference" : "reduce", deviceScaleFactor:1, serviceWorkers:"block" });
  context.setDefaultTimeout(30_000);
  // Permit only local static resources. No external reads, writes or wallets.
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (!["http:", "https:"].includes(url.protocol)) return route.continue();
    if (url.origin===origin && req.method()==="GET" && !url.pathname.startsWith("/api/")) {
      metrics.requests.push(url.pathname);
      return route.continue();
    }
    if (url.origin===origin && req.method()==="GET" && url.pathname==="/api/health") {
      return route.fulfill({ json:{service:"lofi-citadel-api",ok:true} });
    }
    // Optional, unrelated reads in Treasury and Archive are offline.
    if (url.hostname==="fullnode.testnet.sui.io" && /\/(GetObject|BatchGetObjects|GetBalance|ListBalances|ListDynamicFields)$/.test(url.pathname)) {
      return route.fulfill({contentType:"application/grpc-web+proto",body:Buffer.alloc(0)});
    }
    if (url.hostname==="graphql.testnet.sui.io" && url.pathname==="/graphql") {
      return route.fulfill({json:{data:{events:{nodes:[]}}}});
    }
    metrics.errors.push("Unexpected request "+url.pathname);
    return route.abort();
  });
  page = await context.newPage();
  await page.addInitScript(() => {
    // Count only the default framebuffer. Shadow passes are timed separately
    // by the browser, and are not part of the on-screen triangle count.
    const meter=window.courtyardMeter = {calls:0, triangles:0, points:0, frames:0, shadowDraws:0,flightFrames:0};
    const proto=WebGL2RenderingContext.prototype;
    const names=new WeakMap(), getLocation=proto.getUniformLocation, setFloat=proto.uniform1f;
    proto.getUniformLocation=function(program,name){
      const location=getLocation.apply(this,arguments);
      if(location && ["uBannerTime","uFurnaceTime"].includes(name)) names.set(location,name);
      return location;
    };
    proto.uniform1f=function(location,value){
      const key=names.get(location);
      if(key) meter[key]=value;
      return setFloat.apply(this,arguments);
    };
    const targets = new WeakMap();
    const bind = proto.bindFramebuffer;
    proto.bindFramebuffer=function(target,frame){
      if(target!==this.READ_FRAMEBUFFER) targets.set(this,frame);
      return bind.apply(this,arguments);
    };
    const clear=proto.clear;
    proto.clear=function(...args){
      if (!targets.get(this) && this.canvas?.closest?.(".citadel-canvas")) {
        meter.calls=meter.triangles=meter.points=0;
        meter.frames++;
        if(this.canvas.hasAttribute("data-camera-moving")) meter.flightFrames++;
      }
      return clear.apply(this,args);
    };
    for (const key of ["drawElements","drawArrays","drawElementsInstanced","drawArraysInstanced"]) {
      const draw=proto[key];
      proto[key]=function(...args){
        if (this.canvas?.closest?.(".citadel-canvas")) {
          if (targets.get(this)) meter.shadowDraws++;
          else {
            const count = args[key.includes("Elements")?1:2] * (key.includes("Instanced")?args.at(-1):1);
            if (args[0]===this.TRIANGLES) meter.triangles+=count/3;
            if (args[0]===this.POINTS) meter.points+=count;
            meter.calls++;
          }
        }
        return draw.apply(this,args);
      };
    }
  });
  page.on("pageerror", err => metrics.errors.push(err.message.slice(0,400)));
  page.on("console", msg => {
    if (msg.type()==="error") metrics.errors.push(msg.text().slice(0,800));
    if (msg.type()==="warning" && !msg.text().includes("ReadPixels")) metrics.warnings.push(msg.text().slice(0,240));
  });
  page.on("response", res => { if (res.status()>=400) metrics.errors.push(res.status()+" "+new URL(res.url()).pathname); });
  const canvas = page.locator(".citadel-canvas canvas");
  const nav = page.locator(".district-nav");
  const click = (name,root=page) => root.getByRole("button",{name,exact:true}).click();
  const frame = () => page.evaluate(() => new Promise(done =>
    requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
  async function settle(){
    await frame();
    await page.locator(".citadel-canvas canvas[data-camera-moving]").waitFor({state:"hidden",timeout:50_000});
    await page.locator(".district-panel .pending").first().waitFor({state:"hidden"});
    await frame();
  }
  async function capture(id){
    await settle();
    await page.evaluate(()=>document.fonts.ready);
    const info = await canvas.evaluate(el=>{
      const r=el.getBoundingClientRect();
      const gl=el.getContext("webgl2");
      return {...window.courtyardMeter, buffer: [el.width, el.height], quality:el.dataset.quality,
        viewport:[r.width,r.height], lost:gl.isContextLost(), error:gl.getError(),
        overflow:[...document.querySelectorAll(".district-nav,.district-panel,.map-readout,.topbar,.scene-info")]
          .filter(node=>node.scrollWidth>node.clientWidth+2 && node.clientWidth>1).map(el=>el.className) };
    });
    metrics.frames[id]=info;
    await page.screenshot({path:join(out,id+".png"),animations:"disabled",timeout:40_000});
    console.log(id,info.calls+" draws",Math.round(info.triangles)+" triangles",info.points+" points",info.buffer.join("×"));
    assert.equal(info.lost,false); assert.equal(info.error,0);
    assert.deepEqual(info.overflow,[]);
    assert(info.calls>0 && info.triangles>0, "No visible geometry");
    if(!baseline) {
      assert(info.calls<=145 && info.triangles<=150000 && info.points<=2000, "Scene exceeds the draw budget");
      assert(info.buffer.every((size,i)=>Math.abs(size-info.viewport[i])<1.1),"Settled instrument rendered below 1×");
    }
  }
  const district = async (label,id) => {
    const t=Date.now();
    await click(label,nav);
    await page.locator(".scene-info h1").getByText(label,{exact:true}).or(page.locator(".scene-info h1").filter({hasText:label})).first().waitFor();
    await settle();
    metrics.timings[id]=Date.now()-t;
  };
  const start=Date.now();
  await page.goto(origin+"/#citadel/gate");
  await canvas.waitFor({timeout:55_000});
  await page.locator(".scene-loader").waitFor({state:"hidden",timeout:55_000});
  await settle();
  metrics.timings.firstScene=Date.now()-start;
  const models=metrics.requests.filter(p=>p.endsWith(".glb"));
  console.log("Scene ready",metrics.timings.firstScene,"ms,",models.length,"models");
  assert.equal(new Set(models).size,models.length);
  if (!baseline) assert(models.includes("/models/citadel_atelier.glb"));
  await capture("01-gate");
  const verifyTime=async key=>{
    const before=await page.evaluate(k=>window.courtyardMeter[k],key);
    assert(Number.isFinite(before),"No GPU clock for "+key);
    if(motion)await page.waitForFunction(([k,b])=>window.courtyardMeter[k]>b,[key,before]);
    else assert.equal(before,0,"Reduced-motion weather must start paused");
    metrics.interactions[key]=await page.evaluate(k=>window.courtyardMeter[k],key);
  };
  if(!baseline)await verifyTime("uBannerTime");
  const box=await canvas.boundingBox();
  function screen(point,district,overview){
    const cam=new PerspectiveCamera(46,box.width/box.height,.16,450);
    const {pos,look}=framing(district,overview,null,box.width/box.height);
    cam.position.set(...pos); cam.lookAt(...look); cam.updateMatrixWorld();
    const p=new Vector3(...point).project(cam);
    return {x:box.x+box.width*(1+p.x)/2,y:box.y+box.height*(1-p.y)/2};
  }
  await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);
  await page.waitForFunction(()=>document.querySelector(".citadel-canvas canvas").style.cursor==="pointer");
  if (!quick && !baseline) {
    await capture("01a-centre-hover");
    await page.mouse.move(box.x+box.width*.63,box.y+box.height*.5);
    await capture("01b-rim-hover");
  }
  await page.mouse.click(box.x+box.width*.5,box.y+box.height*.5);
  await page.locator(".gate-preview").getByText(/1\.35 SUI left/).waitFor();
  if (!quick) await capture("02-opening");
  if (!quick && !baseline) {
    await page.mouse.move(1200,600);
    const panel=page.locator(".district-panel");
    const depth=await panel.evaluate(el=>{
      el.scrollTop=el.scrollHeight;
      return el.scrollTop;
    });
    assert(depth>50,"Expected a scrollable district panel.");
    if(motion) await page.waitForFunction(()=>Number(document.querySelector(".citadel-canvas canvas").dataset.readingDepth)>.07);
    await capture("02a-reading");
    metrics.interactions.readingDepth=await canvas.getAttribute("data-reading-depth");
    if(!motion) assert.equal(metrics.interactions.readingDepth,null,"Disabled camera motion while scrolling");
    await panel.evaluate(el=>{el.scrollTop=0;});
    if(motion) await page.waitForFunction(()=>!document.querySelector(".citadel-canvas canvas").hasAttribute("data-reading-depth"));
    await page.mouse.move(box.x+box.width*.27,box.y+box.height*.62);
    await page.mouse.down(); await page.mouse.move(box.x+box.width*.35,box.y+box.height*.61,{steps:5}); await page.mouse.up();
    await page.mouse.wheel(0,-125);
    await capture("02b-orbit");
    await click("Reset camera");
    await settle();
  }
  await click("Show all districts");
  await page.locator("[data-beacon=gate][style]").waitFor();
  await capture("03-map");
  const initialFlights=metrics.frames["03-map"].flightFrames;
  if(motion) assert(initialFlights>0,"Expected a visible camera transition");
  else assert.equal(initialFlights,0,"Reduced motion should cut directly to the map");
  if(!baseline) {
    await page.locator("[data-beacon=treasury]").hover();
    await page.locator("[data-beacon=treasury][data-world-hover]").waitFor();
    await capture("03a-spotlight");
    await page.locator("[data-beacon=archive]").focus();
    await page.locator("[data-beacon=archive][data-world-hover]").waitFor();
    if(!quick){
      // Direct architecture selection away from all DOM map labels.
      const tower=screen([-9,21.5,44],"gate",true);
      await page.mouse.move(tower.x,tower.y);
      await page.locator("[data-beacon=gate][data-world-hover]").waitFor();
      await page.mouse.click(tower.x,tower.y);
      await page.locator(".map-beacons").waitFor({state:"hidden"});
      await settle();
      await click("Show all districts");
      await page.locator("[data-beacon=gate][style]").waitFor();await settle();
      metrics.interactions.clockHall=true;
    }
  }
  await click("Tribunal",page.locator(".map-beacons"));
  await page.getByText("Review an instruction",{exact:true}).waitFor();
  await capture("04-council");
  await click("Changed recipient");
  await page.getByText(/Details differ/).first().waitFor();
  await capture("05-discrepancy");
  if(!baseline && !quick){
    // Select the figure itself through the shader dome, before exercising
    // all five independent enamel seals below.
    const [x,y,z]=slots.find(s=>s.agent==="GLACIER").position;
    const p=screen([x,y+2.25,z],"tribunal",false);
    await page.mouse.move(p.x,p.y);
    await page.mouse.click(p.x,p.y);
    await page.locator(".council-focus").getByText(/GLACIER/).first().waitFor();
    await settle();
    await click("All guardians");
    metrics.interactions.directGuardian=true;
  }
  for(const id of quick ? ["SENTINEL"] : seats){
    await settle();
    const {x,y}=screen(sealSeat(seats.indexOf(id)).position,"tribunal",false);
    await page.mouse.move(x,y);
    await page.waitForFunction(()=>document.querySelector(".citadel-canvas canvas").style.cursor==="pointer");
    await page.mouse.click(x,y);
    await page.locator(".council-focus").getByText(new RegExp(id)).first().waitFor();
    await capture("06-"+id.toLowerCase());
    await click("All guardians");
  }
  for (const [label,name] of [["Treasury","07-treasury"],["Red-Team","08-redteam"],["Archive","09-archive"],["Execution","10-execution"]]) {
    await district(label,name);
    await capture(name);
    if(!baseline && label==="Red-Team")await verifyTime("uFurnaceTime");
  }
  if (!quick) {
    if (motion) await click("Pause motion");
    await page.mouse.move(0,0);
    await settle();
    const still = await page.evaluate(()=>window.courtyardMeter.frames);
    await page.waitForTimeout(550);
    assert.equal(await page.evaluate(()=>window.courtyardMeter.frames),still,"Motion paused but the canvas redrew");
    await page.setViewportSize({width:390,height:844});
    for (const [label,name] of [["The Gate","11-phone-gate"],["Tribunal","12-phone-council"],["Treasury","13-phone-treasury"],
      ["Red-Team","14-phone-redteam"],["Archive","15-phone-archive"],["Execution","16-phone-execution"]]) {
      await district(label,name); await capture(name);
    }
    await click("Show all districts");
    await page.locator("[data-beacon=gate][style]").waitFor();
    await capture("17-phone-map");
    await page.setViewportSize({width:844,height:390});
    await capture("18-landscape-map");
    metrics.interactions.flightFrames=await page.evaluate(()=>window.courtyardMeter.flightFrames);
  }
  assert.deepEqual(metrics.errors,[]);
  assert(!metrics.warnings.some(w=>/WebGLShadowMap|INVALID_OPERATION|GL_INVALID|program is not valid/.test(w)));
  console.log("Completed offline world checks. Captures",out);
} catch (err) {
  if (page && !page.isClosed()) await page.screenshot({path:join(out,"failure.png"),timeout:15_000}).catch(()=>{});
  console.error(metrics.errors,metrics.warnings);
  throw err;
} finally {
  await writeFile(join(out,"metrics.json"),JSON.stringify(metrics,null,2));
  await browser?.close();
  await server?.close();
}
