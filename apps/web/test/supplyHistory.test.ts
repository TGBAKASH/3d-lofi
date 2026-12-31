import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { marginMetrics, supplierValue, type MarginPortfolio } from "@citadel/liquidity/margin";
import { address, DAY } from "@citadel/liquidity/money";
import { appendSupply, readSupply, supplyKey } from "../src/liquidity/supplyHistory.ts";

const owner=address("0xaa",true), other=address("0xbb",true);
const {input:p}=JSON.parse(readFileSync(new URL("../../api/test/fixtures/deepbook-margin.json",import.meta.url),"utf8"))[1];
const pool={...p,metrics:marginMetrics(p,p.clock)};
const source=pool.source,now=source.observedAt;
const a=supplierValue(pool,address("0x10",true),"5200"), b=supplierValue(pool,address("0x20",true),"7200");
const data:MarginPortfolio={network:"mainnet",owner,caps:2,source,items:[a,b],warnings:[]};
test("supplier history combines two capabilities by asset without retaining capability IDs",()=>{
  assert.notEqual(supplyKey(owner),supplyKey(other));
  assert.equal(readSupply(null,now),null);
  const rows=appendSupply([],data,owner,now);
  assert.equal(rows[0]?.balances.length,1);
  assert.equal(rows[0]?.balances[0]?.shares,"12400");
  assert.equal(rows[0]?.balances[0]?.raw,String(BigInt(a.amount)+BigInt(b.amount)));
  const text=JSON.stringify(rows);
  assert.ok(!text.includes(a.cap)&&!text.includes(b.cap));
  assert.deepEqual(readSupply(text,now),rows);
  assert.deepEqual(readSupply(text,now+121*DAY),[]);
});
test("incomplete or stale reads, identity changes and old checkpoints never overwrite the balance",()=>{
  const rows=appendSupply([],data,owner,now);
  assert.equal(appendSupply(rows,data,other,now),rows);
  assert.equal(appendSupply(rows,{...data,partial:true},owner,now),rows);
  assert.equal(appendSupply(rows,data,owner,now+200000),rows);
  assert.equal(appendSupply(rows,data,owner,now),rows);
  const newer={...source,observedAt:now+1,checkpoint:source.checkpoint+1};
  assert.equal(appendSupply(rows,{...data,source:newer},owner,now+1),rows);
  const zero=appendSupply(rows,{...data,source:newer,items:[]},owner,now+1);
  assert.equal(zero.length,1);
  assert.deepEqual(zero[0]?.balances,[]);
});
test("corrupted or future local records cannot represent a saved balance",()=>{
  const row=appendSupply([],data,owner,now)[0]!;
  for(const entries of [[row,row],[{...row,at:now+16000}],[{...row,balances:[...row.balances,...row.balances]}],
    [{...row,balances:[{...row.balances[0],raw:"1e9"}]}],[{...row,balances:[{...row.balances[0],decimals:39}]}]]){
    assert.throws(()=>readSupply(JSON.stringify(entries),now));
  }
});
