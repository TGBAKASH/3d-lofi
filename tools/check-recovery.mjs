import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { LEDGER_KEY } from "../apps/web/src/lib/ledger.ts";
import { runBrowserTest } from "./browser-fixture.mjs";

assert(!process.argv.includes("--live-reads"), "Recovery tests use synthetic browser data only.");

await runBrowserTest("recovery", async ({ page, origin, go, shot, click, button, visible, requests }) => {
  // The shared fixture creates a clean, disposable browser context. Model
  // storage errors without deleting or replacing even the test tab's ledger.
  const broken = ' {"private-fixture":"雪"\r\n  ';
  await page.addInitScript(({ key, broken }) => {
    const read = Storage.prototype.getItem;
    const write = Storage.prototype.setItem;
    const fixture = window.recoveryFixture = {
      key, mode: location.search.slice(1), full: false, alternate: null, writes: 0,
      stored: () => read.call(localStorage, key),
    };
    Storage.prototype.getItem = function (name) {
      if (name === key) {
        if (fixture.mode === "denied") throw new DOMException("Blocked", "SecurityError");
        if (fixture.mode === "broken") return broken;
        if (fixture.mode === "missing") return null;
        if (fixture.mode === "changed") return fixture.alternate;
      }
      return read.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        if (fixture.full) throw new DOMException("Full", "QuotaExceededError");
        fixture.writes++;
      }
      return write.call(this, name, value);
    };
  }, { key: LEDGER_KEY, broken });

  const adjust = (patch, notify = false) => page.evaluate(({ patch, notify }) => {
    const fixture = window.recoveryFixture;
    Object.assign(fixture, patch);
    if (notify) window.dispatchEvent(new StorageEvent("storage", { key: fixture.key }));
  }, { patch, notify });
  const stored = () => page.evaluate(() => window.recoveryFixture.stored());
  const writes = () => page.evaluate(() => window.recoveryFixture.writes);
  const dialog = page.getByRole("dialog", { name: "Recover browser history" });
  const open = async () => {
    await click("Recovery options");
    await dialog.waitFor();
    assert(await dialog.evaluate(el => el.contains(document.activeElement)));
    assert(!((await dialog.innerText()).includes("private-fixture")));
  };
  const recovered = async () => {
    await dialog.waitFor({ state: "hidden" });
    await visible(/Browser history restored/);
    assert.equal(await button("Recovery options").count(), 0);
    await click("Dismiss", page.locator(".ledger-restored"));
  };
  const capture = async name => {
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await shot(name);
  };
  const download = async (label, file) => {
    const event = page.waitForEvent("download");
    await click(label, dialog);
    const result = await event;
    assert.equal(result.suggestedFilename(), "citadel-" + file);
    return readFile(await result.path(), "utf8");
  };
  const browserCopy = () => download("Download browser data", "browser-history.txt");
  const earlierCopy = () => download("Download earlier copy", "earlier-history.txt");
  const tabCopy = () => download("Download tab copy", "unsaved-history.json");

  await go("ops/tribunal");
  await click("0.25 SUI");
  await visible("View record in Archive");
  const original = await stored();
  assert.equal(JSON.parse(original).state.evidence.length, 1);
  await page.goto(origin + "/?broken#ops/tribunal");
  await visible(/Saved history is unavailable/);
  await click("0.25 SUI");
  await visible(/Temporary review/);
  assert.equal(await button("View record in Archive").count(), 0);
  assert(await button("Continue to simulation").isDisabled());
  await open();
  await capture("01-unreadable");
  assert.equal(await browserCopy(), broken);
  assert.equal(await button("Download tab copy").count(), 0);
  assert.equal(await button("Retry saving").count(), 0);
  await click("Check saved history");
  await visible(/History is still unavailable/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(await button("Recovery options").evaluate(el => document.activeElement === el));
  await open();
  await adjust({ mode: "" });
  await click("Check saved history");
  await recovered();
  assert.equal(await page.locator(".review-result").count(), 0);
  assert.equal(await writes(), 0);
  assert.equal(await stored(), original);

  // A previously saved detail can remain visible during an outage, but
  // neither a server copy nor a receipt can be sent from this view.
  await go("ops/archive");
  await page.locator(".record-row").first().click();
  await visible("Save to local API");
  await adjust({ mode: "missing" }, true);
  await visible(/Saving and sharing are paused until browser history is restored/);
  assert.equal(await button("Save to local API").count(), 0);
  assert.equal(await button("Publish public receipt").count(), 0);
  assert(await button("Recheck against today’s policy").isDisabled());
  assert(await button("Export JSON").isEnabled());
  await open();
  await visible(/Previously saved history is missing/);
  assert.equal(await earlierCopy(), original);
  assert.equal(await button("Download browser data").count(), 0);
  await adjust({ mode: "" });
  await click("Check saved history");
  await recovered();
  assert.equal(await writes(), 0);
  await visible("Save to local API");
  await page.evaluate(() => { location.hash = "ops/tribunal"; });

  await adjust({ full: true });
  await click("Over limit");
  await visible(/Temporary review/);
  await open();
  await visible(/Browser storage is full/);
  await capture("02-quota");
  assert.equal(await browserCopy(), original);
  const pending = await tabCopy();
  const copy = JSON.parse(pending);
  assert.equal(copy.state.evidence.length, 2);
  assert.equal(copy.state.evidence[0].decision.decision, "BLOCKED");
  assert.deepEqual(Object.keys(copy.state).sort(),
    ["attackResults", "evidence", "policy", "replayLog", "spendHistory", "vaultId"]);
  await click("Close recovery");
  await click("0.25 SUI");
  await open();
  assert.equal(await tabCopy(), pending, "Temporary reviews must stay out of the pending save");
  await click("Retry saving");
  await visible(/Saving is still paused/);
  assert.equal(await stored(), original);

  // A newer copy appears after the retry button was rendered.
  const changed = JSON.parse(original);
  changed.state.vaultId = "0x456";
  const alternate = JSON.stringify(changed);
  await adjust({ mode: "changed", alternate, full: false });
  await click("Retry saving");
  await visible(/Another change was detected/);
  assert.equal(await button("Retry saving").count(), 0);
  assert.equal(await writes(), 0);
  assert.equal(await browserCopy(), alternate);
  assert.equal(await earlierCopy(), original);
  assert.equal(await tabCopy(), pending);
  await page.setViewportSize({ width: 320, height: 568 });
  await dialog.evaluate(el => { el.scrollTop = 0; });
  await capture("03-mobile-conflict");
  await adjust({ mode: "" });
  await click("Check saved history");
  assert.equal(await writes(), 0, "Checking never writes");
  await click("Retry saving");
  await recovered();
  assert.equal(await writes(), 1);
  assert.equal(await stored(), pending);
  await page.reload();
  await visible("Review an instruction");
  assert.equal(await button("Recovery options").count(), 0);
  assert.equal(await stored(), pending);

  // Recovery also works as a second modal over Summit's Transfer lab.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + "/?denied");
  await click("Try transfer lab");
  await visible("First opening +2h");
  assert(await button("Review in Tribunal").isDisabled());
  assert(await button("This browser").isDisabled());
  await open();
  await visible(/No data is available for download/);
  assert.equal(await button(/Download/, dialog).count(), 0);
  await capture("04-access-blocked");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("dialog", { name: "Transfer lab" }).waitFor();
  assert(await button("Recovery options").evaluate(el => el === document.activeElement));
  await open();
  await adjust({ mode: "" });
  await click("Check saved history");
  await recovered();
  assert(await button("Review in Tribunal").isEnabled());
  assert.equal(await writes(), 0);
  assert.equal(await stored(), pending);
  assert(!requests.some(r => r.startsWith("POST ")));
});
