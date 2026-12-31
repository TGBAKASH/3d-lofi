import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";

await runBrowserTest("handoff", async ({page, go, shot, click, button, field, visible, requests}) => {
  const base = 1_800_000_000_000;
  const key = "lofi-citadel-v1";
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const panel = page.getByRole("region", { name: "Forecast and local review" });
  const cards = panel.locator("dl > div");
  const review = async () => {
    await click("Review in Tribunal");
    await panel.waitFor();
    await page.locator(".review-result:focus").waitFor();
  };
  const capture = async id => {
    await panel.evaluate(el => el.scrollIntoView({ block: "center" }));
    await shot(id);
    const overflow = await panel.locator("*").evaluateAll(els =>
      els.filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.className));
    assert.deepEqual(overflow, [], id);
  };

  await page.clock.setFixedTime(new Date(base));
  await go("ops/gate");
  await visible("First opening +2h");
  assert.match(await page.locator(".projection-why").innerText(), /0\.2 SUI short/);
  await review();
  assert.equal(await cards.count(), 2);
  assert.match(await cards.first().innerText(), /Forecast · Sample · Now.*Blocked.*0\.55 SUI before.*0\.2 SUI short.*Approval threshold also met/s);
  assert.match(await cards.last().innerText(), /Review · This browser.*Approval needed.*2 SUI before.*1\.25 SUI after/s);
  assert.match(await panel.innerText(), /1\.45 SUI in sample payments.*#1 alone with 0 SUI recorded/s);
  await capture("01-sample");
  const initial = (await stored()).state;
  assert.equal(initial.evidence.length, 1);
  assert.equal(initial.evidence[0].decision.decision, "NEEDS_HUMAN_APPROVAL");
  assert.deepEqual(initial.spendHistory, []);
  assert.deepEqual(initial.replayLog, []);
  assert.doesNotMatch(JSON.stringify(initial), /handoff|forecast|priorities|rehearsal|1450000000|550000000/i);

  await click("Back to plan");
  await click("Try a priority conflict");
  await field("Preview time").fill("120");
  await review();
  assert.match(await cards.first().innerText(), /Sample · \+2h.*0\.4 SUI before.*0\.1 SUI short/s);
  assert.match(await cards.last().innerText(), /2 SUI before.*1\.5 SUI after/s);
  assert.match(await panel.innerText(), /#1 would use 0\.95 SUI first.*#2 alone/s);
  const conflict = (await stored()).state;
  assert.equal(conflict.evidence.length, 2);
  assert.equal(conflict.evidence[0].proposal.declared.amount, "500000000");
  assert.doesNotMatch(JSON.stringify(conflict), /950000000/);
  await page.setViewportSize({width:320, height:640});
  await capture("02-priority-narrow");
  await click("Back to plan");
  assert.equal(await field("Preview time").inputValue(), "120");
  await click("Compare order");
  await review();
  assert.equal(await cards.count(), 1, "a hidden slider is not a staged estimate");
  assert.match(await panel.innerText(), /Compare order tests two schedules.*#2 alone/s);
  await capture("03-stages-narrow");
  await click("Back to plan");
  await click("At one time");
  await click("Test another address");
  await review();
  assert.match(await cards.last().innerText(), /Blocked.*2 SUI unchanged.*Recipient allowlist/s);
  assert.equal(await button("Continue to simulation").count(), 0);
  await capture("04-recipient-narrow");

  // Use a synthetic browser record that expires one millisecond before the grant.
  const at = base + 3_600_123;
  const seed = await stored();
  seed.state.spendHistory = [{ asset: "SUI", amount: "1450000000", at: at - 86_400_000, proposalId: "fixture" }];
  seed.state.policy.agents.find(g => g.agentId === "GLACIER").expiresAt = at + 1;
  await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [key, seed]);
  await page.setViewportSize({width:1366, height:800});
  await go("ops/gate");
  await page.reload();
  await click("This browser");
  await click("Jump to opening");
  await review();
  assert.match(await cards.first().innerText(), /Forecast · This browser.*\.123.*Approval needed.*2 SUI before.*1\.25 SUI after/s);
  assert.match(await cards.last().innerText(), /Blocked.*0\.55 SUI before.*0\.2 SUI short/s);
  assert.match(await panel.innerText(), /1\.45 SUI would leave the 24-hour window/);
  assert.equal(await button("Continue to simulation").count(), 0);
  await capture("05-pinned-browser");
  await click("Pause transfers");
  await visible("Review out of date");
  assert.match(await cards.last().innerText(), /Previous review/);
  await click("Recheck now");
  await panel.waitFor({state:"detached"});
  assert.deepEqual((await stored()).state.spendHistory, seed.state.spendHistory);
  assert.deepEqual((await stored()).state.replayLog, []);
  assert(!requests.some(req => req.startsWith("POST ") || /SimulateTransaction|ExecuteTransaction|walrus/.test(req)));
});
