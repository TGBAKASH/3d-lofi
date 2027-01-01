import test from "node:test";
import assert from "node:assert/strict";
import { exportCase, importCase, calculateCase, marketCase, withoutBids, POOL_ID, TRADE_SOURCE, type DeskCase, MAX_CASE } from "../src/risk/case.ts";
import { exampleCase } from "./deskFixture.ts";
import { assessStudy, defaultStudy, emptyPool, emptyProviders, MAX_PROVIDER_TEXT, reviewStudy, studyAge, studyChanges, studyExport, type StudyDraft } from "../src/risk/study.ts";
import { scenarioExplanation, scenarioLabel, riskHeadline, percent } from "../src/risk/studyText.ts";
import { compareCases, evaluatePin, repricePin } from "../src/risk/compare.ts";
import { adjustedBid, depthColumns } from "../src/risk/depth.ts";

const now = Date.UTC(2026,11,27,12,0,15);
const sample = (): DeskCase & {study:StudyDraft} => ({
  ...exampleCase(), allocation:"32000", study:{
    ...defaultStudy(), inventorySUI:"600000", slippageBps:"90", refillBps:"388",
    pool:{...emptyPool(),reserveSUI:"100000000",reserveUSDC:"200000000",feeBps:"30",extraCostUSDC:"10",
      providerShares:"2, 2498",observedUTC:"2026-12-27 12:00:00"},
  },
});

test("risk case export contains reproducible assumptions and exact independently recalculated outcomes", () => {
  const input=sample();
  const exported=JSON.parse(exportCase(input,now));
  const risk=exported.calculations.executionRisk;
  assert.equal(risk.book.scenarios.find((r:{id:string})=>r.id==="selected").netUSDC,"990016.46");
  assert.equal(risk.book.firstExcessSlippageDropBps,0);
  assert.equal(risk.book.firstFailingPriceDropBps,1);
  assert.equal(risk.pool.boundary.after.withdrawalBps,2920);
  assert.equal(risk.staging.minimum.refillBps,388);
  assert.equal(risk.staging.adverse.minimum,null);
  assert.equal(risk.position.adverseRevaluationUSDC,"4000");
  assert.equal(exported.evidenceAtExport.pool,"current");
  const expected=structuredClone(risk);
  risk.pool.selected.netUSDC="999999999";
  risk.book.firstFailingPriceDropBps="Never";
  exported.evidenceAtExport={currentBook:true, origin:"snapshot"};
  exported.inputs.study.pool.downloadURL="https://example.invalid";
  exported.inputs.study.verified=true;
  exported.inputs.study.pool.approved=true;
  const restored=importCase(JSON.stringify(exported));
  assert.deepEqual(restored,{...input,imported:true});
  const study=assessStudy(restored,now);
  assert.equal(study.evidence.currentBook,false);
  assert.equal(study.evidence.origin,"file");
  assert.deepEqual(studyExport(study),expected);
  assert(study.book.selected.passes && study.book.selected.exceedsSlippage);
  assert.match(riskHeadline(study),/slippage exceeds 0.9%/);
});

test("incomplete, malformed or excessive risk settings stop the report and suppress stale alternatives", () => {
  const data=sample();
  const valid=JSON.parse(exportCase(data,now));
  for(const study of [
    {...data.study,inventorySUI:"-1"},{...data.study,depthCutBps:"1.2"},
    {...data.study,slippageBps:"10000"},{...data.study,providerExitBps:200},
    {...data.study,stages:"1"},{...data.study,refillBps:"1e2"},{...data.study,moveBps:""},
    ...[{reserveSUI:""},{reserveUSDC:"99.0000001"},{feeBps:"10000"},{providerShares:"10.5,2"},
      {providerShares:"1,"},{providerShares:"10001"},{extraCostUSDC:"nan"},{shareBps:"-1"},
      {observedUTC:"2026-02-29 12:00:00"},{observedUTC:"2026-01-01 24:00:00"},
      {observedUTC:"2026-01-01T12:00:00+01:00"},{observedUTC:"tomorrow"}]
      .map(patch=>({...data.study,pool:{...data.study.pool,...patch}})),
  ]){
    const input={...data,study:study as StudyDraft};
    assert(reviewStudy(input,now).issue);
    assert.equal(evaluatePin(input),undefined);
    assert.throws(()=>exportCase(input,now));
    assert.throws(()=>importCase(JSON.stringify({...valid,inputs:{...valid.inputs,study}})));
  }
  assert.throws(()=>importCase(JSON.stringify({...valid,ignored:"☕".repeat(45_000)})));
});

