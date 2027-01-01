import test from "node:test";
import assert from "node:assert/strict";
import { exampleCase } from "./deskFixture.ts";
import {
  analyzeCase, asText, calculateCase, cash, cutLabel, editCut, exportCase, importCase,
  marketCase, MAX_CASE, noShock, parseBids, POOL_ID, quoteRequirement, readSnapshot, recent, TRADE_SOURCE,
  type DeskCase, type Snapshot,
} from "../src/risk/case.ts";
import { curve, keyboardAllocation, pointerAllocation } from "../src/risk/curve.ts";
import { depthColumns } from "../src/risk/depth.ts";

const T = Date.UTC(2026,11,26);
const SUI = 1_000_000_000n;
test("percent edits preserve invalid text and suppress calculations, print inputs and export until fixed", () => {
  const data = exampleCase();
  for (const invalid of ["", "100.001", "20.009", "1e1", "-1", "100.01", "00.200", "10%"]) {
    data.shock = editCut(data.shock,invalid);
    assert.equal(data.shock.invalidCut,invalid);
    assert.equal(analyzeCase(data).result,undefined);
    assert.throws(()=>exportCase(data,T), /cut from 0/);
  }
  for (const [text,bps] of [[".01",1],["10.",1000],["99.99",9999],["100.00",10000],["0",0]] as const) {
    data.shock = editCut(data.shock,text);
    assert.equal(data.shock.invalidCut,undefined);
    assert.equal(data.shock.depthHaircutBps,bps);
    assert(analyzeCase(data).result);
    assert.equal(importCase(exportCase(data,T)).shock.depthHaircutBps,bps);
  }
});

test("a decimal or bid list beyond its text limit cannot produce a partial case", () => {
  const data = exampleCase();
  data.ticket.quantity = "500000".padStart(40,"0");
  assert(analyzeCase(data).result);
  data.ticket.quantity += "0";
  assert.equal(analyzeCase(data).result,undefined);
  assert.throws(() => exportCase(data,T));
  assert.throws(() => parseBids("2, 1".padEnd(32_000," ")+"5"), /32,000/);
});
const book = (time = T): Snapshot => ({
  schema:"citadel.market.v1", poolId:POOL_ID, observedAt:time-1000, fetchedAt:time,
  bestAsk:"1.02001", referencePrice:"1.010005",
  bids:[{price:"1",size:"13000.2"},{price:"0.99",size:"70000.4"}],
  independent:{source:TRADE_SOURCE,price:"1.002",observedAt:time-500},
});
function file(c:DeskCase = exampleCase()) {
  return JSON.parse(exportCase(c,T));
}

test("case export reconciles the first passing size in exact units", () => {
  const d = exampleCase();
  d.allocation = "32000";
  const f = file(d);
  assert.equal(f.calculations.minimumProceedsUSDC,"990000");
  assert.equal(f.calculations.selected.netUSDC,"990016.46");
  assert.equal(f.calculations.selected.marginUSDC,"16.46");
  assert.equal(f.calculations.referenceBook.netUSDC,"996882.1");
  assert.equal(f.calculations.stressedBook.netUSDC,"988290.7");
  assert.equal(f.calculations.capacitySUI,"467000");
  assert.equal(f.calculations.highestPassingCutBps.combined,1517);
  assert.deepEqual(f.calculations.admissibleOutsideSUI,[["32000","100000"]]);
  assert.deepEqual(f.calculations.leastOutside,f.calculations.selected);
  assert.deepEqual(importCase(JSON.stringify(f)),{...d,imported:true});
});

test("exported data is replayed as inputs only, with no authority or source credentials", () => {
  const snap = marketCase(book());
  snap.ticket.quantity = "50000";
  for(const d of [exampleCase(),snap,{...exampleCase(),source:{kind:"manual" as const,bids:parseBids("2,30\n1.1,400")}}]){
    const f = file(d);
    f.inputs.ticket.approved = true;
    f.inputs.source.url = "https://example.invalid/";
    f.importedFile = false;
    f.calculations.selected = {result:"passes",netUSDC:"9999999999999"};
    f.calculations.admissibleOutsideSUI = [];
    const replay = importCase(JSON.stringify(f));
    assert.deepEqual(replay,{...d,imported:true});
    assert.deepEqual(file(replay).calculations,file(d).calculations);
  }
});

