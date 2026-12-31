import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeSuiAddress } from "../packages/policy/src/index.ts";
import { PLAN_FORMAT, PLAN_KEY, PLAN_LIMIT, PLAN_MAX_BYTES } from "../apps/web/src/lib/planFile.ts";
import { runBrowserTest } from "./browser-fixture.mjs";

assert(!process.argv.includes("--live-reads"), "Saved-plan tests are always offline.");

await runBrowserTest("library", async ({ page, context, origin, go, click, button, field, visible, shot, requests }) => {
  await go("ops/gate");
  const library = page.locator(".plan-library");
  const summary = library.locator("summary");
  const preview = library.getByRole("region", { name: "Plan preview" });
  const amount = field("Amount in SUI"), recipient = field("Recipient");
  const saved = () => page.evaluate(key => localStorage.getItem(key), PLAN_KEY);
  const upload = text => library.locator('input[type="file"]').setInputFiles({
    name: "private-plan.json", mimeType: "application/json", buffer: Buffer.from(text),
  });
  async function download(label, filename = "citadel-plan.json") {
    const event = page.waitForEvent("download");
    await click(label);
    const file = await event;
    assert.equal(file.suggestedFilename(), filename);
    return readFile(await file.path(), "utf8");
  }
  async function checkWidth() {
    const widths = await library.evaluate(root => Array.from(root.querySelectorAll(
      ".library-inner,.library-entry,.preview-plan,.mono,.actions",
    )).filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 2).map(e => e.className));
    assert.deepEqual(widths, []);
  }
  await click("This browser");
  await amount.fill("0.100000001");
  await recipient.fill("0xba");
  await field("Guardian").selectOption("RIPPLE");
  await click("Add request");
  await amount.fill("0.15");
  await recipient.fill("0xda");
  await field("Guardian").selectOption("ROUTER");
  await summary.click();
  await field("Plan name").fill("Travel allowances");
  await click("Save a copy");
  await visible("Saved a copy in this browser.");
  const original = await saved();
  const [copy] = JSON.parse(original);
  const exported = await download("Export JSON");
  const file = JSON.parse(exported);
  assert.deepEqual(Object.keys(file).sort(), ["createdAt", "id", "name", "requests", "sample", "schema"]);
  assert.equal(file.schema, PLAN_FORMAT);
  assert.equal(file.name, "Travel allowances");
  assert.equal(file.sample, false);
  assert.deepEqual(file.requests, [
    { amount: "0.100000001", recipient: normalizeSuiAddress("0xba"), agent: "RIPPLE" },
    { amount: "0.15", recipient: normalizeSuiAddress("0xda"), agent: "ROUTER" },
  ]);
  assert.deepEqual(file.requests, copy.requests);
  assert.equal(original, await saved());

  await click("Reset example");
  await amount.fill("0.88");
  await upload(exported);
  await preview.waitFor();
  await visible("2 requests · 0.250000001 SUI total");
  assert.equal(await amount.inputValue(), "0.88");
  await click("Show full addresses");
  for (const draft of file.requests) await preview.getByText(draft.recipient, { exact: true }).waitFor();
  await checkWidth();
  await shot("01-file-preview");
  await click("Cancel", preview);
  await preview.waitFor({ state: "hidden" });
  assert.equal(await amount.inputValue(), "0.88");

  // Let a slower first file complete after a second preview. Neither file
  // can replace the draft, and only the second preview can stay active.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    window.firstRead = new Promise(resolve => {
      File.prototype.arrayBuffer = function () {
        File.prototype.arrayBuffer = read;
        resolve();
        return new Promise(finish => { window.finishRead = async () => finish(await read.call(this)); });
      };
    });
  });
  await upload(JSON.stringify({ ...file, name: "Late preview" }));
  await page.evaluate(() => window.firstRead);
  await upload(exported);
  await preview.getByText("Travel allowances", { exact: true }).waitFor();
  await page.evaluate(() => window.finishRead());
  assert.equal(await preview.locator(".plan-title").innerText(), "Travel allowances");
  await amount.fill("0.89");
  await preview.waitFor({ state: "hidden" });
  await amount.fill("0.88");
  assert.equal(await saved(), original);
  for (const [text, message] of [
    ["{", /UTF-8 JSON/], [" ".repeat(PLAN_MAX_BYTES + 1), /32 KB/],
    [exported.replace('"amount":', '"amount":"1", "amount":'), /duplicate field/],
    [JSON.stringify({ ...file, approvals: ["approved"] }), /extra fields/],
    [JSON.stringify({ ...file, requests: [{ ...file.requests[0], amount: "-4" }] }), /Request 1\./],
  ]) {
    await upload(text);
    await visible(message);
    assert.equal(await amount.inputValue(), "0.88");
    assert.equal(await saved(), original);
    assert.equal(await button("Load plan").count(), 0);
  }
  await upload(exported);
  await click("Load plan");
  assert.equal(await amount.inputValue(), "0.100000001");
  assert.equal(await recipient.inputValue(), file.requests[0].recipient);
  assert.equal(await button("This browser").getAttribute("aria-pressed"), "true");
  await click("Edit request 2");
  assert.equal(await field("Guardian").inputValue(), "ROUTER");
  assert.equal(await saved(), original);

  await summary.click();
  await amount.fill("0.42");
  await click(/^Travel allowances\b/);
  assert.deepEqual(JSON.parse(await download("Export copy")), copy);
  assert.equal(await amount.inputValue(), "0.42");
  await click("Cancel", preview);
  await click("Remove Travel allowances");
  await click("Keep");
  assert.equal(await saved(), original);

  // Use only a second blank page in this new test context, served locally in memory.
  const peer = await context.newPage();
  const local = origin + "/library-test-tab";
  await peer.route(local, route => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Plan test tab</title>" }));
  await peer.goto(local);
  const publish = raw => peer.evaluate(({ key, raw }) => {
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
  }, { key: PLAN_KEY, raw });
  try {
    await peer.evaluate(key => new Promise(resolve => {
      navigator.locks.request(key, () => new Promise(release => {
        window.releaseLibraryLock = release;
        resolve(true);
      }));
    }), PLAN_KEY);
    await click("Save a copy");
    await visible(/Another tab is updating/);
    assert.equal(await saved(), original);
    await peer.evaluate(() => window.releaseLibraryLock());

    await click(/^Travel allowances\b/);
    const replacement = JSON.stringify([{ ...copy, name: "Replacement" }]);
    await publish(replacement);
    await visible(/Saved plans changed in another tab/);
    await preview.waitFor({ state: "hidden" });
    await button(/^Replacement\b/).waitFor();
    assert.equal(await amount.inputValue(), "0.42");

    // Same-tab synthetic replacement gives no storage event, exercising the compare-before-write guard.
    await click("Remove Replacement");
    await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: PLAN_KEY, raw: original });
    await click("Remove copy");
    await button(/^Travel allowances\b/).waitFor();
    assert.equal(await saved(), original);
    await click("Remove Travel allowances");
    await click("Remove copy");
    await visible("Removed the saved copy.");
    assert.equal(await saved(), "[]");

    for (const broken of ["{partial data", JSON.stringify([copy, copy]), "x".repeat(70_000)]) {
      await publish(broken);
      await visible(/Saved plans are unreadable/);
      assert(await button("Save a copy").isDisabled());
      assert.equal(await download("Download recovery file", "citadel-saved-plans-recovery.txt"), broken);
      assert.equal(await saved(), broken);
      assert.equal(await amount.inputValue(), "0.42");
      await publish(null);
      await button("Download recovery file").waitFor({ state: "hidden" });
    }

    const crowded = Array.from({ length: PLAN_LIMIT }, (_, i) => ({
      ...copy, id: "plan-" + i, name: i ? "Travel " + i : "A".repeat(64),
    }));
    await publish(JSON.stringify(crowded));
    await visible(/Library full/);
    assert(await button("Save a copy").isDisabled());
    await page.setViewportSize({ width: 390, height: 844 });
    await click(/^AAAA/);
    await click("Show full addresses");
    await checkWidth();
    await preview.scrollIntoViewIfNeeded();
    await shot("02-mobile-library");
    await page.setViewportSize({ width: 320, height: 720 });
    await checkWidth();
    await click("Cancel", preview);
    await click(/^Remove AAAA/);
    await checkWidth();
    await publish(original);
    await button(/^Travel allowances\b/).waitFor();
    assert.equal(await button("Remove copy").count(), 0);
    await click(/^Travel allowances\b/);
    await click("Load plan");
    assert.equal(await amount.inputValue(), "0.100000001");
    assert.equal(await saved(), original);
  } finally { await peer.close(); }

  // Simulate a quota failure for the plan key only. Recovery remains private
  // and file export works even when the collection cannot be read at all.
  await summary.click();
  await page.evaluate(key => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Full", "QuotaExceededError");
      return original.call(this, name, value);
    };
  }, PLAN_KEY);
  await click("Save a copy");
  await visible(/Could not update saved plans/);
  assert.equal(await saved(), original);
  await page.evaluate(key => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new DOMException("Disabled", "SecurityError");
      return read.call(this, name);
    };
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, PLAN_KEY);
  await visible(/Browser storage is unavailable/);
  assert(await button("Save a copy").isDisabled());
  assert.equal(await button("Download recovery file").count(), 0);
  assert.deepEqual(JSON.parse(await download("Export JSON")).requests, file.requests);
  await page.reload();
  await summary.click();
  await button(/^Travel allowances\b/).waitFor();
  assert.equal(await saved(), original);
  assert(!requests.some(path => path.startsWith("POST ")));
});