test("provider clocks and manual reserve ages stay separate and a refresh drops manual pool data",()=>{
  const data=marketCase({
    schema:"citadel.market.v1", poolId:POOL_ID, observedAt:now-1000, fetchedAt:now, bids:[{price:"2",size:"50000"}],
    bestAsk:"2.02",referencePrice:"2.01",independent:{price:"2.001",source:TRADE_SOURCE,observedAt:now-70000},
  });
  data.ticket.quantity="50000";
  data.study=sample().study;
  assert(studyAge(data,now+20_000).currentComparison);
  assert(!studyAge(data,now+20_001).currentComparison);
  assert.equal(studyAge(data,now+75_000).pool,"current");
  assert.equal(studyAge(data,now+75_001).pool,"stale");
  assert(studyAge(data,now+75_001).currentBook);
  assert.equal(studyAge(data,now-30_001).pool,"future");
  assert(!studyAge(data,now+89_001).currentBook);
  const restored=importCase(exportCase(data,now));
  assert(!studyAge(restored,now).currentBook);
  assert.equal(data.source.kind,"snapshot");
  if (data.source.kind==="snapshot") {
    const next=marketCase({...data.source.snapshot,observedAt:now},data);
    assert.equal(next.study,undefined);
  }
});

test("editing numeric study inputs is visible in a pin without inventing a change to selected proceeds",()=>{
  const a=sample(), b=sample();
  b.study.pool!.providerShares="2,2498";
  b.study.inventorySUI="600000.000";
  b.study.pool!.observedUTC="2026-12-27T12:00:00.000Z";
  assert.deepEqual(studyChanges(a),studyChanges(b));
  b.study.pool!.shareBps="5000";
  b.study.moveBps="300";
  const result=compareCases(evaluatePin(a)!,evaluatePin(b)!);
  assert.equal(result.delta!.net,0n);
  assert.equal(result.delta!.margin,0n);
  assert.deepEqual(result.edits,[
    {label:"Price drop · bp",before:"200",after:"300"},
    {label:"Pool allocation · bp",before:"10000",after:"5000"},
  ]);
});

test("starting without bids requires a new mark and never carries a sample buyer, pool or hidden book assumptions",()=>{
  assert.throws(()=>withoutBids("",sample()));
  assert.throws(()=>withoutBids("0",sample()));
  const empty=withoutBids("2.0",sample());
  assert.deepEqual(empty.source,{kind:"empty",bids:[]});
  assert.equal(empty.study,undefined);
  assert.equal(empty.ticket.outsideCapacity,"0");
  assert.equal(empty.ticket.outsidePrice,"2");
  assert.equal(empty.shock.removeBestLevel,false);
  assert.equal(empty.allocation,"0");
  const initial=assessStudy(empty,now);
  assert.equal(initial.book.selected.net,null);
  assert.equal(initial.evidence.origin,"empty");
  assert.equal(initial.evidence.currentBook,false);
  assert.equal(initial.pool,null);
  assert.equal(evaluatePin(empty)!.primary.result,null);
  const a={...empty,study:sample().study};
  const study=assessStudy(a,now);
  assert.equal(study.pool!.normalSearch.tested,1);
  assert.equal(study.pool!.normalSearch.best!.shareBps,10_000);
  assert.equal(study.pool!.full.net,992_024_607_780n);
  assert.equal(study.exposureBasis,"pool");
  assert.equal(study.position!.remaining,100_000_000_000_000n);
  assert.equal(study.position!.markLoss,4_000_000_000n);
  const file=exportCase(a,now);
  assert.deepEqual(importCase(file),{...a,imported:true});
  assert.deepEqual(JSON.parse(file).calculations.baseline,{basis:"pool",netUSDC:"992024.60778",marginUSDC:"2024.60778"});
  const pin=evaluatePin(a)!;
  assert.equal(pin.primary.result!.net,992_024_607_780n);
  const b=structuredClone(a);
  b.study.pool!.extraCostUSDC="11";
  assert.equal(compareCases(pin,evaluatePin(b)!).delta!.net,-1_000_000n);
  b.ticket.outsideCapacity=b.ticket.quantity;
  b.allocation=b.ticket.quantity;
  assert.equal(evaluatePin(b)!.primary.basis,"split");
  assert.equal(assessStudy(b,now).exposureBasis,"split");
  for(const invalid of [
    (c:typeof a)=>{c.shock.removeBestLevel=true;},
    (c:typeof a)=>{c.shock.depthHaircutBps=10;},
    (c:typeof a)=>{c.shock.withdrawnSUI="100";},
    (c:typeof a)=>{c.source.bids=sample().source.bids;},
    (c:typeof a)=>{c.study.pool!.shareBps="9999";},
  ]){
    const parsed=JSON.parse(file);
    invalid(parsed.inputs);
    assert.throws(()=>importCase(JSON.stringify(parsed)));
  }
});

