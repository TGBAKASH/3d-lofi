import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { runBrowserTest } from "./browser-fixture.mjs";

// Two tabs, one origin, a real wall clock and an isolated copy of dist.
// All history and storage in this test belong to a fresh Chromium context.
const minutes = Number(process.argv.find(arg => arg.startsWith("--minutes="))?.slice(10) ?? 1);
assert(Number.isFinite(minutes) && minutes >= 1 && minutes <= 1_440, "Use --minutes=1 through --minutes=1440.");
assert(!["--motion","--dev","--live-reads","--mobile"].some(flag => process.argv.includes(flag)),
  "Use reduced motion, a desktop viewport and the isolated offline build.");
const day = 86_400_000;
const key = "lofi-citadel-v1";
const waitUntil = async time => { if (time > Date.now()) await delay(time - Date.now()); };
const count = Math.max(4, Math.min(16, Math.floor(minutes)));
const step = Math.round(minutes * 60_000 / count);
const unit = 100_000_000;
const money = amount => String(amount / 1_000_000_000);

await runBrowserTest("soak-" + minutes, async ({ page, origin, go, shot, context, click, visible, requests, errors }) => {
  await page.addInitScript(() => {
    window.paints = 0;
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (...args) {
      if (this.canvas?.closest?.(".citadel-canvas")) window.paints++;
      return clear.apply(this, args);
    };
  });
  await go("ops/gate");
  await click("Pause transfers");
  await click("Resume transfers");
  await click("This browser");
  await visible("Local API connected · Testnet");
  const seed = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  assert.deepEqual(seed.state.spendHistory, []);
  assert.equal(seed.state.policy.dailyMax.SUI, "2000000000");
  const lab = await context.newPage();
  await lab.goto(origin + "/#ops/gate");
  const labButton = name => lab.getByRole("button", {name, exact:true});
  await labButton("This browser").click();
  await lab.getByLabel("Amount in SUI", { exact:true }).fill("0.73");
  await go("citadel/treasury");
  await page.locator(".citadel-canvas canvas").waitFor({ timeout:45_000 });
  await page.locator(".world-loading").waitFor({ state:"hidden", timeout:45_000 });
  const paints = () => page.evaluate(() => window.paints);
  const read = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)).state, key);
  const visibility = hidden => page.evaluate(value => {
    // Headless Chromium does not necessarily hide the inactive tab.
    // Test this notification explicitly, keeping the expiry clock real.
    if (value) Object.defineProperty(document, "hidden", {value, configurable:true});
    else delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const expectAmount = async remaining => {
    const left = money(2_000_000_000 - remaining * unit);
    const spent = money(remaining * unit);
    await Promise.all([
      page.locator(".map-readout").getByText(left + " SUI left", { exact:true }).waitFor(),
      page.waitForFunction(n => document.querySelector(".treasury-meter .payment-amount")?.textContent === n + " SUI", left),
      lab.locator(".ops-sidebar .side-status").getByText(spent + " / 2 SUI", { exact:true }).waitFor(),
      lab.waitForFunction(n => document.querySelector(".window-chart output")?.textContent.includes(n + " SUI left"), left),
    ]);
    assert.equal(await lab.getByLabel("Amount in SUI", {exact:true}).inputValue(), "0.73");
    assert.deepEqual(errors, []);
  };
  await expectAmount(0);
  const start = Date.now();
  const releases = Array.from({length:count}, (_, i) => start + (i + 1) * step);
  seed.state.spendHistory = releases.map((when, i) => ({
    at:when-day, asset:"SUI", amount:String(unit), proposalId:"soak-" + i,
  }));
  // A storage event from a peer tab supplies the fixture without remounting
  // either view. The writer reloads to read its own new copy.
  await lab.evaluate(([k,v]) => localStorage.setItem(k,JSON.stringify(v)), [key,seed]);
  await lab.reload();
  await labButton("This browser").click();
  await lab.getByLabel("Amount in SUI", { exact:true }).fill("0.73");
  await expectAmount(count);
  await shot("01-before");
  console.log(new Date().toISOString(), count, "real releases", step, "ms apart");
  let totalIdle = 0;
  let maxLag = 0;
  for (const [index, when] of releases.entries()) {
    if (index % 4 === 0) {
      await labButton("Pause transfers").click();
      await page.locator(".map-readout").getByText("Local transfers paused").waitFor();
      await click("Resume local transfers");
      await labButton("Pause transfers").waitFor();
      await expectAmount(count - index);
    }
    const hidden = index % 3 === 1;
    if (hidden) await visibility(true);
    await delay(1_400);
    const idleStart = Date.now();
    const before = await paints();
    assert(before > 0, "3D canvas never painted");
    await waitUntil(when - 1_500);
    assert(Date.now() < when, "The device clock advanced beyond the next release during setup");
    await expectAmount(count - index);
    const extra = await paints() - before;
    totalIdle += Date.now() - idleStart;
    assert.equal(extra, 0, "Unchanged Treasury should stay idle between releases");
    await waitUntil(when + (hidden ? 1_800 : 0));
    if (hidden) {
      assert.equal(await paints(), before, "A hidden Treasury rendered at expiry");
      await visibility(false);
    }
    await expectAmount(count - index - 1);
    const lag = Date.now() - when;
    maxLag = Math.max(maxLag, lag);
    await page.waitForFunction(n => window.paints > n, before);
    console.log(new Date().toISOString(), index+1, "/",count, "release observed",lag,"ms after boundary", hidden ? "(resumed)" : "(visible)");
    if (index === 1) await shot("02-resumed");
  }
  const after = await read();
  assert.deepEqual(after.spendHistory, seed.state.spendHistory, "Rehearsing must leave spending intact");
  assert.deepEqual(after.evidence, []);
  assert.deepEqual(after.replayLog, []);
  assert.equal(after.policy.paused, false);
  assert(!requests.some(r => r.startsWith("POST ") && !r.includes("/LedgerService/GetObject") && !r.includes(".LedgerService/") && !r.includes(".StateService/")), "Unexpected request during rehearsal");
  await shot("03-cleared");
  // A lazy route must still load after dist has been replaced on disk.
  await go("ops/archive");
  await page.locator(".view-archive .panel").first().waitFor();
  await lab.close();
  console.log("Wall clock", Date.now() - start, "ms. Idle intervals", totalIdle, "ms with zero repaints. Longest observed lag including forced background", maxLag, "ms.");
}, { isolateBuild:true });
