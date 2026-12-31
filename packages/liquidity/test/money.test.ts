import test from "node:test";
import assert from "node:assert/strict";
import { address, coinType, decimal, holding, percent, rawAmount, signedTick, SUI, totalUsd, uint, units } from "../src/money.ts";
import { source, stale, supported } from "../src/model.ts";

test("base unit conversions preserve u64 boundaries and reject sub-unit rounding",()=>{
  const max = (2n**64n-1n).toString();
  assert.equal(units(max,9),"18446744073.709551615");
  assert.equal(rawAmount("18446744073.709551615",9),max);
  assert.equal(rawAmount("0.000001",6),"1");
  for(const v of ["0.0000001","-1","Infinity","-0","1e6","18446744073709551616"]) assert.throws(()=>rawAmount(v,6));
  for(const v of [Number.MAX_SAFE_INTEGER+1,"1.0",1.3,"-1","01"]) assert.throws(()=>uint(v));
  assert.throws(()=>decimal("1e99999"));
  assert.equal(percent("0.0099","0.01"),"99");
  assert.equal(percent(0,0),undefined);
});
test("one missing nonzero mark leaves a total unknown",()=>{
  const token={type:SUI,symbol:"SUI",decimals:9};
  const marked=holding({...token,usd:"1.25"},"1234567890");
  assert.equal(marked.usd,"1.5432098625");
  assert.equal(totalUsd([marked,holding(token,"0")]),marked.usd);
  assert.equal(totalUsd([marked,holding(token,"1")]),undefined);
});
test("canonical IDs, signed ticks and evidence freshness",()=>{
  assert.equal(coinType("2::sui::SUI"),SUI);
  for(const v of ["0x2::fake::SUI<>","x::d::D","2::sui::SU\u200cI"]) assert.throws(()=>coinType(v));
  assert.throws(()=>address("0x2"));
  assert.throws(()=>address("0x"+"0".repeat(64)));
  assert.equal(signedTick(4294523696),-443600);
  assert.throws(()=>signedTick(443637));
  const src=source("chain","chain",10_000,1200,9200);
  assert.equal(stale(src,10399),false);
  assert.equal(stale(src,10400),true);
  assert.equal(supported({protocol:"cetus",networks:["testnet"],reads:[],operations:{testnet:["collect-fees"]}},"mainnet","collect-fees"),false);
});
