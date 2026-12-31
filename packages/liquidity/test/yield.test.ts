import test from "node:test";
import assert from "node:assert/strict";
import { D, DAY, Q64, SUI, USDC } from "../src/money.ts";
import { source, type Pool, type Position, type Reward } from "../src/model.ts";
import { annualPct, apy, breakdown, feeWindow, grossFees, lpFees, netProjection, positionRates,
  snapshotRates, sustainability, timeWeightedAverage, type PublicSample } from "../src/yield.ts";

const now=Date.UTC(2026,11,28);
const a={type:USDC,decimals:6,symbol:"USDC",usd:"1"};
const b={type:SUI,decimals:9,symbol:"SUI",usd:"2"};
const origin=source("Chain","chain",now,60_000,now);
const reward:Reward={token:b,unitsPerSecond:"0.001",rawPerSecondX64:String(Q64*1_000_000n)};
const pool:Pool={id:"0x"+"1".repeat(64),network:"mainnet",protocol:"cetus",warnings:[],source:origin,
  a,b,tick:0,spacing:1,sqrtX64:String(Q64),price:"0.001",feePpm:2500,protocolSharePpm:200000,paused:false,
  liquidity:"10000",reserveA:"1000000000000",reserveB:"500000000000000",volume24:"100000",tvl:"1000000",rewards:[reward]};
const position:Position={id:"0x"+"2".repeat(64),owner:"0x"+"3".repeat(64),pool,network:pool.network,protocol:pool.protocol,
  kind:"direct",holdings:[],value:"20000",warnings:[],source:origin,
  range:{active:true,lower:-200,upper:200,min:"0.00098",max:"0.00102",liquidity:"100"}};
const sample=(at:number,tvl:string,other:PublicSample["values"]={}):PublicSample=>({
  key:"mainnet:cetus:"+pool.id,source:source("Chain","chain",at,60_000,at),values:{tvl,feePpm:2500,cutPpm:200000,...other}
});

test("gross fee of $250 gives $200 to LPs, annualizing to 7.3% on $1m",()=>{
  const y=breakdown(pool);
  assert.equal(grossFees(pool.volume24,2500),"250");
  assert.equal(lpFees("250",200000),"200");
  assert.equal(y.feeApr,"7.3");
  assert.equal(y.incentiveApr,"6.3072");
  assert.equal(y.total,"13.6072");
  assert.equal(y.rewardAnnual,"63072");
  assert.equal(y.driver,"Fee-led");
  assert.equal(y.turnover,"10");
  assert.equal(annualPct("700","10000",7),"365");
  assert.equal(breakdown({...pool,protocol:"turbos",protocolSharePpm:300000}).lp24,"175");
});
test("an indexed fee overrides an extrapolation and is never counted twice",()=>{
  assert.equal(breakdown({...pool,grossFees24:"100"}).lp24,"80");
  const missing=breakdown({...pool,volume24:undefined});
  assert.equal(missing.total,undefined);assert.equal(missing.incentiveApr,"6.3072");
  assert.equal(breakdown({...pool,tvl:"0"}).total,undefined);
  assert.equal(breakdown({...pool,protocolSharePpm:undefined}).feeApr,undefined);
  assert.equal(breakdown({...pool,rewards:[]}).incentiveApr,"0");
  assert.equal(breakdown({...pool,paused:true}).total,"0");
  assert.equal(breakdown({...pool,rewards:[{...reward,token:{...b,usd:undefined}}]}).total,undefined);
  assert.equal(breakdown({...pool,rewards:[],warnings:["1 reward tokens could not be verified."]}).incentiveApr,undefined);
  assert.throws(()=>lpFees("1",1_000_001));
});
test("known expiry caps remaining annual subsidy, expired or unstarted slots contribute zero",()=>{
  const cap=breakdown({...pool,rewards:[{...reward,end:now+DAY}]});
  assert.equal(cap.rewardAnnual,"172.8");
  assert.equal(cap.programs[0]?.remainingSeconds,86400);
  assert.equal(breakdown({...pool,rewards:[{...reward,end:now},{...reward,start:now+1}]}).rewardAnnual,"0");
  assert(sustainability(pool,cap,[],now).some(s=>s.id==="expiry-0"));
  const slots=snapshotRates({...pool,rewards:[reward,reward]});
  assert.equal(slots["emission:"+SUI],"0.002");
  assert.equal(slots["slot1:annual"],"63072");
  assert.equal(slots.driver,"Incentive-led");
});
test("1% active liquidity earns a modeled $2 and no new flow outside the band",()=>{
  const yp=positionRates(position);
  assert.deepEqual([yp.sharePct,yp.lp24,yp.feeApr,yp.incentiveAnnual],["1","2","3.65","630.72"]);
  const inactive=positionRates({...position,range:{...position.range,active:false}});
  assert.equal(inactive.total,"0");
  assert.equal(positionRates({...position,range:{...position.range,liquidity:"10001"}}).total,undefined);
  assert.throws(()=>positionRates(position,{...pool,id:position.id}));
});
test("cost completeness, net APR and compounded APY remain distinct",()=>{
  const costs={gas:"5",swaps:"10",compound:"2",rebalance:"3",other:"0"};
  const result=netProjection("1000","10",costs,12);
  assert.equal(result.net,"80");assert.equal(result.netApr,"8");
  assert.equal(new D(result.grossApy!).toFixed(8),"10.47130674");
  assert.equal(apy("10",1),"10");assert.equal(apy("-100",1),undefined);
  assert.equal(netProjection("1000","10",{...costs,gas:""},12).net,undefined);
  assert.equal(netProjection("1000",undefined,costs,12).gross,undefined);
  assert.throws(()=>netProjection("0","10",costs,12));
  assert.throws(()=>netProjection("100","1",{...costs,gas:"-1"},12));
});
test("only complete UTC intervals qualify and time-weighted TVL requires coverage",()=>{
  const h=DAY/24;
  const history=Array.from({length:24},(_,i)=>sample(now-DAY+i*h,i<12?"900000":"1100000"));
  const c=history.map(s=>({at:s.source.fetchedAt,price:"1",volumeUsd:"1000"}));
  assert.equal(timeWeightedAverage(history,now-DAY,now,"tvl"),"1000000");
  assert.equal(timeWeightedAverage(history.slice(1),now-DAY,now,"tvl"),undefined);
  assert.equal(timeWeightedAverage(history.filter((_,i)=>i!==12),now-DAY,now,"tvl"),undefined);
  const y=feeWindow(pool,c,"hour",1,now,history);
  assert.deepEqual([y.volume,y.lp,y.average,y.annualPct],["24000","48","1000000","1.752"]);
  assert.equal(feeWindow(pool,c.slice(1).concat(c[2]!),"hour",1,now).annualPct,undefined);
  assert.equal(feeWindow(pool,c,"hour",7,now).coverage,24);
  assert.equal(feeWindow(pool,c,"hour",1,now,history.concat(sample(now-5,"1",{cutPpm:0}))).annualPct,undefined);
});
test("declining capital, demand, price and stale observations are separate signals",()=>{
  const y=breakdown(pool);
  const s=sustainability(pool,y,[sample(now-DAY,"2000000",{volume:"150000",["rewardPrice:"+SUI]:"3"})],now+61000,"1400000");
  for(const id of ["capital","decline","price-0","week","stale"])assert.ok(s.some(r=>r.id===id),id);
  assert(sustainability(pool,y,[],now).some(r=>r.level==="unknown"));
});