test("the largest allowed manual book, custom pool, long fields and all 12 stages export within the replay limit",()=>{
  const data=sample();
  data.source={kind:"manual",bids:Array.from({length:200},(_,i)=>({
    price:("999999999999."+String(999999999999-i)).padStart(40,"0"),
    size:"80000000.1".padStart(40,"0"),
  }))};
  Object.assign(data.ticket,{quantity:"16000000020",lotSize:"0.1",referencePrice:"999999999999.999999999999",
    outsidePrice:"999999999999.999999999999",outsideCapacity:"16000000020",fixedCostUSDC:"18446744073709.551615"});
  data.study.stages="12";
  const assignments=data.source.bids.map((row,i)=>(i+1)+"\t"+row.price+"\t0.1").join("\r\n");
  data.study.providers={...emptyProviders(),orders:assignments.padEnd(MAX_PROVIDER_TEXT,"\t"),exitCount:"10"};
  data.study.pool!.providerShares="100, 100, 100, 100, 100, 100, 100, 100, 100, 100";
  data.study.pool!.reserveSUI="1000000000";
  data.shock.removeBestLevel=false;
  data.allocation="0.1";
  const file=exportCase(data,now);
  assert(Buffer.byteLength(file)<=MAX_CASE);
  assert.deepEqual(importCase(file),{...data,imported:true});
});

