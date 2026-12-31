import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";
import { PerspectiveCamera, Vector3 } from "three";
import { beacons, framing } from "../apps/web/src/world/layout.ts";

await runBrowserTest("map", async ({page,go,shot,button,click,visible,requests}) => {
  const group = page.getByRole("group",{name:"District locations"});
  const canvas = page.locator(".citadel-canvas canvas");
  const frame = async () => page.evaluate(() => new Promise(done =>
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())))));
  const inspect = async (id, checkAnchors=false, screenshot=true) => {
    await frame();
    const {labels,width,height,issues} = await group.evaluate(el => {
      const {left,top,width,height} = el.getBoundingClientRect();
      const labels = [], issues = [];
      const taken = [];
      for (const e of document.querySelectorAll(".world-tools,.scene-info,.district-nav")) {
        const r = e.getBoundingClientRect();
        if (r.width > 1 && r.top < top + height) taken.push([e.className, r]);
      }
      for (const e of el.querySelectorAll("button")) {
        const r = e.getBoundingClientRect();
        const name = e.dataset.beacon;
        const cx = r.x+r.width/2, cy = r.y+r.height/2;
        labels.push({name,x:cx-left,y:cy-top,edge:e.dataset.edge});
        if (r.width < 24 || r.height < 24) issues.push([name,"small",r]);
        if (r.left < left || r.right > left+width || r.top < top || r.bottom > top+height) issues.push([name,"clipped"]);
        for (const [other,a] of taken) {
          if (a.left < r.right && a.right > r.left && a.bottom > r.top && a.top < r.bottom) issues.push([name,"overlap",other]);
        }
        taken.push([name,r]);
        for (const [x,y] of [[cx,cy],[r.left+6,cy],[r.right-6,cy],[cx,r.top+6],[cx,r.bottom-6]]) {
          if (!e.contains(document.elementFromPoint(x,y))) issues.push([name,"covered",x,y]);
        }
      }
      return {labels,width,height,issues};
    });
    assert.equal(labels.length,6);
    assert.deepEqual(issues,[],id+" blocked map destinations");
    if (checkAnchors) {
      const shot = framing("gate",true,null,width/height);
      const cam = new PerspectiveCamera(46,width/height,.16,450);
      cam.position.set(...shot.pos);
      cam.lookAt(...shot.look);
      cam.updateMatrixWorld();
      for (const {name,x,y} of labels) {
        const p = new Vector3(...beacons[name]).project(cam);
        assert(Math.hypot(x-width*(1+p.x)/2,y-height*(1-p.y)/2) < 1.5, id + " drifted from " + name);
      }
    }
    if (screenshot) await shot(id);
    return labels;
  };
  const resize = async (width,height) => {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(300);
  };
  // A blocked camera can leave six perfectly clickable buttons on a flat
  // field of fog. Inspect just the underlying WebGL image, excluding overlays.
  const contrast = async id => {
    const png = await page.screenshot({
      clip:await canvas.boundingBox(),
      style:".map-beacons,.world-tools,.scene-info,.district-nav,.citadel-canvas::after {opacity:0!important}",
    });
    const spread = await page.evaluate(async data => {
      const image = new Image();
      image.src = "data:image/png;base64,"+data;
      await image.decode();
      const target = document.createElement("canvas");
      target.width = target.height = 96;
      const ctx = target.getContext("2d");
      ctx.drawImage(image,0,0,96,96);
      const pixels = ctx.getImageData(0,0,96,96).data;
      const values = [];
      for(let i=0;i<pixels.length;i+=4) values.push((pixels[i]+2*pixels[i+1]+pixels[i+2])/4);
      values.sort((a,b) => a-b);
      return values[Math.floor(values.length*.98)]-values[Math.floor(values.length*.02)];
    },png.toString("base64"));
    assert(spread>30,id+" shows little scene contrast ("+spread+")");
    return spread;
  };
  async function spin(label, wheel) {
    // Rotate by four quarter turns. Pick a start over real canvas each time,
    // since the labels will move into and out of any fixed test coordinate.
    let previous = await inspect(label+"-initial",false,false);
    const spreads = [];
    for (let step=1; step<=4; step++) {
      const start = await canvas.evaluate(el => {
        const r = el.getBoundingClientRect(), turn = r.height / (4*.52);
        for (let y=r.top+8; y<r.bottom; y+=17) {
          for (let x=r.left+12; x+turn<r.right; x+=17) {
            if (document.elementFromPoint(x,y) === el) return {x,y,turn};
          }
        }
      });
      assert(start,"No canvas left for a drag");
      await page.mouse.move(start.x,start.y);
      if (step===1 && wheel) {
        await page.mouse.wheel(0,wheel);
        await frame();
      }
      await page.mouse.down();
      await page.mouse.move(start.x+start.turn,start.y,{steps:2});
      await page.mouse.up();
      const id = label+"-"+step;
      const current = await inspect(id,false,step===4);
      assert.notDeepEqual(current,previous,id+" did not follow horizontal rotation");
      previous = current;
      spreads.push(await contrast(id));
    }
    console.log(label,"quarter-turn contrast",spreads.map(Math.round));
    return previous;
  }
  const active = () => page.evaluate(() => document.activeElement.dataset.beacon);
  const open = async () => {
    await click("Show all districts");
    await group.locator("[data-beacon=gate][style]").waitFor({timeout:25_000});
  };
  const motion = async () => {
    await click("Resume motion");
    await frame();
    const changes = await group.evaluate(async el => {
      let writes = 0;
      const observer = new MutationObserver(changed => {writes+=changed.length;});
      observer.observe(el,{subtree:true, attributes:true});
      await new Promise(resolve => setTimeout(resolve,700));
      observer.disconnect();
      return writes;
    });
    assert.equal(changes,0,"Stationary camera rewrote the labels during snowfall");
    await click("Pause motion");
  };
  await page.emulateMedia({ reducedMotion:"reduce" });
  await page.setViewportSize({width:1440,height:900});
  await go("citadel/gate");
  await canvas.waitFor({timeout:35_000});
  await button("Show all districts").waitFor({timeout:45_000});
  await open();
  const desktop = await inspect("01-desktop",true);
  await motion();
  const box = await canvas.boundingBox();
  const cx = box.x+box.width*.5, cy = box.y+box.height*.49;
  await page.mouse.move(cx,cy);
  await page.mouse.down();
  await page.mouse.move(cx+box.width*.38,cy+box.height*.25,{steps:6});
  await page.mouse.up();
  const turned = await inspect("02-orbit");
  assert.notDeepEqual(turned,desktop,"Map did not follow orbit");
  await page.mouse.move(cx,cy);
  await page.mouse.wheel(0,-3200);
  await page.waitForTimeout(300);
  const close = await inspect("03-zoom");
  assert(close.some(p=>p.edge),"Zoom should move stations off screen");
  await click("Reset camera");
  assert.deepEqual(await inspect("04-reset",true,false),desktop);

  for (const [w,h] of [[390,844],[320,568],[375,667],[768,1024],[1024,768],[941,500],[844,390],[568,320],[480,320],[320,320]]) {
    await resize(w,h);
    await inspect("size-"+w+"x"+h,w===390);
  }
  await resize(320,215);
  await page.locator(".map-beacons[data-docked]").waitFor();
  await button("The Gate",group).focus();
  await page.keyboard.press("End");
  assert.equal(await active(),"archive");
  assert(await button("Archive",group).evaluate(el => {
    const r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  }),"Scrolled destination should be reachable");
  await shot("05-scroll-strip");
  await resize(390,844);
  const phone = await inspect("05-phone-reset",true,false);
  const small = await canvas.boundingBox();
  await page.mouse.move(small.x+small.width*.5,small.y+small.height*.9);
  await page.mouse.down();
  await page.mouse.move(small.x+small.width*.8, small.y+small.height*.62,{steps:4});
  await page.mouse.up();
  assert.notDeepEqual(await inspect("05-phone-orbit"),phone);
  await contrast("Upward drag");
  const normal = await spin("orbit-normal",0);
  const closeUp = await spin("orbit-close",-12000);
  const far = await spin("orbit-far",12000);
  assert(closeUp.some(p=>p.edge),"Close orbit did not reach the near limit");
  assert(!far.some(p=>p.edge),"Far orbit must have all six stations on screen");
  assert.notDeepEqual(far,normal);
  await click("Reset camera");
  await click("Expand workspace");
  await group.waitFor({state:"hidden"});
  await click("Show map");
  await inspect("05-restore",true,false);

  await button("The Gate",group).focus();
  await page.keyboard.press("ArrowUp");
  assert(await active() && (await active()) !== "gate");
  await page.keyboard.press("Home");
  assert.equal(await active(),"gate");
  await page.keyboard.press("End");
  assert.equal(await active(),"archive");
  await page.keyboard.press("Escape");
  await group.waitFor({state:"hidden"});
  assert(await button("Show all districts").evaluate(el=>el === document.activeElement));
  await page.keyboard.press("Enter");
  await group.locator("[data-beacon=gate][style]").waitFor();
  assert.equal(await active(),"gate");
  await page.keyboard.press("Tab");
  assert.equal(await active(),"tribunal");
  await shot("06-keyboard");
  await page.keyboard.press("Enter");
  await visible("Review an instruction");
  assert(page.url().endsWith("#citadel/tribunal"));
  assert(await button("Show all districts").evaluate(el=>el === document.activeElement));
  await open();
  await click("The Gate",group);
  await visible("First opening +2h");
  assert(!requests.some(path=>/SimulateTransaction|ExecuteTransaction|walrus/.test(path)));
  console.log("Six reachable beacons, preserved keyboard focus and no stationary layout writes");
});
