import assert from "node:assert/strict";
import { runBrowserTest } from "./browser-fixture.mjs";
import { advisoryPreview, receiptPreview } from "../packages/policy/src/disclosures.ts";

// All requests use the isolated browser and local fixtures. Every API request
// from this page is intercepted, including unexpected write attempts.
await runBrowserTest("consent", async ({ page, context, origin, go, shot, button, click, visible, requests }) => {
  const key = "lofi-citadel-v1";
  const model = "test-model", endpoint = "https://advisory.example";
  const publisher = "https://publisher.example", aggregator = "https://aggregator.example";
  const blobId = "C".repeat(43), aggregatorUrl = aggregator+"/v1/blobs/"+blobId;
  const health = {
    ok:true, service:"lofi-citadel-api", network:"testnet",
    ai:{configured:true,mode:"external-openai-compatible",model,origin:endpoint},
    walrus:{publisher,aggregator,requiresConfirmation:true,receiptSchema:"citadel-receipt/v1"},
  };
  const local = { ...health, ai:{configured:false, mode:"deterministic-local", model:null,origin:null},
    walrus:{...health.walrus,publisher:"",aggregator:""} };
  const note = {agentId:"GLACIER",title:"Illustrative note",summary:"This is a fixture explanation.",severity:"info",advisory:true};
  const external = {provider:"external:"+model,notes:[note],advisory:true};
  const receipt = {ok:true,blobId,aggregatorUrl};
  let service = local, commentary = external, publication = receipt;
  let copyOK = false, hold;
  const writes = [], unexpected = [];
  const pause = path => {
    const started = Promise.withResolvers(), released = Promise.withResolvers(), done = Promise.withResolvers();
    hold = {path,started,released,done};
    return { started:started.promise, release:async()=>{released.resolve(); await done.promise;} };
  };
  await page.route(origin+"/api/**",async route=>{
    const req = route.request(), path = new URL(req.url()).pathname.slice(5);
    let json;
    if(req.method()==="GET" && path==="health") json = service;
    else if(req.method()==="POST" && ["tribunal","evidence","archive/walrus"].includes(path)) {
      const body = req.postDataJSON();
      writes.push({path,body});
      json = path==="tribunal" ? commentary : path==="archive/walrus" ? publication :
        {record:copyOK?body:{...body,id:"unrelated-review"}};
    } else {
      unexpected.push(req.method()+" "+path);
      json = {ok:false};
    }
    const waiting = hold?.path===path ? hold : undefined;
    if(waiting) {hold=undefined; waiting.started.resolve(); await waiting.released.promise;}
    await route.fulfill({json});
    waiting?.done.resolve();
  });
  const stored = () => page.evaluate(k=>JSON.parse(localStorage.getItem(k)).state,key);
  const advisory = page.getByText("Optional external explanation",{exact:true});
  const publish = page.getByText("Publish a Walrus Testnet receipt",{exact:true});
  const cb = page.getByRole("checkbox");
  const ask = "Request explanation", issue = "Publish public receipt", save = "Save to local API";
  const disclose = async (heading,action) => {
    await heading.click();
    await cb.waitFor();
    assert(!await cb.isChecked());
    assert(await button(action).isDisabled());
  };
  const toggle = async () => {await cb.check();assert(await cb.isChecked());};
  const archive = () => click("View record in Archive");
  const last = () => writes.at(-1);
  const center = async locator => locator.evaluate(el=>el.scrollIntoView({block:"center"}));
  const untilIdle = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  const refresh = async () => {
    const complete = page.waitForResponse(r=>r.url()===origin+"/api/health");
    await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
    await complete;
    await untilIdle();
  };

  await go("ops/tribunal");
  await visible(/Local API connected/);
  await click("0.25 SUI");
  await visible("Guardian notes");
  assert.equal(await advisory.count(),0);
  await archive();
  await visible(/Receipt publishing is unavailable/);
  assert(!await button(save).isDisabled());
  await shot("01-local");
  service={...health,network:"mainnet"};
  await refresh();
  await visible(/Browser only/);
  assert(await button(save).isDisabled());
  assert.equal(await publish.count(),0);
  service=health; await refresh();
  await click(/^Tribunal/,page.locator(".side-nav"));
  await disclose(advisory,ask);
  await visible(/Only the summary below/);
  const initial = await stored();
  const first = initial.evidence[0];
  assert.deepEqual(JSON.parse(await page.getByLabel("Model summary").innerText()),advisoryPreview(first));
  await toggle();
  await center(cb);
  await shot("02-preview");
  await advisory.click();
  await untilIdle();
  await disclose(advisory,ask);
  await toggle();
  assert.equal(writes.length,0);
  // Working on another request must void the old review's affirmative choice.
  await click("Over limit");
  await visible("Local review");
  await disclose(advisory,ask);
  await toggle();
  const preflight = pause("health");
  await click(ask);
  await preflight.started;
  await click("0.25 SUI");
  await visible(/This request fits the local policy/);
  await preflight.release();
  await untilIdle();
  assert.equal(writes.length,0,"the user switched reviews before the POST");
  await disclose(advisory,ask);
  await toggle();
  service={...health,ai:{...health.ai,model:"changed-model"}};
  await click(ask);
  await visible(/Nothing shared/);
  assert.equal(writes.length,0);
  service=health;
  commentary={...external,notes:[note,note]};
  await toggle();
  await click(ask);
  await visible(/No validated commentary/);
  assert.equal(writes.length,1);
  assert.equal(last().path,"tribunal");
  assert(await button(ask).isDisabled());
  const current = (await stored()).evidence[0];
  assert.equal(last().body.externalAdvisory,true);
  assert.deepEqual(last().body.disclosure,{model,origin:endpoint,summary:advisoryPreview(current)});
  assert(!JSON.stringify(last().body.disclosure).includes(current.proposal.declared.recipient));
  await shot("03-invalid-note");
  // A late, valid response must never appear on the next review.
  commentary=external;
  const delayed = pause("tribunal");
  await toggle(); await click(ask);
  await delayed.started;
  await click("Over limit");
  await visible("Local review");
  await delayed.release();
  await untilIdle();
  assert.equal(await page.getByText(note.summary).count(),0);
  await disclose(advisory,ask);
  await toggle(); await click(ask);
  await visible(/This is a fixture explanation/);
  assert.equal(await button("Continue to simulation").count(),0,"notes never authorize a blocked request");
  await center(page.getByText(note.title));
  await shot("04-advisory");
  const afterNotes = await stored();
  assert(!JSON.stringify(afterNotes).includes(note.summary),"external commentary stays outside the ledger");
  const blocked = afterNotes.evidence[0];
  assert.equal(blocked.decision.decision,"BLOCKED");
  await archive();
  await click(save);
  await visible(/API could not confirm this copy/);
  assert.equal(last().path,"evidence");
  copyOK=true; await click(save);
  await visible(/local API confirmed a copy/);
  assert.deepEqual(last().body,blocked);
  assert.equal(writes.length,5);
  await disclose(publish,issue);
  const preview = JSON.parse(await page.getByLabel("Public receipt summary").innerText());
  assert.deepEqual(preview,receiptPreview(blocked));
  for(const value of [blocked.id,blocked.proposal.declared.recipient,blocked.decision.fingerprint,blocked.proposal.id])
    assert(!JSON.stringify(preview).includes(value));
  await toggle();
  await center(cb);
  await shot("05-receipt-disclosure");
  await click("All records");
  const records = page.locator(".record-row");
  await records.first().click();
  await disclose(publish,issue);
  await toggle();
  service={...health,walrus:{...health.walrus,publisher:"https://other.example"}};
  await click(issue);
  await visible(/Nothing shared/);
  assert.equal(writes.length,5);
  assert(!await cb.isChecked());
  service=health;
  const holdSave = pause("health");
  await click(save); await holdSave.started;
  await click("All records"); await records.nth(1).click();
  await holdSave.release(); await untilIdle();
  assert.equal(writes.length,5,"no copy after switching during the health check");
  await disclose(publish,issue);
  await toggle();
  const holdReceipt = pause("health");
  await click(issue); await holdReceipt.started;
  await click("All records"); await records.first().click();
  await holdReceipt.release(); await untilIdle();
  assert.equal(writes.length,5,"no publication after switching during the health check");
  await disclose(publish,issue);
  publication={...receipt,aggregatorUrl:"https://other.example/v1/blobs/"+blobId};
  await toggle(); await click(issue);
  await visible(/Publication was not confirmed/);
  assert.equal(last().path,"archive/walrus");
  assert.equal(last().body.confirmPublish,true);
  assert.deepEqual(last().body.disclosure,{publisher,aggregator,summary:preview});
  assert.equal(last().body.evidenceId,blocked.id);
  assert((await stored()).evidence.every(r=>!r.walrusBlobId));
  assert(!await cb.isChecked());
  await page.setViewportSize({width:345,height:745});
  await center(cb); await shot("06-unconfirmed");
  publication=receipt;
  const sent = pause("archive/walrus");
  await toggle(); await click(issue); await sent.started;
  assert(await cb.isDisabled());
  await click("All records"); await records.nth(1).click();
  await sent.release();
  await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).state.evidence[0].walrusBlobId,key);
  const withReceipt = await stored();
  assert.deepEqual(withReceipt.evidence[0],{...blocked,walrusBlobId:blobId,walrusUrl:aggregatorUrl});
  assert(withReceipt.evidence.slice(1).every(r=>!r.walrusBlobId));
  assert.equal(await page.getByRole("link",{name:/Retrieve public/}).count(),0);
  await click("All records"); await records.first().click();
  const link = page.getByRole("link",{name:/Retrieve public/});
  assert.equal(await link.getAttribute("href"),aggregatorUrl);
  assert.equal(await link.getAttribute("rel"),"noreferrer");
  assert.equal(await publish.count(),0);
  await center(link); await shot("07-confirmed");
  assert.equal(writes.length,7);
  assert.deepEqual(unexpected,[]);
  assert(!requests.some(r=>r.startsWith("POST ")||r.includes("/v1/blobs/")),"no requests outside page fixtures");
  console.log("Seven intentional fixture submissions. Zero external POSTs, wallet actions or publication requests.");
});
