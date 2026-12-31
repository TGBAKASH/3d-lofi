import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";

await runBrowserTest("comparison", async ({ page, context, go, visible, button, click, field, shot, requests }) => {
  const key = "lofi-citadel-v1";
  const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const comparison = page.getByRole("region", { name: "Compare records" });
  const row = name => comparison.locator(".review-pair").filter({ has: page.locator("dt").filter({ hasText: name }) });
  async function capture(name, target = comparison) {
    await target.evaluate(el => el.scrollIntoView({ block: "start" }));
    const overflow = await comparison.locator(".review-pair, .review-side, .review-pair dd, .review-section").evaluateAll(
      els => els.filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2).map(el => el.className));
    assert.deepEqual(overflow, [], name + " should fit");
    await shot(name);
  }

  await go("ops/tribunal");
  await click("Over limit");
  await click("View record in Archive");
  await visible("All records");
  assert.equal(await button("Compare records").count(), 0);
  await go("ops/tribunal");
  await click("0.25 SUI");
  await click("View record in Archive");
  const first = await read();
  assert.equal(first.state.evidence.length, 2);
  await button("Compare records").press("Enter");
  await visible("Different policy decisions");
  await visible(/B requests 2\.25 SUI more than A/);
  assert(await comparison.locator("h3").evaluate(el => el === document.activeElement));
  assert.equal(await comparison.getByRole("button", { name: /Recheck|Publish|Save|Export/ }).count(), 0);
  assert.equal(await row("Requested amount").getAttribute("data-changed"), "true");
  assert.match(await row("Requested amount").innerText(), /0\.25 SUI/);
  assert.match(await row("Requested amount").innerText(), /2\.5 SUI/);
  await capture("01-compare-transfer");
  await click("Differences only");
  assert.equal(await row("Requested recipient").count(), 0);
  assert.equal(await row("Per-transaction limit").getAttribute("data-changed"), "true");
  await capture("02-rules", row("Per-transaction limit"));
  await click("Close comparison");
  await visible("All records");
  assert(await button("Compare records").evaluate(el => el === document.activeElement));
  assert.deepEqual(await read(), first);

  await go("ops/redteam");
  await click("Check all 9");
  await visible("9 as expected · 0 different");
  await click("View example in Archive");
  await click("All records");
  await click("Examples");
  await field("Search evidence").fill("Approved recipients");
  const selected = page.locator(".record-row").filter({ hasText: "Approved recipients" });
  await selected.click();
  await click("Compare records");
  const saved = await read();
  const [example] = saved.state.evidence;
  assert.equal(example.title, "Policy example · Approved recipients");
  await field("Find record B").fill("missing record");
  await visible("No other records match that search.");
  assert(await field("Compare with").isDisabled());
  await field("Find record B").fill("0.25 SUI");
  await field("Compare with").selectOption(first.state.evidence[0].id);
  await visible("Illustrative example · passed");
  await visible("No dry run recorded");
  const recipients = row("Command 1 · recipient");
  assert.equal(await recipients.getAttribute("data-changed"), "true");
  assert.equal(await row("Requested recipient").getAttribute("data-changed"), "false");
  assert.equal(await recipients.locator("code").first().innerText(), example.proposal.intent.commands[0].to);
  assert.equal(await recipients.locator("code").last().innerText(), example.proposal.declared.recipient);
  assert(await recipients.locator("mark").count() > 0);
  await capture("03-changed-recipient", row("Requested recipient"));
  await page.setViewportSize({ width: 390, height: 844 });
  const recordB = first.state.evidence[0];
  const picker = field("Compare with");
  assert.equal(await picker.inputValue(), recordB.id, "Selection must keep the full ID");
  const choice = await picker.locator("option:checked").innerText();
  assert(choice.startsWith("#" + recordB.id.slice(-8) + " · " + recordB.title),
    "The selected short ID should precede the title on a narrow screen");
  await capture("04-phone");
  await page.setViewportSize({ width: 320, height: 640 });
  await capture("05-narrow-address", recipients);
  await comparison.getByText("Record IDs and exact times", { exact: true }).click();
  await visible(new Date(example.createdAt).toISOString());
  await row("Record ID").getByText(recordB.id, { exact: true }).waitFor();
  await capture("06-record-details", row("Record ID"));
  await click("Back to record A");
  await click("All records");
  assert.equal(await field("Search evidence").inputValue(), "Approved recipients");
  assert.equal(await button("Examples").getAttribute("aria-pressed"), "true");
  assert.deepEqual(await read(), saved);

  // Synthetic multi-tab history change. An aged-out record must never be
  // silently replaced with a different comparison target.
  await selected.click();
  await click("Compare records");
  await field("Compare with").selectOption(saved.state.evidence.at(-1).id);
  const missing = await field("Compare with").inputValue();
  const tab = await context.newPage();
  await tab.goto(page.url());
  await tab.evaluate(({ key, missing }) => {
    const archive = JSON.parse(localStorage.getItem(key));
    const records = archive.state.evidence;
    if (records.at(-1).id !== missing) throw new Error("Select the oldest record to check retention.");
    const incoming = Array.from({ length: 121 - records.length }, (_, i) => ({
      ...records[0], id: "rotation-" + i, createdAt: Date.now(),
    }));
    archive.state.evidence = [...incoming, ...records].slice(0, 120);
    localStorage.setItem(key, JSON.stringify(archive));
  }, {key,missing});
  await visible(/The second record is no longer available/);
  assert.equal(await comparison.locator(".review-heads").count(), 0);
  await field("Compare with").selectOption(first.state.evidence[0].id);
  await visible("No dry run recorded");
  await tab.close();
  assert(!requests.some(path => path.startsWith("POST ") || /walrus|SimulateTransaction|ExecuteTransaction|\/api\/evidence/.test(path)));
});