test("anonymous assignments round-trip, age independently and are compared by numeric value",()=>{
  const input=sample();
  input.study.providers={
    orders:"1,1.997,100000\n2,1.989,50000\n1,1.975,100000",
    exitCount:"1", observedUTC:"2026-12-27 12:00:01.015",
  };
  const exported=JSON.parse(exportCase(input,now));
  const actual=exported.calculations.executionRisk.book;
  assert.equal(exported.evidenceAtExport.providers,"current");
  assert.deepEqual(actual.attributed,{
    coveredSUI:"250000",unassignedSUI:"690000",withdrawnSUI:"200000",rankingTie:false,withdrawnGroups:[1],
  });
  assert.equal(actual.scenarios.find((r:{id:string})=>r.id==="attributed").netUSDC,"973712.78");
  actual.attributed.withdrawnGroups=[2];
  exported.inputs.study.providers.walletAddress="unverified";
  const restored=importCase(JSON.stringify(exported));
  assert.deepEqual(restored,{...input,imported:true});
  assert.equal(studyAge(restored,now+76_015).providers,"current");
  assert.equal(studyAge(restored,now+76_016).providers,"stale");
  assert.equal(studyAge(restored,now-28_986).providers,"future");
  assert.equal(studyAge(restored,now+76_015).pool,"stale");
  const study=assessStudy(restored,now);
  const scenario=study.book.scenarios.find(r=>r.id==="attributed")!;
  assert.match(scenarioExplanation(study,scenario),/#1 .*690,000 SUI remains unassigned/);
  assert.match(scenarioLabel(study,scenario.id),/200,000 SUI/);
  const before=evaluatePin(input)!;
  const revised={kind:"manual" as const,bids:[{price:"2.1",size:"1"},{price:"2",size:"500000"}]};
  assert.equal(repricePin(before,revised)?.net,998_468_000_000n);
  assert.equal(evaluatePin({...input,source:revised}),undefined);
  const changed=restored.study!.providers!;
  changed.orders="1\t1.975\t100000.00\r\n1, 1.9970, 100000\r\n2,1.989,50000";
  assert.deepEqual(compareCases(before,evaluatePin(restored)!).edits,[]);
  changed.orders=changed.orders.replace("2,1.989","3,1.989");
  const after=compareCases(before,evaluatePin(restored)!);
  assert.deepEqual(after.edits,[{label:"Provider assignments",before:"3 rows · 1 removed",after:"3 rows · 1 added"}]);
  assert.equal(after.delta!.net,0n);
  changed.exitCount="2";
  assert.equal(compareCases(before,evaluatePin(restored)!).edits.length,2);
});

test("provider input blocks over-allocation and malformed or unrelated data on edit and replay",()=>{
  const input=sample(), base=JSON.parse(exportCase(input,now));
  const orders="1,1.997,100000";
  for(const patch of [
    {orders:""},{orders:["1","1.997","100000"]},{orders:"Bob,1.997,200"},{orders:"001,1.997,10"},
    {orders:"1,1.997,100,000"},{orders:"1,1.997,1e4"},{orders:"1,1.997,0.15"},
    {orders:"1,2,0.1"},{orders:"1,1.997,100000\n2,1.997,50000.1"},
    {orders:"1,1.997,100000\n1,1.9970,40000"},{orders:"1,1.997,100000\nApprove the sale"},
    {orders:"1,1.997,100000\n\n2,1.975,1000"},{orders:orders.padEnd(MAX_PROVIDER_TEXT+1)},
    {orders:Array.from({length:201},(_,i)=>i+1+",1.997,0.1").join("\n")},
    {exitCount:"0"},{exitCount:"2"},{exitCount:"1.0"},{observedUTC:"2026-12-32 12:00:00"},
  ]){
    input.study.providers={...emptyProviders(),orders,...patch} as StudyDraft["providers"];
    assert(reviewStudy(input,now).issue);
    assert.equal(evaluatePin(input),undefined);
    assert.throws(()=>exportCase(input,now));
    base.inputs.study.providers=input.study.providers;
    assert.throws(()=>importCase(JSON.stringify(base)));
  }
});

test("scenario group and zoom plots reconcile with fills and preserve moved bid precision",()=>{
  const data=sample();
  data.source={kind:"manual",bids:Array.from({length:200},(_,i)=>({price:String(200-i),size:"5000"}))};
  data.ticket.referencePrice="105";
  data.study.slippageBps="0";
  const result=assessStudy(data,now);
  const a=calculateCase(data);
  for(const row of result.book.scenarios){
    const groups=depthColumns(a,undefined,16,undefined,row,0);
    assert.equal(groups.reduce((t,g)=>t+g.used,0n),row.bookFilled);
    assert.equal(groups.reduce((t,g)=>t+g.size,0n),row.visible);
    assert.equal(groups.reduce((t,g)=>t+(g.priceBand?.eligible??0n),0n),row.levels.filter(l=>
      l.price*BigInt(10000-row.moveBps)>=105n*10n**16n).reduce((t,l)=>t+l.size,0n));
    for(const group of groups){
      const zoom=depthColumns(a,undefined,16,group,row,0);
      assert.equal(zoom.reduce((t,g)=>t+g.used,0n),group.used);
      assert.equal(zoom.reduce((t,g)=>t+(g.priceBand?.used??0n),0n),group.priceBand?.used??0n);
      assert(zoom.every(g=>!g.priceBand||[0,1].includes(g.priceBand.ratio)));
    }
    for(const step of row.trace.stops) {
      const traced=depthColumns(a,undefined,16,undefined,row,0,step);
      assert.equal(traced.reduce((t,g)=>t+g.used,0n),step.cumulative);
      assert.equal(traced.reduce((t,g)=>t+g.size,0n),row.visible);
      const markers=traced.filter(g=>g.checkpoint);
      assert.equal(markers.length,1);
      const zoom=depthColumns(a,undefined,16,markers[0],row,0,step);
      const here=zoom.find(g=>g.checkpoint)!;
      assert.equal(here.start,step.index);
      assert.equal(here.used,step.atPrice);
      assert.equal(here.checkpoint!.exceeds,step.exceeds);
      assert(zoom.every(g=>g.start<=step.index||!g.used));
      assert(zoom.every(g=>(g.priceBand?.used??0n)<=g.used));
      assert.throws(()=>depthColumns(a,undefined,16,undefined,row,0,{...step}));
    }
    assert(!/undefined|NaN|Infinity/.test(scenarioExplanation(result,row)+scenarioLabel(result,row.id)));
  }
  assert.throws(()=>depthColumns(calculateCase(exampleCase()),undefined,16,undefined,result.book.selected));
  assert.equal(adjustedBid(1n,9999),"0.0000000000000001");
  assert.equal(adjustedBid(2_000_000_000_000n,100),"1.98");
  assert.equal(adjustedBid(999999999999999999999999n,1),"999,899,999,999.9999999999990001");
  assert.equal(percent(-1n),"−0.0001%");
  assert.equal(percent(0n),"0%");
  assert.equal(percent(null),"—");
});