test("replay rejects malformed mandates, forged worked examples and invalid allocations", () => {
  const f = file();
  const reject = (inputs:unknown) => assert.throws(()=>importCase(JSON.stringify({...f,inputs})));
  const {ticket,shock,source}=f.inputs;
  for(const raw of ["null","{}","{","[]"," ".repeat(MAX_CASE+1)]) assert.throws(()=>importCase(raw));
  for(const allocation of ["100001","999.9","-1000",1,true,[],null])reject({...f.inputs,allocation});
  for(const quantity of ["0","1e4",{},false,"-1","50000,000","1".repeat(41)]) reject({...f.inputs,ticket:{...ticket,quantity}});
  for(const exchangeFeeBps of ["10000","2.1",0,false,"-1",null]) reject({...f.inputs,ticket:{...ticket,exchangeFeeBps}});
  for(const depthHaircutBps of ["1",null,true,-1,1.1,10001])reject({...f.inputs,shock:{...shock,depthHaircutBps}});
  reject({...f.inputs,source:{...source,bids:source.bids.slice(1)}});
  reject({...f.inputs,source:{kind:"manual",bids:[]}});
  reject({...f.inputs,source:{kind:"mainnet",bids:source.bids}});
});

test("snapshot clock tolerance includes the exact boundaries, replay checks original timing only",()=>{
  assert(recent(T-90_000,T)); assert(!recent(T-90_001,T));
  assert(recent(T+15_000,T)); assert(!recent(T+15_001,T));
  assert.deepEqual(readSnapshot(book(),T),book());
  assert.throws(()=>readSnapshot(book(),T+91_000));
  assert.throws(()=>readSnapshot(book(),T-15_001));
  assert.deepEqual(readSnapshot(book(),null),book());
  assert.throws(()=>readSnapshot({...book(),observedAt:T-90_001},null));
  assert.throws(()=>readSnapshot({...book(),fetchedAt:1.1},null));
});

test("snapshot enforces the market, uncrossed midpoint, exact price order, precision and quote lineage",()=>{
  const good=book();
  const reject=(changes:Record<string,unknown>)=>assert.throws(()=>readSnapshot({...good,...changes},T));
  reject({schema:"v2"});reject({poolId:"other"});reject({referencePrice:"1.010005000001"});
  reject({bestAsk:"1",referencePrice:"1"});
  reject({bids:[]});reject({bids:good.bids.slice().reverse()});
  reject({bids:[...good.bids,good.bids.at(-1)]});
  reject({bids:Array.from({length:51},(_,i)=>({price:String((100-i)/100),size:"1"}))});
  for(const size of ["0.01","1.01","0","1e4",2,null]) reject({bids:[{price:"1",size}]});
  for(const price of ["1.0000000000001",0,"-2","NaN"])reject({independent:{...good.independent,price}});
  reject({independent:{...good.independent,source:"unverified"}});
  reject({independent:{...good.independent,observedAt:T-90_001}});
  const {independent:_,...single}=good;
  assert.deepEqual(readSnapshot(single,T),single);
});

test("changing from example or replay starts a new market case but refresh preserves ticket assumptions",()=>{
  const first=marketCase(book(),exampleCase());
  assert.equal(first.allocation,"0");assert.equal(first.ticket.outsideCapacity,"0");
  assert.equal(first.ticket.outsidePrice,"1.010005"); assert.deepEqual(first.shock,noShock);
  const modified={...first,allocation:"500",ticket:{...first.ticket,quantity:"50000",referencePrice:"1.002",outsideCapacity:"800",outsidePrice:"1.008"},
    shock:{...noShock,depthHaircutBps:123}};
  const next=marketCase(book(T+6000),modified);
  assert.deepEqual(next.ticket,{...modified.ticket,referencePrice:"1.010005"});
  assert.equal(next.allocation,"500");assert.equal(next.shock.depthHaircutBps,123);
  const replay = importCase(exportCase(modified,T));
  assert.deepEqual(marketCase(book(),replay),first);
});

test("manual rows accept ordinary delimiters, combine equal prices before the cut and reject ambiguity",()=>{
  const bids=parseBids(" 1.25, 0.1\r\n2;10\n1.2500\t0.1\n1.1  2.4 ");
  const a=calculateCase({...exampleCase(),source:{kind:"manual",bids},shock:{...noShock,depthHaircutBps:5000}});
  assert.equal(a.levels.length,3);
  assert.equal(a.levels[0]!.price,2_000_000_000_000n);
  assert.equal(a.levels[1]!.size,100_000_000n);
  for (const s of [" ","1","1, 2,000","1, 3.04","-1,20","1,0","1,2\n\n2,3","1,1\n".repeat(201)])
    assert.throws(()=>parseBids(s));
});

test("an invalid allocation leaves valid alternatives visible, an invalid mandate clears them",()=>{
  const d=exampleCase();
  const off=analyzeCase({...d,allocation:"30500"});
  assert(off.result);assert(!off.route);assert.match(off.allocationError!,/off step/);
  const bad=analyzeCase({...d,ticket:{...d.ticket,maximumLossBps:"0.05"}});
  assert(!bad.result);assert.match(bad.error!,/whole number/);
});

