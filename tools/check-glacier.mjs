import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { marginMetrics, supplierValue } from "@citadel/liquidity/margin";
import { lendingPriceMarkets, priceSource, utcDay } from "@citadel/liquidity/lendingPrices";
import { buildFeeCall } from "@citadel/liquidity/feeCall";
import { parseReserveState } from "../apps/api/src/liquidity/suilend.ts";
import { runBrowserTest } from "./browser-fixture.mjs";
import { addTestAccount } from "./account-fixture.mjs";
import { captured, samplePosition } from "../apps/api/test/liquidityFixtures.ts";
import { decodeClaims } from "../apps/api/src/liquidity/positions.ts";
import { vaultPosition } from "../apps/api/src/liquidity/vaults.ts";
import { DAY, holding, short } from "@citadel/liquidity/money";

const {detail,turbos,other,vault}=captured;
const position=samplePosition("cetus"), testnet=samplePosition("test");
const owner=position.owner, empty="0x"+"7".repeat(64);
Object.assign(position,decodeClaims("mainnet",[position],captured.raw.cetus.events.map(e=>({...e,bcs:Buffer.from(e.bcs,"base64")}))).get(position.id));
const shares=vaultPosition(owner,vault,"7839357550",vault.source);
const credit=JSON.parse(readFileSync(new URL("../apps/api/test/fixtures/deepbook-margin.json",import.meta.url)));
const feeCapture=JSON.parse(readFileSync(new URL("../apps/api/test/fixtures/glacier-fee-payout.json",import.meta.url)));
const recoveryPlan=async()=>{
  const ref=({objectId,digest,version})=>({objectId,digest,version});
  const terms={network:"testnet",operation:"cetus-collect-fees",owner:testnet.owner,pool:testnet.pool.id,
    position:{...ref(feeCapture.input[0]),objectId:testnet.id},gas:ref(feeCapture.gas),types:[testnet.pool.a.type,testnet.pool.b.type],
    price:feeCapture.gasPrice,epoch:feeCapture.epoch,poolStart:feeCapture.input[1].owner.Shared.initialSharedVersion,
    configStart:feeCapture.input[2].owner.Shared.initialSharedVersion};
  const {digest}=await buildFeeCall(terms);
  return {...terms,digest,table:feeCapture.table,checkpoint:testnet.source.checkpoint,observedAt:Date.now()-1000};
};
const markets=credit.map(({input,at})=>({...input,clock:at,metrics:marginMetrics(input,at)}));
const reserves=JSON.parse(readFileSync(new URL("../apps/api/test/fixtures/suilend-reserves.json",import.meta.url)));
// Verified aggregate for USDC at checkpoint 361078793. Partial progress is synthetic.
const scanLargest=["94812454678","23877793255","8247213052","4754370349","2462407846"];
const supply=supplierValue(markets[1],"0x"+"a".repeat(64),credit[1].expected.user_supply_shares);
function fresh(item) {
  const now=Date.now();
  return JSON.parse(JSON.stringify(item,(_key,value)=>value?.expiresAt&&value?.quality?
    {...value,observedAt:now,fetchedAt:now,expiresAt:now+120000}:value));
}

