import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";

await runBrowserTest("portrait", async ({ page, go, shot, click, button, field, visible, requests }) => {
  // Measure actual WebGL repaints independently of the application's animation clock.
  await page.addInitScript(() => {
    window.portraitPaints = 0;
    const original = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (...args) {
      if (this.canvas?.closest?.(".portrait")) ++window.portraitPaints;
      return original.apply(this, args);
    };
  });
  const portrait = page.locator(".portrait.loaded");
  const ready = () => portrait.waitFor({ timeout:30_000 });
  const paints = () => page.evaluate(() => window.portraitPaints);
  const loads = () => requests.filter(path => path.endsWith("/models/lofi.glb")).length;
  const rest = async label => {
    await page.waitForTimeout(450);
    const start = await paints();
    await page.waitForTimeout(650);
    const count = (await paints()) - start;
    console.log(label, count, "redraws in 650 ms");
    assert.equal(count, 0, "Unexpected redraws during " + label);
  };
  const moving = async () => {
    await page.waitForFunction(start => window.portraitPaints >= start + 4, await paints());
  };
  const redraw = async action => {
    const start = await paints();
    await action();
    await page.waitForFunction(before => window.portraitPaints > before, start);
  };
  const hide = hidden => page.evaluate(hidden => {
    // Chromium keeps headless pages active even when another tab is focused.
    Object.defineProperty(document, "hidden", { value:hidden, configurable:true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const size = async (width, height, prefix="size") => {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(400);
    const id = prefix + "-" + width + "x" + height;
    await shot(id);
    const issues = await page.evaluate(() => {
      const issues = [];
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const hero = bounds(".summit-copy");
      if (hero.top < bounds(".summit-nav").bottom || hero.bottom > bounds(".summit-foot").top) {
        issues.push("Hero overlaps navigation or footer");
      }
      for (const button of document.querySelectorAll(".summit button, .summit-nav a")) {
        if (!button.offsetWidth) continue;
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width/2, box.y + box.height/2);
        if (box.x < 0 || box.y < 0 || box.right > innerWidth || box.bottom > innerHeight || !button.contains(hit)) {
          issues.push(button.getAttribute("aria-label") || button.innerText);
        }
      }
      return issues;
    });
    assert.deepEqual(issues, [], "Clipped or covered controls at " + id);
    const nav = page.getByRole("navigation", {name:"Start"});
    assert(await nav.getByRole("button", {name:"Operations", exact:true}).isVisible(), "Missing Operations at " + id);
    assert(await nav.getByRole("link", {name:"Execution desk"}).isVisible(), "Missing execution desk at " + id);
    assert(await page.locator(".summit-nav .wordmark svg").isVisible(), "Missing brand at " + id);
  };
  const unavailable = async () => {
    await visible("Static preview");
    await button("Retry 3D").waitFor();
    assert.equal(await page.locator(".portrait canvas").count(), 0);
    assert.equal(await page.locator(".model-controls,.drag-hint").count(), 0);
    assert.match(await page.locator(".portrait").evaluate(node => getComputedStyle(node).backgroundImage), /portrait\.webp/);
  };

  await page.emulateMedia({ reducedMotion:"reduce" });
  await page.setViewportSize({ width:1440, height:900 });
  await go();
  await ready();
  await rest("Reduced motion");
  assert((await paints()) > 0, "Portrait never rendered");
  await shot("01-hero");
  // Compare the rendered face, excluding button hovers and focus outlines.
  const face = () => page.screenshot({clip:{ x:865, y:250, width:320, height:280 }});
  await portrait.focus();
  const initial = await face();
  const scarf = () => page.screenshot({clip:{ x:900, y:580, width:290, height:80 }});
  const originalScarf = await scarf();
  await redraw(() => portrait.press("ArrowRight"));
  assert(!(await face()).equals(initial), "Right arrow did not rotate the model");
  await redraw(() => portrait.press("ArrowLeft"));
  assert((await face()).equals(initial), "Opposite turns did not cancel");
  await redraw(async () => {
    await page.mouse.move(1050,440);
    await page.mouse.down();
    await page.mouse.move(1140,440,{steps:5});
    await page.mouse.up();
  });
  assert(!(await face()).equals(initial), "Dragging did not rotate the model");
  await redraw(() => portrait.press("Home"));
  assert((await face()).equals(initial), "Home did not restore the initial pose");
  await rest("Manual rotation");
  await redraw(() => click("Next guardian"));
  assert(!(await scarf()).equals(originalScarf), "Changing the guardian left the original scarf color");
  await redraw(() => click("Full body"));
  await shot("02-full-body");
  await redraw(() => click("Portrait"));
  await click("Resume motion");
  await moving();
  await portrait.press("Enter");
  await click("Pause motion");
  await rest("Manual pause");
  await click("Resume motion");
  await moving();
  await click("Try transfer lab");
  await visible("First opening +2h");
  assert.equal(await field("Guardian").inputValue(), "SENTINEL");
  await rest("Lab open with motion enabled");
  await click("Close lab");
  await moving();
  await hide(true);
  await rest("Hidden tab");
  await hide(false);
  await moving();
  await page.emulateMedia({ reducedMotion:"no-preference" });
  await moving();
  await page.emulateMedia({ reducedMotion:"reduce" });
  await button("Resume motion").waitFor();
  await rest("System preference changed");

  for (const [w,h] of [[390,844],[320,568],[360,640],[400,815],[536,823],[768,1024],[1024,768],[900,550],[721,575],[721,541],[844,390],[667,375],[568,320],[480,320]]) {
    await size(w,h);
  }
  assert.equal(loads(), 1, "Unexpected model refetches");
  await page.setViewportSize({ width:1440, height:900 });
  await portrait.locator("canvas").evaluate(canvas => canvas.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
  await unavailable();
  await click("Retry 3D");
  await ready();
  assert.equal(loads(), 1, "Lost context should reuse the original model");
  await rest("Restored context");
  await redraw(() => portrait.press("ArrowLeft"));
  await click("Operations");
  await page.getByRole("link",{name:"Home"}).click();
  await ready();
  assert((await face()).equals(initial), "The cached model retained another guardian's pose");
  assert((await scarf()).equals(originalScarf), "The cached model retained another guardian's color");
  assert.equal(loads(), 1, "Returning from Operations refetched the model");

  // Use a corrupt local response so the loader rejects without a network error.
  await page.route("**/models/lofi.glb", route => route.fulfill({status:200, body:"bad model"}), {times:1});
  await page.reload();
  await unavailable();
  await shot("03-model-unavailable");
  await click("Next guardian");
  await click("Retry 3D");
  await ready();
  assert.equal(await portrait.getAttribute("aria-label"), "SENTINEL model");

  // Stall one request and confirm that leaving the Summit releases it.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = function (input, options) {
      if (input !== "/models/lofi.glb" || window.portraitRequest) return fetch(input, options);
      window.portraitRequest = "waiting";
      return new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => {
          window.portraitRequest = "cancelled";
          reject(options.signal.reason);
        }, { once:true });
      });
    };
  });
  await page.reload();
  await page.waitForFunction(() => window.portraitRequest === "waiting");
  await click("Operations");
  await page.waitForFunction(() => window.portraitRequest === "cancelled");
  await page.getByRole("link",{name:"Home"}).click();
  await ready();
  assert.equal(await page.locator(".model-fallback").count(), 0);

  const previousLoads = loads();
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === "webgl2") return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.reload();
  await unavailable();
  assert.equal(await page.evaluate(() => window.portraitRequest), undefined);
  await size(390,844,"fallback");
  await click("Next guardian");
  await click("Try transfer lab");
  await visible("First opening +2h");
  assert.equal(await field("Guardian").inputValue(), "SENTINEL");
  await click("Close lab");
  await click("Operations");
  await visible("First opening +2h");
  assert.equal(loads(), previousLoads, "A device without WebGL tried to fetch the model");
});
