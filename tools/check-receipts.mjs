import assert from "node:assert/strict";
import { createDefaultPolicy, createSuiProposal, DAY, evaluatePolicy } from "../packages/policy/src/index.ts";
import { LEDGER_KEY } from "../apps/web/src/lib/ledger.ts";
import { runBrowserTest } from "./browser-fixture.mjs";
import { createSuiFixture } from "./sui-fixture.mjs";

const sui = createSuiFixture();
const checkpoint = "9007199254740999";

// Simulate the browser recovering a request after it closed. This fixture
// has no extension, no signing action, and no access to an external node.
await runBrowserTest("receipts", async ({ page, go, visible, button, click, field, shot, requests }) => {
  const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)).state, LEDGER_KEY);
  const lookups = () => requests.filter(path => path.endsWith("/GetTransaction")).length;
  const receipt = page.getByRole("region", {name:"Testnet receipt"});
  const save = "Record payment in this browser";
  const capture = async id => {
    await receipt.evaluate(el => el.scrollIntoView({block:"start"}));
    const overflow = await receipt.evaluate(el => [el,...el.querySelectorAll("dd, .btn, .copy-value, .mono")]
      .filter(node => node.clientWidth > 0 && node.scrollWidth > node.clientWidth+2).map(e => e.className));
    assert.deepEqual(overflow,[]);
    await shot(id);
  };
  const seed = async (age = 30_000, suffix = 0) => {
    const at = Date.now()-age, amount = String(550000000 + suffix);
    const digest = await sui.seedReceipt({recipient:sui.agent, amount, timestampMs:at, checkpoint});
    const policy = createDefaultPolicy({ vaultId:"demo",owner:"0x0",allowedRecipients:[sui.agent],allowedPackages:[] });
    const proposal = createSuiProposal({agent:"GLACIER",recipient:sui.agent,amount:"0."+amount},{
      vaultId:policy.vaultId,id:"proposal-"+suffix,nonce:"nonce-"+suffix,createdAt:at-3000,
    });
    proposal.simulation = { status:"success", messages:["Local receipt fixture"], gasUsed:"1900000" };
    const decision = evaluatePolicy({policy,proposal,now:at-2000,spendHistory:[],replayLog:[]});
    const evidence = [{
      id:"ev-lookup-"+suffix,kind:"handoff",createdAt:at-1000,title:"Wallet request · Outcome unknown",
      summary:"Unverified receipt for an offline test.",expectedDigest:digest,proposal,decision,
    }];
    const state = {vaultId:sui.vaultId, policy, spendHistory:[], replayLog:[], attackResults:[], evidence};
    await page.evaluate(({key,state}) => localStorage.setItem(key,JSON.stringify({version:0,state})),{key:LEDGER_KEY,state});
    await page.reload();
    return { digest, at, state };
  };
  await go("ops/execution");
  const start = await seed();
  await visible("One wallet request needs checking");
  assert.equal(lookups(),0);
  await shot("01-reload");
  await click(/^Check request 0\.55 SUI/);
  await visible("Expected digest from simulation");
  await visible(start.digest);
  assert.equal(await button("Save to local API").count(),0);
  assert.equal(await button("Recheck against today’s policy").count(),0);
  await capture("02-recovery");
  assert.equal(lookups(),0);
  let first = true;
  async function check(mode) {
    const previous = lookups();
    sui.state.receipt = mode;
    await click(first ? "Check on Testnet" : "Check again",receipt);
    first = false;
    await button("Check again",receipt).waitFor();
    assert.equal(lookups(),previous+1);
  }
  for (const mode of ["missing","missingTime","missingCheckpoint","missingEffects","missingAmount","incompleteGas",
    "missingBytes","missingChanges","differentBytes","wrongSender","wrongDigest","wrongEffects","mismatch"]) {
    await check(mode);
    await visible("Outcome unverified");
    assert.equal(await button(save).count(),0);
    assert.deepEqual(await read(),start.state);
    if (mode === "missing") {
      await visible(/no matching receipt yet/);
      await capture("03-missing");
    }
  }
  await check("success");
  await visible("Testnet confirms the payment");
  await visible(checkpoint);
  await visible("0.002 SUI");
  await visible("-0.552 SUI");
  await receipt.getByText("Check full addresses").click();
  await visible(sui.sender);
  await capture("04-proof");
  await page.setViewportSize({width:320,height:650});
  await capture("05-narrow");
  await check("credit");
  await visible("Net storage credit");
  await visible("-0.5499 SUI");
  await capture("06-credit");
  await check("success");
  assert.deepEqual(await read(),start.state,"A lookup must not edit a browser ledger");
  await button(save).press("Enter");
  await visible(/Saved in this browser · Payment recorded/);
  const done = await read();
  assert.equal(done.evidence.length,1);
  assert.equal(done.evidence[0].id,start.state.evidence[0].id);
  assert.equal(done.evidence[0].txDigest,start.digest);
  assert.equal(done.evidence[0].nodeRead.checkpoint,checkpoint);
  assert.equal(done.replayLog.length,1);
  assert.deepEqual(done.spendHistory,[{asset:"SUI",amount:"550000000",at:start.at,proposalId:"proposal-0"}]);
  assert(!JSON.stringify(done).includes(sui.sender));
  await capture("07-counted");
  await page.reload();
  await click("Transfers");
  await field("Search evidence").fill(checkpoint);
  await page.locator(".record-row").click();
  await visible(/Saved in this browser · Payment recorded/);
  first = true;
  await check("success");
  await visible("Matches the saved Testnet result.");
  assert.equal(await button(save).count(),0);
  await check("failure");
  await visible(/This differs from the saved result/);
  assert.deepEqual(await read(),done);
  await capture("08-conflicting");

  await page.setViewportSize({width:1200,height:850});
  for (const [index,mode,age] of [[1,"failure",60_000],[2,"success",DAY+60_000]]) {
    await go("ops/execution");
    await seed(age,index);
    await click(/^Check request 0\.55/);
    await visible("Expected digest from simulation");
    first = true;
    await check(mode);
    if (mode === "failure") {
      await visible("Testnet reports a failed transfer");
      await capture("09-gas-only");
      await click("Save failed result");
      await visible(/Saved in this browser · Failed transfer/);
      assert.equal((await read()).spendHistory.length,0);
      assert.equal((await read()).replayLog.length,0);
    } else {
      await visible(/over 24 hours old/);
      await click("Save historical payment");
      await visible(/Saved in this browser · Payment recorded/);
      await visible("0 / 2 SUI");
      await capture("10-historical");
    }
  }
  assert(!requests.some(path => path.startsWith("POST ") && !path.endsWith("/GetTransaction")));
  console.log(lookups(),"read-only fixture lookups, no wallet, external request, simulation or submission");
}, { sui });