test("cash, prices, cuts and signed decimal text preserve all significant places",()=>{
  assert.equal(quoteRequirement(0n),"Any positive quote");
  assert.equal(quoteRequirement(10n**24n),"1,000,000,000,000 USDC/SUI");
  assert.equal(quoteRequirement(10n**24n+1n),"Above the supported price range");
  assert.equal(cash(-1n),"-0.000001");assert.equal(cash(0n),"0.00");
  assert.equal(cash(-1_234_567_890_000n),"-1,234,567.89");
  assert.equal(asText(1_000_000_000_001n,12),"1.000000000001");
  assert.deepEqual([0,1,10,1000,1517,10000].map(cutLabel),["0%","0.01%","0.1%","10%","15.17%","100%"]);
});

test("projection covers the 78–81k non-monotone interval exactly, including its neighbors",()=>{
  const d=exampleCase();d.ticket.outsidePrice="1.95";
  const a=calculateCase(d);const graph=curve(a,a.allocation(80000n*SUI));
  assert.deepEqual(a.bands,[{from:78000n*SUI,to:81000n*SUI}]);
  assert.equal(graph.paths.length,1);
  for (const n of [0,1,77,78,79,80,81,82,100]) {
    const outside=BigInt(n*1000)*SUI;
    assert.equal(pointerAllocation(a,n/100),outside);
    if(n!==1&&n!==79)assert(graph.paths[0]!.some(p=>p.x===graph.x(outside)&&p.y===graph.y(a.allocation(outside).margin!)));
  }
  assert.equal(pointerAllocation(a,-1),0n);assert.equal(pointerAllocation(a,4),a.maxOutside);
  assert.equal(pointerAllocation(a,.315),32000n*SUI);
  assert.equal(keyboardAllocation(a,0n,"End"),a.maxOutside);
  assert.equal(keyboardAllocation(a,a.maxOutside,"ArrowUp"),a.maxOutside);
  assert.equal(keyboardAllocation(a,0n,"ArrowDown"),0n);
  assert.equal(keyboardAllocation(a,5000n*SUI,"PageDown"),0n);
  assert.equal(keyboardAllocation(a,78000n*SUI,"PageUp"),88000n*SUI);
  assert.equal(keyboardAllocation(a,78000n*SUI,"Tab"),null);
});

test("projection keeps an isolated negotiated fill separate from forbidden sub-minimum orders",()=>{
  const d=exampleCase();
  d.shock={...noShock};
  Object.assign(d.ticket,{quantity:"3",lotSize:"0.1",fixedCostUSDC:"0",exchangeFeeBps:"0",outsideCapacity:"3",outsidePrice:"2"});
  const a=calculateCase(d);
  assert.deepEqual(a.bands,[{from:0n,to:2n*SUI},{from:3n*SUI,to:3n*SUI}]);
  const g=curve(a,undefined);
  assert.equal(g.paths.length,2);assert.equal(g.paths.at(-1)!.length,1);
  assert.equal(g.right,2n*SUI);assert.equal(g.left,0n);
  d.shock.depthHaircutBps=10000;
  const full=curve(calculateCase(d),undefined);
  assert.equal(full.left,3n*SUI);assert.equal(full.right,undefined);
  d.ticket.outsideCapacity="0";
  const empty=curve(calculateCase(d),undefined);
  assert.deepEqual(empty.paths,[]);assert.equal(empty.x(0n),0);
});

test("16 adjacent depth groups retain every fill, removal, price and original quantity across 200 rows",()=>{
  const d=exampleCase();
  d.source={kind:"manual",bids:Array.from({length:200},(_,i)=>({price:String(200-i),size:String(5000+i)+".3"}))};
  d.shock={removeBestLevel:true,withdrawnSUI:"12500.1",depthHaircutBps:2481};
  const a=calculateCase(d),r=a.allocation(10000n*SUI),cols=depthColumns(a,r);
  assert.equal(cols.length,16);assert.equal(cols[0]!.start,0);assert.equal(cols.at(-1)!.end,199);
  for(const [i,c] of cols.entries()) {
    assert.equal(c.index,i);if(i)assert.equal(c.start,cols[i-1]!.end+1);
    assert.equal(c.first,a.levels[c.start]!.price);assert.equal(c.last,a.levels[c.end]!.price);
    assert(c.used<=c.size&&c.size<=c.original);
    assert(c.usedHeight+c.remainingHeight<=c.totalHeight+1e-15&&c.totalHeight<=1);
  }
  assert.equal(cols.reduce((sum,c)=>sum+c.size,0n),a.visible);
  assert.equal(cols.reduce((sum,c)=>sum+c.used,0n),r.exchange);
  assert.equal(cols.reduce((sum,c)=>sum+c.original,0n),a.levels.reduce((sum,l)=>sum+l.original,0n));
  assert(depthColumns(a).every(c=>c.used===0n));
});
