import test from "node:test";
import assert from "node:assert/strict";
import { lendingPriceMarkets, lendingPriceStudy, priceSource, utcDay, type FundingPrices } from "../src/lendingPrices.ts";
import { marginPools } from "../src/lendingMarkets.ts";
import { DAY, D } from "../src/money.ts";

const now=Date.UTC(2026,11,29,4),end=utcDay(now);
const pin=lendingPriceMarkets[1]!;
function prices(values=Array<string>(31).fill("1")):FundingPrices {
  const candles=values.map((price,i)=>({at:end-(31-i)*DAY,price,volumeUsd:"1000"}));
  return {network:"mainnet",currency:"usd",interval:"day",market:pin.id,pool:pin.pool,coin:pin.coin,
    counter:pin.counter,side:pin.side,candles,source:priceSource(now,candles)};
}
function study(input:FundingPrices) {
  return lendingPriceStudy(input,pin.pool,now);
}
test("seven exact lending identities include two opposite directions in the same USD market",()=>{
  assert.equal(lendingPriceMarkets.length,marginPools.length);
  for(const [pool,coin] of marginPools){
    const rows=lendingPriceMarkets.filter(m=>m.pool===pool&&m.coin===coin);
    assert.equal(rows.length,1);
    assert.notEqual(rows[0]!.counter,coin);
  }
  assert.equal(lendingPriceMarkets[0]!.id,pin.id);
  assert.notEqual(lendingPriceMarkets[0]!.side,pin.side);
  for(const bad of [{pool:pin.id},{coin:pin.counter},{counter:pin.coin},{market:pin.pool},{side:"quote"},
    {network:"testnet"},{currency:"token"},{interval:"hour"}])
    assert.throws(()=>study({...prices(),...bad} as FundingPrices),/mismatch/);
});
test("daily percentage returns use sample variance and drawdown follows the running high",()=>{
  // 28 zero returns, then +100% and -25%. Arithmetic mean is 2.5%.
  const p=prices([...Array(29).fill("1"),"2","1.5"]);
  const data=study(p);
  assert.equal(data.count,30);
  assert.equal(data.drawdown,"-25");assert.equal(data.change,"50");
  assert.equal(data.daily,new D(28*2.5**2+97.5**2+27.5**2).div(29).sqrt().toFixed());
  assert.equal(data.robustDaily,data.daily);
  assert.equal(data.source.expiresAt,end+DAY);
  assert.equal(study(prices()).daily,"0");
});
test("gaps, stale last close, missing endpoints and thin days do not imply stability",()=>{
  const p=prices();p.candles.splice(9,1);p.candles[9]!.price="2";
  const gap=study(p);
  assert.equal(gap.values[9],undefined);assert.equal(gap.count,28);assert.equal(gap.drawdown,undefined);
  assert.equal(gap.change,"0");assert.ok(new D(gap.daily!).minus(new D(2500).div(28).sqrt()).abs().lt("1e-80"));
  p.candles.splice(0,7);
  assert.equal(study(p).count,21);assert.equal(study(p).change,undefined);
  assert.ok(study(p).daily);
  p.candles.shift();assert.equal(study(p).daily,undefined);
  const old=prices();old.candles.pop();old.source=priceSource(now,old.candles);
  assert.equal(study(old).daily,undefined);assert.equal(study(old).source.expiresAt,end);
  const thin=prices();thin.candles[15]!.volumeUsd="999.999";thin.candles[15]!.price="0.5";
  const r=study(thin);assert.equal(r.thinDays,1);assert.equal(r.liquidCount,28);
  assert.equal(r.robustDaily,"0");assert.ok(new D(r.daily!).gt(5));
  thin.candles.at(-1)!.volumeUsd="0.1";assert.equal(study(thin).robustDaily,undefined);
  const empty=study(prices([]));
  assert.equal(empty.count,0);assert.equal(empty.daily,undefined);assert.equal(empty.drawdown,undefined);
});
test("the browser recomputes all metrics from ordered positive observations and checks source timing",()=>{
  for(const invalid of [{at:end},{at:end-31*DAY+1},{at:end-32*DAY},{at:end-DAY},{price:"0"},
    {price:"1e999"},{price:12},{volumeUsd:"-1"},{volumeUsd:"0"}]){
    const p=prices();Object.assign(p.candles[0]!,invalid);
    assert.throws(()=>study(p));
  }
  for(const timing of [{observedAt:end-DAY},{expiresAt:now+DAY},{quality:"chain"},{fetchedAt:now+16000},{checkpoint:3}]){
    const p=prices();Object.assign(p.source,timing);assert.throws(()=>study(p));
  }
});