await runBrowserTest("glacier",async({page,go,visible,click,field,button,shot,mobile})=>{
  await page.addInitScript(addTestAccount,{address:owner,chain:"sui:mainnet",chains:["sui:mainnet","sui:testnet"]});
  const requested=[];
  page.setDefaultTimeout(6000);
  let fail=false,wrong=false,old=false;
  let impairedHistory=false, recovered=false;
  let feeMode="success",releasePreview;
  let directMode="listed";
  let receiptMode="unknown",activityStale=false,pendingPlan;
  let wrongSupply=false;
  let marginMode="priced";
  let reserveMode="verified";
  let scanMode="paused",scanAt,finishScan;
  let priceMode="verified";
  const manager="0x"+"b".repeat(64);
  const previewCalls=()=>requested.filter(([path])=>path==="fee-preview");
  await page.route("**/api/liquidity/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.split("/").at(-1);
    const body=req.method()==="POST"?req.postDataJSON():null;
    requested.push([path,body]);
    const protocol=url.searchParams.get("protocol");
    const fill=data=>route.fulfill({json:fresh(data)});
    if(path==="suilend-reserves"){
      assert.equal(req.method(),"GET");assert.equal(url.search,"");
      const clock=Date.now()-(reserveMode==="late"?75000:0);
      const source={...reserves.source,label:"Suilend · Sui Mainnet",observedAt:clock,fetchedAt:clock,expiresAt:clock+120000};
      const items=reserves.rows.map(({row})=>{
        const state=parseReserveState(row);
        const asset=markets.find(p=>p.asset.type==="0x"+row.coin_type).asset;
        return {...state,asset,network:"mainnet",protocol:"suilend",id:row.id,market:row.lending_market_id,
          index:Number(row.array_index),clock,source,
          updatedSeconds:state.updatedSeconds+Math.floor(clock/1000)-Math.floor(reserves.clock/1000)};
      });
      if(reserveMode==="missing")items.splice(1,1);
      if(reserveMode==="wrong")items[1].asset={...items[1].asset,type:items[0].asset.type};
      return route.fulfill({json:{items,warnings:[],total:46}});
    }
    if(path==="margin-accounts"){
      assert.equal(body.owner,owner);
      assert.equal(body.network,"mainnet");
      assert(!req.url().includes(owner));
      const now=Date.now();
      const source={quality:"estimated",label:"DeepBook · unsigned Mainnet read",observedAt:now,fetchedAt:now,expiresAt:now+(marginMode==="expire"?1200:30000)};
      const account={id:manager,pool:"0x"+"c".repeat(64),owner,assets:[markets[2].asset,markets[1].asset],shares:["0","252994"],debtSide:1};
      const valuation={ratio:"1821897924",prices:[{raw:"936176",decimals:8},{raw:"99977582",decimals:8}]};
      const health={manager,source,threshold:"1100000000",balances:["419704","486830"],debts:["0","269368"],
        valuation:marginMode==="missing"?undefined:valuation};
      if(marginMode==="near"||marginMode==="critical"){
        const frozen=marginMode==="near"?"1200000":"1100000";
        health.balances=["0",frozen];health.debts=["0","1000000"];valuation.ratio=frozen+"000";
      }
      if(marginMode==="wrong")account.owner=empty;
      if(body.manager)assert.equal(body.manager,manager);
      return route.fulfill({json:{network:"mainnet",owner,accounts:[account],warnings:[],source,health:body.manager?health:undefined}});
    }
    if(path==="margin-pools"||path==="margin-supply"){
      // Shift the timestamps together so the elapsed accrual period stays exact.
      const now=Date.now(),delta=now-markets[0].clock;
      const shifted=markets.map(p=>({...p,clock:now,updatedAt:p.updatedAt+delta,limiter:{...p.limiter,updatedAt:p.limiter.updatedAt+delta}}));
      if(path==="margin-pools")return fill({items:shifted,warnings:[]});
      assert(!req.url().includes(body.owner));
      assert.equal(body.network,"mainnet");
      return fill({owner:wrongSupply?empty:body.owner,network:"mainnet",source:shifted[1].source,
        items:body.owner===empty?[]:[{...supply,pool:shifted[1]}],warnings:[],caps:1});
    }
    if(path==="margin-prices"){
      const pin=lendingPriceMarkets[1];
      assert.equal(url.search,"?id="+pin.pool);
      const at=Date.now();
      const candles=Array.from({length:31},(_,i)=>({at:utcDay(at)-(31-i)*DAY,price:i===15?"0.5":"1",volumeUsd:"100000"}));
      if(priceMode==="thin")candles[15].volumeUsd="37.1";
      if(priceMode==="gaps")candles.splice(5,11);
      return route.fulfill({json:{network:"mainnet",pool:pin.pool,coin:pin.coin,market:pin.id,interval:"day",currency:"usd",
        side:priceMode==="wrong"?"quote":pin.side,counter:pin.counter,candles,source:priceSource(at,candles)}});
    }
    if(path==="margin-concentration"){
      assert.equal(req.method(),"GET");
      assert.equal(url.searchParams.get("id"),markets[1].id);
      const next=url.searchParams.has("checkpoint");
      if(!next)scanAt=Date.now();
      if(next)assert.equal(url.searchParams.get("checkpoint"),"361078793");
      const observation={network:"mainnet",protocol:"deepbook",pool:markets[1].id,asset:markets[1].asset.type,
        entries:2418,total:"141810912540",source:{...markets[1].source,observedAt:scanAt,fetchedAt:scanAt,expiresAt:scanAt+120000,
          checkpoint:next&&scanMode==="mismatch"?361078794:361078793},
        ...next?{scanned:2418,observed:"141810912540",active:808,largest:scanLargest}:
          {scanned:400,observed:"300000000",active:109,largest:["20000000","18300000","15100000","12300000","10300000"]}};
      if(next&&scanMode==="paused")await new Promise(resolve=>{finishScan=resolve;});
      return route.fulfill({json:observation}).catch(()=>{});
    }
    if(path==="margin-history"){
      const p=markets.find(x=>x.id===url.searchParams.get("id"));
      return route.fulfill({json:{samples:[720000,360000].map((ms,i)=>({
        key:"mainnet:deepbook:"+p.id,source:{...p.source,observedAt:Date.now()-ms},
        values:{asset:p.asset.type,borrow:p.borrow,utilization:i?p.metrics.utilization:"750000000"}
      }))}});
    }
    if(path==="pools"){
      if(protocol==="turbos"&&fail)return fill({error:"Venue unavailable",items:null});
      return fill({items:protocol==="cetus"?[detail.pool,other]:[turbos],warnings:[]});
    }
    if(path==="pool")return fill({...detail,interval:url.searchParams.get("interval")});
    if(path==="vaults")return fill({items:[vault],warnings:[]});
    if(path==="history"){
      if(impairedHistory)return route.fulfill({status:200,contentType:"text/plain",body:"Offline fixture"});
      if(url.searchParams.get("kind"))return fill({samples:[]});
      const at=Date.now()-600_000;
      return route.fulfill({json:{samples:[{key:`mainnet:cetus:${detail.pool.id}`,
        source:{...detail.pool.source,fetchedAt:at,observedAt:at,expiresAt:at+120000},
        values:{liquidity:recovered?detail.pool.liquidity:String(BigInt(detail.pool.liquidity)*2n)}}]}});
    }
    if(path==="positions"){
      assert(!req.url().includes(body.owner));
      if(body.network==="testnet"&&directMode!=="listed")return fill({items:[],partial:true,warnings:["Only the first 128 position objects were inspected."]});
      const items=body.owner===empty?[]:body.network==="testnet"?[testnet]:body.protocol==="cetus"?[position]:body.protocol==="vaults"?[shares]:[];
      const rows=items.map(x=>wrong?{...x,owner:empty}:x);
      if(old)return route.fulfill({json:{items:rows,warnings:[]}});
      return fill({items:rows,warnings:[]});
    }
    if(path==="position"){
      assert.deepEqual(body,{network:"testnet",owner:testnet.owner,id:testnet.id});
      assert(!req.url().includes(testnet.id));
      return fill({...testnet,owner:directMode==="wrong"?empty:testnet.owner,pool:{...testnet.pool,source:testnet.source}});
    }
    if(path==="activity")return fill({activity:detail.activity,
      source:body.network==="testnet"?{...testnet.source,checkpoint:activityStale?detail.source.checkpoint:testnet.source.checkpoint}:detail.source});
    if(path==="fee-receipt"){
      assert.deepEqual(body,{plan:pendingPlan});
      if(receiptMode==="unknown")return route.fulfill({json:{outcome:"unconfirmed",digest:pendingPlan.digest,network:"testnet"}});
      return route.fulfill({json:{network:"testnet",owner:pendingPlan.owner,operation:pendingPlan.operation,
        pool:pendingPlan.pool,position:pendingPlan.position.objectId,digest:receiptMode==="wrong"?pendingPlan.gas.digest:pendingPlan.digest,
        checkpoint:pendingPlan.checkpoint,checkpointDigest:pendingPlan.gas.digest,effectsDigest:pendingPlan.position.digest,
        at:Date.now(),outcome:"collected",gasMist:"2324071",raw:["7300000","0"]}});
    }
    if(path==="fee-preview"){
      assert(!req.url().includes(body.owner));
      assert.deepEqual(body,{owner:testnet.owner,position:testnet.id,pool:testnet.pool.id,network:"testnet",protocol:"cetus"});
      const mode=feeMode;
      if(mode==="delay")await new Promise(resolve=>{releasePreview=resolve;});
      if(mode==="offline")return route.fulfill({contentType:"text/plain",body:"Offline fixture"});
      const now=Date.now(),expiresAt=now+(mode==="expire"?3000:30000);
      return route.fulfill({json:{operation:"cetus-collect-fees",network:"testnet",owner:testnet.owner,position:testnet.id,
        pool:mode==="mismatch"?detail.pool.id:testnet.pool.id,expiresAt,gasMist:"2324015",maximumGasMist:"10000000",
        fees:[holding(testnet.pool.a,"7100000"),holding(testnet.pool.b,"0")],
        source:{label:"Cetus Testnet · unsigned simulation",quality:"estimated",fetchedAt:now,observedAt:now,expiresAt,checkpoint:423146115},
      }}).catch(e=>{if(mode!=="delay")throw e;});
    }
    return fill({error:"Missing local test input"});
  });
  const nav=async pageName=>{
    await page.evaluate(name=>{location.hash="glacier/"+name;},pageName);
    await page.waitForFunction(name=>location.hash==="#glacier/"+name,pageName);
  };
  const check=async name=>{
    const over=await page.evaluate(()=>Array.from(document.querySelectorAll(".glacier,.gl-content,.glacier main,.gl-panel,.gl-grid,.gl-toolbar,.gl-row,.gl-plot"))
      .filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>el.className));
    assert.deepEqual(over,[],name+" page overflow");
    await shot((mobile?"mobile-":"")+name);
  };
  const activate=async()=>{await click("Connect wallet");await click("Connect Read-only fixture");await button("Connected account").waitFor();};
  await go("glacier");
  await visible("Trading activity");await visible("TVL across 3 loaded pools");await check("overview");
  if(mobile) {
    const start=page.viewportSize();
    await page.setViewportSize({width:320,height:640});
    await click("Refresh data");await visible("Refresh finished");
    await check("narrow-overview");await page.setViewportSize(start);
  }
  await page.getByRole("link",{name:"Explore pools"}).filter({visible:true}).first().click();
  await visible("Matching pools");await page.locator(".gl-pools tbody tr").nth(2).waitFor();
  await click("Turbos");
  assert.equal(await page.locator(".gl-pools tbody tr").count(),1);
  await field("Search pools").fill("IMAGINARY");
  await visible(/No matching pools/);await click("Reset");await click("Filters");
  await page.getByRole("combobox",{name:"Minimum TVL"}).selectOption("1000000");
  assert.equal(await page.locator(".gl-pools tbody tr").count(),2);
  await click("Reset");
  await check("explore");
  await page.locator(".gl-pools a").first().click();
  await visible("Liquidity depth");await check("detail");
  await click("Volume");await click("90D · 1d");await visible(/Completed daily/);
  const slider=page.getByRole("slider",{name:"Liquidity by tick"});
  await slider.press("Home");assert.equal(await slider.getAttribute("aria-valuenow"),"1");
  await click("Monitor pool");
  await nav("guardian");
  await visible("Monitored pools");
  const incident=page.locator(".gl-rule").filter({hasText:"Last confirmed"}).filter({hasText:"Liquidity decline"});
  await incident.waitFor();
  await click("Mark reviewed",incident);
  await incident.getByText("Reviewed",{exact:true}).waitFor();
  impairedHistory=true;await click("Refresh data");
  await incident.getByText(/Awaiting fresh evidence/).waitFor();
  await visible("Data provider unavailable");
  impairedHistory=false;recovered=true;await click("Refresh data");
  await incident.waitFor({state:"hidden"});
  await click("Resolved");
  await page.locator(".gl-rule").filter({hasText:"Cleared"}).filter({hasText:"Liquidity decline"}).waitFor();
  await check("guardian");
  await click("Stop monitoring");
  await visible(/Choose Monitor pool/);
  // Public monitoring must survive a reload without connecting a wallet.
  await nav("lending");
  await field("Comparison asset").selectOption(markets[1].id);
  await click("Monitor USDC utilization");await button("Stop monitoring USDC").waitFor();
  await field("Comparison asset").selectOption(markets[0].id);
  await click("Monitor SUI utilization");
  await nav("guardian");
  const useRule=field("Lending use · %");
  await useRule.fill("60");await click("Save monitoring settings");
  const loanAlerts=page.locator(".gl-rule").filter({hasText:"High lending utilization"});
  const dbAlert=loanAlerts.filter({hasText:"USDC · DeepBook"});
  const slAlert=loanAlerts.filter({hasText:"USDC · Suilend"});
  await dbAlert.waitFor();await slAlert.waitFor();
  assert.equal(await loanAlerts.count(),2);
  await click("Mark reviewed",slAlert);
  await slAlert.getByText("Reviewed",{exact:true}).waitFor();
  await page.reload();
  await slAlert.getByText("Reviewed",{exact:true}).waitFor();
  assert.equal(await slAlert.locator("a").getAttribute("href"),"#glacier/lending/"+markets[1].id);
  const savedLending=()=>page.evaluate(()=>localStorage.getItem("glacier.guardian.v1.lending"));
  assert.ok(!(await savedLending()).includes(owner));
  reserveMode="missing";await click("Refresh data");
  await slAlert.getByText(/Awaiting fresh evidence/).waitFor();
  assert.equal(await dbAlert.getByText(/Awaiting fresh evidence/).count(),0);
  await dbAlert.evaluate(el=>el.scrollIntoView({block:"center"}));await check("utilization-alert");
  await field("Sui network").selectOption("testnet");await visible(/Switch to Mainnet to monitor/);
  assert.equal(await loanAlerts.count(),0);
  const loanRequests=()=>requested.filter(([p])=>p==="margin-pools"||p==="suilend-reserves").length;
  const before=loanRequests();await click("Refresh data");await visible("Refresh finished");
  assert.equal(loanRequests(),before);
  reserveMode="wrong";await field("Sui network").selectOption("mainnet");
  await visible(/Inconsistent Suilend reserve identity/);
  await slAlert.getByText(/Awaiting fresh evidence/).waitFor();
  await useRule.fill("90");await click("Save monitoring settings");
  await dbAlert.waitFor({state:"hidden"});await slAlert.getByText(/Awaiting fresh evidence/).waitFor();
  reserveMode="verified";await click("Refresh data");await slAlert.waitFor({state:"hidden"});
  await click("Resolved");await slAlert.getByText(/Cleared/).waitFor();await dbAlert.getByText(/Cleared/).waitFor();
  await click("Stop monitoring SUI");assert.equal(await loanAlerts.count(),2);
  await click("Stop monitoring USDC");await visible(/Choose an asset in Lending/);
  assert.equal(await savedLending(),null);
  assert.equal(await loanAlerts.count(),0);
  await nav("yield/cetus/"+detail.pool.id);
  await visible("Projected pool APR");await click("30D");await visible(/Incomplete USD turnover/);
  await check("yield");
  for(const k of ["Gas","Rebalancing","Compounding","Swap fees","Other transactions"])await field(k+" per year").fill("1");
  await visible("User assumptions");
  const download=page.waitForEvent("download");await click("Export inputs and results");
  const report=JSON.parse(await (await import("node:fs/promises")).readFile(await (await download).path(),"utf8"));
  assert.equal(report.scenario.result.costs,"5");
  assert.equal(report.input.id,detail.pool.id);assert.equal(report.version,"glacier.yield.1");
  await nav("simulator/cetus/"+detail.pool.id);
  await visible("Hold or provide liquidity");
  await click("+50%");await visible("Above range");await click("Incentives end");
  await check("simulation");
  assert.equal(await field("Incentive change %").inputValue(),"-100");
  await page.getByRole("group",{name:"Liquidity strategy"}).getByText("Custom range").click();
  await field("Lower price").fill("9");await visible(/upper price must exceed/);
  assert.equal(await button("Export scenario").count(),0);
  await click("Reset assumptions");
  await page.getByRole("slider",{name:"Projected price scenarios"}).press("End");
  assert.equal(await field("USDC change %").inputValue(),"120");
  await click("-30%");await visible("Below range");
  assert.equal(requested.some(([name])=>name==="positions"),false);
  await nav("portfolio");
  await visible("Inspect a Sui address");await activate();
  await visible("Connected account");await visible("2 verified");await check("owned");
  await nav("lending");await visible("Your supply");await visible("15.381732 USDC");
  assert.equal(await page.locator(".gl-credit-list a").count(),7);
  const savedSupply=async()=>page.evaluate(id=>localStorage.getItem("glacier.supply.v1.mainnet."+id),owner);
  assert.equal(await savedSupply(),null);
  await click("Save supply history");await visible("1 saved observation");
  assert.ok((await savedSupply()).includes("15381732"));
  assert.ok(!(await savedSupply()).includes(supply.cap));
  await check("lending");
  const rates=page.getByRole("table",{name:/Variable rates and balances/});
  await rates.waitFor();
  const asset=field("Comparison asset");
  await asset.selectOption(markets[1].id);
  await visible("USDC · Variable rates and balances");await visible("2.9297%");
  await rates.evaluate(el=>el.closest("section").scrollIntoView({block:"center"}));
  await check("lending-comparison");
  await page.getByText("Sources and accounting",{exact:true}).click();
  await visible(/Suilend deducts unclaimed fees/);
  await visible("Suilend market · reserve 7");
  await page.getByText("Sources and accounting",{exact:true}).click();
  reserveMode="missing";await click("Refresh data");await visible(/No verified match/);
  assert.equal(await rates.count(),0);
  reserveMode="late";await click("Refresh data");await visible(/Refresh both markets/);
  assert.equal(await rates.count(),0);
  reserveMode="wrong";await click("Refresh data");await visible(/Inconsistent Suilend reserve identity/);
  assert.equal(await rates.count(),0);
  await page.getByRole("button",{name:"Refresh data",disabled:false}).waitFor();
  await button("Retry").focus();
  reserveMode="verified";await page.keyboard.press("Enter");await visible("2.9297%");
  await page.getByRole("link",{name:"Inspect USDC lending pool"}).click();
  await visible("Rate sensitivity");await visible(/2 local observations/);
  await visible("USDC · Variable rates and balances");assert.equal(await asset.count(),0);
  await check("lending-pool");
  const chart=page.getByRole("slider",{name:"USDC daily USD closes"});
  await visible("30 of 30");await visible(/Daily volatility reached/);
  await chart.focus();await chart.press("Home");
  assert.match(await chart.getAttribute("aria-valuetext"),/Close \$1$/);
  for(let i=0;i<15;i++)await chart.press("ArrowRight");
  assert.match(await chart.getAttribute("aria-valuetext"),/Close \$0\.5$/);
  await chart.press("End");
  priceMode="thin";await click("Refresh data");await visible(/1 trading day had less than/);
  assert.equal(await page.getByText(/Daily volatility reached/).count(),0);
  await chart.evaluate(el=>el.closest("section").scrollIntoView({block:"center"}));
  await check("lending-prices");
  priceMode="gaps";await click("Refresh data");await visible(/Volatility needs the latest/);
  priceMode="wrong";await click("Refresh data");await visible(/Lending price market mismatch/);
  assert.equal(await chart.count(),0);
  priceMode="verified";await click("Retry");await visible(/Daily volatility reached/);
  assert.equal(requested.filter(([name])=>name==="margin-concentration").length,0);
  await click("Scan supplier shares");await visible("Partial scan");
  await visible("400 of 2,418 records");await visible("Top five range");
  await click("Stop scan");await visible(/Scan stopped/);finishScan();
  scanMode="mismatch";await click("Scan again");await visible(/Inconsistent supplier share evidence/);
  assert.equal(await page.getByText("Complete scan",{exact:true}).count(),0);
  scanMode="verified";await click("Scan again");await visible("Complete scan");
  await visible("2,418 of 2,418 records");await visible("66.86%");await visible("94.6%");
  await page.locator(".gl-supplier-scan").evaluate(el=>el.scrollIntoView({block:"center"}));
  await check("supplier-scan");
  const scenario=page.getByRole("slider",{name:"Scenario utilization"});
  await scenario.press("End");await visible("Hypothetical utilization");await visible(/This reaches the borrowing limit/);
  await click("Reset to pool");await visible("Observed utilization");
  await page.getByRole("link",{name:/All lending markets/}).click();
  await visible("15.381732 USDC");
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),empty);
  await visible(/No active DeepBook supply/);
  await button("Save supply history").waitFor();
  assert.equal(await page.getByText("1 saved observation").count(),0);
  assert.equal(await page.getByText("15.381732 USDC",{exact:true}).count(),0);
  wrongSupply=true;
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),owner);
  await visible(/Supply account mismatch/);
  wrongSupply=false;
  await click("Retry");await visible("15.381732 USDC");
  await visible("1 saved observation");
  await click("Clear supply history");await button("Save supply history").waitFor();
  assert.equal(await savedSupply(),null);
  assert.equal(requested.some(([p])=>p==="margin-accounts"),false);
  await click("Check margin accounts");
  await page.getByRole("combobox",{name:"Margin manager"}).selectOption(manager);
  await visible("1.821897924×");await visible(/Liquidation can be permissionless/);
  const shock=page.getByRole("slider",{name:"DEEP price change"});
  await shock.press("Home");await visible("−90%");
  await click("Reset price");await check("borrower");
  marginMode="missing";await click("Refresh margin accounts");
  await visible(/The price check was unavailable/);
  assert.equal(await shock.count(),0);
  marginMode="expire";await click("Refresh margin accounts");await visible("Risk ratio");
  await visible(/The margin check expired/);assert.equal(await shock.count(),0);
  const watchName="glacier.guardian.v1.mainnet."+owner+".margin";
  const savedMargin=()=>page.evaluate(key=>[localStorage.getItem(key),localStorage.getItem(key+".events")],watchName);
  assert.deepEqual(await savedMargin(),[null,null]);
  marginMode="near";await click("Refresh margin accounts");await visible("1.2×");
  await click("Monitor margin account");await visible(/Guardian · monitoring/);
  await nav("guardian");
  await visible("Near liquidation threshold");
  const [savedManager,marginEvents]=await savedMargin();
  assert.equal(JSON.parse(savedManager),manager);assert.ok(!marginEvents.includes("balances"));
  const near=page.locator(".gl-rule").filter({hasText:"Near liquidation threshold"});
  await click("Mark reviewed",near);await near.getByText("Reviewed",{exact:true}).waitFor();
  marginMode="critical";
  // Exercise a real foreground timer without forcing a manual refresh.
  const automatic=page.waitForRequest(req=>req.url().endsWith("/margin-accounts"),{timeout:26000});
  assert.equal((await automatic).postDataJSON().manager,manager);
  const critical=page.locator(".gl-rule").filter({hasText:"At or below liquidation threshold"});
  await button("Mark reviewed",critical).waitFor();
  await critical.evaluate(el=>el.scrollIntoView({block:"center"}));
  await check("margin-alert");
  marginMode="missing";await click("Refresh data");await visible("Margin prices unavailable");
  await critical.getByText(/Awaiting fresh evidence/).waitFor();
  marginMode="wrong";await click("Refresh data");await visible(/identity or debt side mismatch/);
  await critical.getByText(/Awaiting fresh evidence/).waitFor();
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),empty);
  await visible("Choose a manager →");
  assert.equal(await critical.count(),0);
  marginMode="priced";
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),owner);
  await visible(/Risk ratio 1.821897924×/);
  await click("Resolved");await critical.getByText(/Cleared/).waitFor();
  await click("Stop margin monitoring and clear alerts");
  assert.deepEqual(await savedMargin(),[null,null]);assert.equal(await critical.count(),0);
  await click("Open");await click("Monitor wallet");
  await visible("Out of range");
  assert.ok(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("glacier.guardian.v1.mainnet.")&&k.endsWith(".events"))));
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),empty);
  await click("Monitor wallet").catch(()=>{});
  assert.equal(await page.locator(".gl-rule").filter({hasText:"Out of range"}).count(),0);
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),owner);
  await click("Stop wallet monitoring");
  assert.equal(await page.evaluate(id=>localStorage.getItem(`glacier.guardian.v1.mainnet.${id}.events`),owner),null);
  await nav("portfolio");await visible("2 verified");
  await click("Save on device");await visible("Clear and stop");
  assert.ok(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("glacier.wallet."))));
  await click("Clear and stop");await visible("Save on device");
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("glacier.wallet."))),false);
  await page.locator('a[href="#glacier/position/'+position.id+'"]').click();
  await visible("Composition");await visible("Above range");await visible(/0\.013374/);await check("position");
  assert.equal(await button("Preview Testnet fees").count(),0);
  assert.equal(previewCalls().length,0);
  await page.getByRole("link",{name:"Simulate position"}).click();
  await visible("Current position");await visible("Position USD");await visible("Compare ranges");
  await nav("vaults");await visible("Managed");await visible(/View 7.83935755 shares/);await check("vault");
  await nav("portfolio");await visible("2 verified");
  await field("Public Sui address").fill("0x1");await click("View positions");await visible(/Use a nonzero/);
  await field("Public Sui address").fill(empty);await click("View positions");await visible(/No supported positions/);
  assert.equal(await page.getByText(short(position.id)).count(),0);
  await click("Return to connected wallet");await visible("2 verified");
  await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),empty);
  await visible(/No supported positions/);
  wrong=true;await page.evaluate(id=>window.accountFixture.select(id,"sui:mainnet"),owner);
  await visible(/Position identity mismatch/);
  assert.equal(await page.getByText(short(position.id)).count(),0);
  wrong=false;old=true;await click("Refresh");await visible(/data or prices are stale/);
  old=false;await click("Connected account");await click("Disconnect");await visible("Inspect a Sui address");
  assert.equal(await page.getByText(short(position.id)).count(),0);
  await field("Sui network").selectOption("testnet");
  await field("Public Sui address").fill(owner);await click("View positions");await visible("1 verified");
  assert.equal(requested.filter(([name,b])=>name==="positions"&&b.network==="testnet").every(([,b])=>b.protocol==="cetus"),true);
  const testPosition=async()=>{await page.locator('a[href="#glacier/position/'+testnet.id+'"]').click();await visible("Composition");};
  await testPosition();
  await visible("Watch only · "+short(owner));
  assert.equal(await button("Preview Testnet fees").count(),0);
  assert.equal(previewCalls().length,0);
  await click("Stop watching");
  await page.evaluate(id=>window.accountFixture.select(id,"sui:testnet"),testnet.owner);
  await activate();
  await button("Preview Testnet fees").waitFor();
  assert.equal(previewCalls().length,0);
  await click("Preview Testnet fees");
  await visible("Estimated trading fees");await visible("0.002324015 Testnet SUI");
  assert.equal(previewCalls().length,1);
  await check("fee-preview");
  assert.equal(await button("Prepare Testnet wallet review").count(),0);
  await page.getByText("What the simulation checks").click();
  await visible(/Two coin::zero calls/);
  feeMode="offline";await click("Preview Testnet fees");
  await visible("The liquidity API is unavailable.");
  assert.equal(await page.getByText("Estimated trading fees",{exact:true}).count(),0);
  feeMode="mismatch";await click("Preview Testnet fees");
  await visible(/could not be verified for this position/);
  feeMode="expire";await click("Preview Testnet fees");
  await visible("Estimated trading fees");await visible(/This fee preview expired/);
  assert.equal(await page.getByText("Estimated trading fees",{exact:true}).count(),0);
  feeMode="delay";await click("Preview Testnet fees");
  await visible(/Checking the position and simulating/);
  await page.evaluate(id=>window.accountFixture.select(id,"sui:testnet"),empty);
  await visible(/This position could not be verified/);
  assert.equal(typeof releasePreview,"function");releasePreview();
  await page.evaluate(id=>window.accountFixture.select(id,"sui:testnet"),testnet.owner);
  await button("Preview Testnet fees").waitFor();
  assert.equal(await page.getByText("Estimated trading fees",{exact:true}).count(),0);
  feeMode="success";await click("Preview Testnet fees");await visible("Estimated trading fees");
  await field("Sui network").selectOption("mainnet");
  await visible("Position lookup");
  assert.equal(await page.getByText("Estimated trading fees",{exact:true}).count(),0);
  assert.equal(await button("Preview Testnet fees").count(),0);
  await field("Sui network").selectOption("testnet");
  await button("Preview Testnet fees").waitFor();
  assert.equal(await page.getByText("Estimated trading fees",{exact:true}).count(),0);
  assert.equal(previewCalls().length,6);
  pendingPlan=await recoveryPlan();
  const pendingName="glacier.testnet.fee.pending.v1."+testnet.owner+"."+testnet.id;
  await page.evaluate(([name,plan])=>localStorage.setItem(name,JSON.stringify(plan)),[pendingName,pendingPlan]);
  await nav("portfolio");await visible("Portfolio");
  await nav("position/"+testnet.id);
  const savedPlan=()=>page.evaluate(name=>localStorage.getItem(name),pendingName);
  await button("Check Testnet receipt").waitFor();
  assert.equal(requested.filter(([name])=>name==="fee-receipt").length,0);
  await click("Check Testnet receipt");await visible(/Settlement not yet confirmed/);
  assert.ok(await savedPlan());
  receiptMode="wrong";await click("Check Testnet receipt");await visible(/receipt does not match/);
  assert.ok(await savedPlan());
  const readCount=name=>requested.filter(([k])=>k===name).length;
  const positionsBefore=readCount("positions"),activityBefore=readCount("activity");
  activityStale=true;receiptMode="ok";await click("Check Testnet receipt");
  await visible(/Receipt verified\. The latest position, pool or activity could not be refreshed/);
  assert.ok(await savedPlan());
  activityStale=false;await click("Check Testnet receipt");await visible(/Fee collection confirmed on Testnet/);
  await page.waitForFunction(name=>!localStorage.getItem(name),pendingName);
  assert.ok(readCount("positions")>positionsBefore&&readCount("activity")>activityBefore);
  assert.equal(readCount("fee-prepare"),0);
  await visible("0.002324071 Testnet SUI");
  const receiptLink=page.locator('a[href="https://suiscan.xyz/testnet/tx/'+pendingPlan.digest+'"]');
  await receiptLink.evaluate(el=>el.scrollIntoView({block:"center"}));
  await check("fee-receipt");
  directMode="wrong";await nav("portfolio");await click("Refresh data");
  await visible("Find a direct position");
  await field("Position NFT ID").fill("0x99");await click("Look up NFT");await visible(/Enter a full Sui object ID/);
  await field("Position NFT ID").fill(testnet.id);await click("Look up NFT");await visible(/Direct position identity mismatch/);
  assert.equal(await button("Preview Testnet fees").count(),0);
  directMode="available";await click("Retry");await button("Preview Testnet fees").waitFor();
  await visible(/Coverage is incomplete/);await visible("Composition");
  assert.equal(readCount("position"),2);
  directMode="listed";
  await nav("pools");await visible("Switch to Mainnet");await click("Switch to Mainnet");
  fail=true;
  await visible("Matching pools");await click("Refresh data");await visible(/Turbos pools ·/);
  assert.ok(await page.locator(".gl-pools a").count()>0);
  assert.equal(await page.evaluate(()=>window.accountFixture.signatureCalls()),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("mysten-dapp-kit:selected-wallet-and-address")),null);
});
