import test from "node:test";
import assert from "node:assert/strict";
import { concentration, scanLimit, verifiedConcentration, type SupplierSnapshot } from "../src/concentration.ts";
import { marginPools } from "../src/lendingMarkets.ts";
import { source } from "../src/model.ts";

const now=1_798_510_000_000;
const [id,asset]=marginPools[0];
function snapshot(rows:number[],missing=0,extra=0):SupplierSnapshot {
  const values=rows.filter(n=>n>0).sort((a,b)=>b-a);
  const sum=values.reduce((a,b)=>a+b,0);
  return {network:"mainnet",protocol:"deepbook",pool:id,asset,source:source("DeepBook","chain",now,120000,now,101),
    entries:rows.length+missing,scanned:rows.length,active:values.length,total:String(sum+extra),observed:String(sum),
    largest:values.slice(0,5).map(String)};
}

test("largest and combined shares reconcile with a captured Mainnet USDSUI scan, including empty entries",()=>{
  const s=snapshot([],0);
  Object.assign(s,{entries:46,active:20,scanned:46,total:"154229062",observed:"154229062",
    largest:["47898922","39925492","26426385","18192268","10000000"]});
  const m=concentration(s);
  assert.ok(m.complete&&!m.more);
  assert.equal(m.largest.min,"47898922");
  assert.equal(m.topFive.min,"142443067");
  assert.equal(m.topFive.min,m.topFive.max);
  assert.ok(m.topFive.minPct!.startsWith("92.358"));
  assert.equal(m.coverage,"100");
});

test("partial top-one and top-five bounds match exhaustive distributions of unseen integer shares",()=>{
  function distributions(count:number,total:number):number[][] {
    if(count===1)return [[total]];
    return Array.from({length:total+1},(_,n)=>distributions(count-1,total-n).map(t=>[n,...t])).flat();
  }
  for(const seen of [[0],[8,6,3,1],[10,3,3,0,2,2,2,1]])for(let missing=1;missing<=6;missing++)for(let shares=0;shares<=9;shares++){
    const observed=concentration(snapshot(seen,missing,shares));
    assert.ok(observed.more&&!observed.complete);
    const outcomes=distributions(missing,shares).map(rest=>[...seen,...rest].sort((a,b)=>b-a));
    for(const k of [1,5]){
      const sums=outcomes.map(o=>o.slice(0,k).reduce((a,b)=>a+b,0));
      const b=k===1?observed.largest:observed.topFive;
      assert.equal(b.min,String(Math.min(...sums)));
      assert.equal(b.max,String(Math.max(...sums)));
    }
  }
});

test("zero outstanding supply has no percentage, and reaching the ceiling does not imply full coverage",()=>{
  const empty=verifiedConcentration(snapshot([]),id,now);
  assert.equal(empty.largest.minPct,undefined);
  assert.equal(empty.coverage,undefined);
  const limited=concentration(snapshot(Array(scanLimit).fill(0),20,100));
  assert.ok(!limited.more&&!limited.complete);
  assert.equal(limited.coverage,"0");
  assert.deepEqual([limited.largest.min,limited.largest.max],["5","100"]);
  const max="18446744073709551615";
  const exact=concentration({...snapshot([1]),total:max,observed:max,largest:[max]});
  assert.equal(exact.topFive.maxPct,"100");
});

test("invalid identity, totals, ordering, nonzero counts, expired data and checkpoint switches are rejected",()=>{
  const s=snapshot([10,5,4,3,2,2,0]);
  const check=(v:SupplierSnapshot,previous?:SupplierSnapshot)=>verifiedConcentration(v,id,now,previous);
  for(const mutation of [
    {total:"25"},{total:"27"},{scanned:8},{active:4},{active:7,observed:"25",total:"25"},
    {active:3,largest:["14","12","0"]},{largest:["5","10","4","3","2"]},{largest:["9","5","4","3","2"]},
    {asset:marginPools[1][1]},{pool:marginPools[1][0]},{source:{...s.source,checkpoint:0}},
    {source:{...s.source,expiresAt:now}},{source:{...s.source,expiresAt:now+120001}},
  ])assert.throws(()=>check({...s,...mutation}));
  const prior=snapshot([5,4],5,17);
  assert.ok(check(s,prior).complete);
  assert.throws(()=>check(s,s));
  assert.throws(()=>check(s,{...prior,source:{...prior.source,checkpoint:99}}));
  assert.throws(()=>check(s,snapshot([14,3],5,9)));
  assert.throws(()=>check(s,snapshot([1],3,25)));
});
