import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFeeCall,TESTNET_CETUS_FEES as pins } from "@citadel/liquidity/feeCall";
import { holding } from "@citadel/liquidity/money";
import { samplePosition } from "../apps/api/test/liquidityFixtures.ts";
import { runBrowserTest } from "./browser-fixture.mjs";
import { addTestAccount } from "./account-fixture.mjs";

// This checks the dApp Kit handoff up to a keyless extension that always
// refuses. The local API is intercepted and all external writes are denied.
const p=samplePosition("test");
p.pool.deployment={origin:pins.core,expected:pins.corePublished,published:pins.corePublished,version:pins.version};
const f=JSON.parse(readFileSync(new URL("../apps/api/test/fixtures/glacier-fee-payout.json",import.meta.url)));
const ref=({objectId,version,digest})=>({objectId,version,digest});
const terms={network:"testnet",operation:"cetus-collect-fees",owner:p.owner,pool:p.pool.id,position:{...ref(f.input[0]),objectId:p.id},
  gas:ref(f.gas),price:f.gasPrice,epoch:f.epoch,types:[p.pool.a.type,p.pool.b.type],
  configStart:f.input[2].owner.Shared.initialSharedVersion,poolStart:f.input[1].owner.Shared.initialSharedVersion};
const {digest}=await buildFeeCall(terms);
const checkpoint=f.checkpoint;
await runBrowserTest("glacier-fee-review",async({page,go,click,button,field,shot,visible,mobile})=>{
  await page.addInitScript(addTestAccount,p.owner);
  let calls=0,mode="normal";
  await page.route("**/api/liquidity/**",async route=>{
    const req=route.request(),resource=new URL(req.url()).pathname.split("/").at(-1);
    const reply=data=>route.fulfill({json:data});
    const now=Date.now(),source={label:"Testnet fixture",quality:"chain",fetchedAt:now,observedAt:now,expiresAt:now+90000,checkpoint};
    if(resource==="positions")return reply({items:[{...p,source,pool:{...p.pool,source}}],warnings:[]});
    if(resource==="activity")return reply({activity:[],source});
    if(resource==="fee-prepare"){
      calls++;
      assert.deepEqual(req.postDataJSON(),{network:"testnet",protocol:"cetus",owner:p.owner,position:p.id,pool:p.pool.id});
      const expiresAt=now+(mode==="expiry"?1600:30000);
      return reply({plan:{...terms,digest:mode==="wrong"?f.gas.digest:digest,observedAt:now,checkpoint,table:f.table},
        preview:{network:"testnet",operation:terms.operation,owner:p.owner,position:p.id,pool:p.pool.id,
          fees:[holding(p.pool.a,mode==="change"?"92":"71"),holding(p.pool.b,"0")],gasMist:"2324015",maximumGasMist:"10000000",
          expiresAt,source:{...source,quality:"estimated",expiresAt}}});
    }
    if(resource==="pools")return reply({items:[],warnings:[],total:0});
    throw Error("Unexpected fee review request "+resource);
  });
  await go("glacier/portfolio");
  await field("Sui network").selectOption("testnet");
  await click("Connect wallet");await click("Connect Read-only fixture");
  await page.locator('a[href="#glacier/position/'+p.id+'"]').click();
  const start="Prepare Testnet wallet review",sign="Review in Testnet wallet";
  const prompts=()=>page.evaluate(()=>window.accountFixture.signatureCalls());
  await button(start).waitFor();assert.equal(calls,0);
  mode="wrong";await click(start);await visible(/transaction differs/);
  mode="expiry";await click(start);await button(sign).waitFor();await visible(/The review expired/);
  mode="normal";await click(start);await visible(/Two coin::zero calls/);
  await button(sign).evaluate(el=>el.closest("section").scrollIntoView({block:"center"}));
  await shot(mobile?"fee-review-phone":"fee-review");
  await click("Discard review");await button(start).waitFor();
  assert.equal(await prompts(),0);
  await click(start);await button(sign).waitFor();mode="change";await click(sign);await visible(/estimate or position changed/);
  assert.equal(await prompts(),0);
  mode="normal";await click(start);await click(sign);await visible(/wallet response could not be confirmed/);
  assert.equal(await prompts(),1);
  assert.equal(await button("Submit signed Testnet transaction").count(),0);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("glacier.testnet.fee.pending."))),false);
  assert.equal(calls,7);
  console.log("One keyless refusal. Zero signed payloads or submissions.");
});
