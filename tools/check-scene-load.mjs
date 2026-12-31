import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";

await runBrowserTest("scene-load", async ({ page, go, click, button, field, visible, shot, requests }) => {
  // Test only this browser tab. The fixture still blocks external network
  // traffic. Failures are injected before a request leaves the browser.
  await page.addInitScript(() => {
    const state = window.mapTest = { webgl:false, mode:"", interrupted:0, pending:0, paints:0, assets:[] };
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (kind === "webgl2" && !state.webgl) return null;
      return context.call(this, kind, ...args);
    };
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (...args) {
      if (this.canvas?.closest?.(".citadel-canvas")) state.paints++;
      return clear.apply(this, args);
    };
    const get = window.fetch;
    window.fetch = (input, options) => {
      const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
      if (/^\/(models|textures)\//.test(path)) {
        state.assets.push(path);
        if (state.mode === "texture" && path === "/textures/snow_rough.png") return Promise.resolve(new Response("bad image"));
        if (path === "/models/gate_clock.glb") {
          if (state.mode === "model") return Promise.resolve(new Response("incomplete model"));
          if (state.mode === "stall") return new Promise((resolve, reject) => {
            state.pending++;
            options.signal.addEventListener("abort", () => {
              state.interrupted++;
              state.pending--;
              reject(options.signal.reason);
            }, {once:true});
          });
        }
      }
      return get(input, options);
    };
  });
  const config = settings => page.evaluate(settings => { Object.assign(window.mapTest, settings); }, settings);
  const test = () => page.evaluate(() => window.mapTest);
  const hidden = value => page.evaluate(value => {
    Object.defineProperty(document, "hidden", { configurable:true, value });
    document.dispatchEvent(new Event("visibilitychange"));
    return window.mapTest.paints;
  }, value);
  const unavailable = async reason => {
    await visible(reason);
    await button("Retry 3D").waitFor();
    assert(await page.locator(".scene-error [role=alert]").isVisible());
    assert(await page.locator(".world-tools").isHidden());
    assert(await page.locator(".citadel-canvas canvas").count() === 0);
  };
  const operations = async district => {
    const link = page.getByRole("link", {name:"Open Operations"});
    assert.equal(await link.getAttribute("href"), "#ops/" + district);
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL("**/#ops/" + district);
  };
  const clock = () => page.waitForFunction(() => window.mapTest.pending === 1);
  const ready = async () => {
    await page.locator(".citadel-canvas canvas").waitFor({ timeout:35_000 });
    await page.locator(".scene-loader").waitFor({ state:"hidden", timeout:35_000 });
    await button("Resume motion").waitFor();
    assert(await page.locator(".scene-info").isVisible());
  };
  const idle = async label => {
    await page.waitForTimeout(500);
    const n = (await test()).paints;
    await page.waitForTimeout(700);
    assert.equal((await test()).paints, n, "Repainting while " + label);
    console.log("No continuous drawing while", label);
  };
  await page.emulateMedia({ reducedMotion:"reduce" });
  await go("citadel/tribunal");
  await unavailable("WebGL 2 isn’t available in this browser.");
  assert.deepEqual((await test()).assets, [], "No WebGL should require no model downloads");
  await operations("tribunal");
  await visible("Review an instruction");

  await go("citadel/gate");
  await unavailable("WebGL 2 isn’t available in this browser.");
  await field("Amount in SUI").fill("0.37");
  await shot("01-no-graphics");
  await config({webgl:true, mode:"texture"});
  await click("Retry 3D");
  await unavailable("A model or texture couldn’t load.");
  assert.equal(await field("Amount in SUI").inputValue(), "0.37");

  await config({mode:"stall"});
  await click("Retry 3D");
  await clock();
  await page.waitForFunction(() => {
    const meter = document.querySelector(".scene-loader progress");
    return meter && meter.max > 1 && meter.value === meter.max - 1;
  }, null, { timeout:30_000 });
  await shot("02-loading");
  await hidden(true);
  await page.waitForFunction(() => window.mapTest.interrupted === 1);
  await hidden(false);
  await clock();
  await operations("gate");
  await page.waitForFunction(() => window.mapTest.interrupted === 2 && !window.mapTest.pending);
  assert.equal(await field("Amount in SUI").inputValue(), "0.37");
  await config({mode:"model"});
  await click("3D Citadel");
  await unavailable("A model or texture couldn’t load.");
  await page.setViewportSize({width:320,height:568});
  await shot("03-small-screen");
  await page.setViewportSize({width:844,height:390});
  await shot("04-landscape");
  await page.setViewportSize({width:1100,height:750});
  await config({mode:""});
  await click("Retry 3D");
  await ready();
  await shot("05-recovery");
  assert.equal(await field("Amount in SUI").inputValue(), "0.37");
  await idle("motion is paused");
  await click("Resume motion");
  const start = (await test()).paints;
  await page.waitForFunction(n => window.mapTest.paints > n + 2, start);
  const hiddenAt = await hidden(true);
  await idle("the tab is hidden");
  assert.equal((await test()).paints, hiddenAt, "Even a queued frame must not paint while hidden");
  await hidden(false);
  const n = (await test()).paints;
  await page.waitForFunction(n => window.mapTest.paints > n + 2, n);
  await click("Pause motion");

  const beforeLoss = (await test()).assets.length;
  await page.locator(".citadel-canvas canvas").evaluate(el => {
    el.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext();
  });
  await unavailable("The browser lost its graphics connection.");
  await shot("06-interrupted");
  await click("Retry 3D");
  await ready();
  assert.equal((await test()).assets.length, beforeLoss, "Device recovery refetched cached assets");
  assert.equal(await field("Amount in SUI").inputValue(), "0.37");
  assert(!requests.some(r => /SimulateTransaction|ExecuteTransaction|walrus/.test(r)));
  console.log("Map recovered with the same draft and no second download");
});
