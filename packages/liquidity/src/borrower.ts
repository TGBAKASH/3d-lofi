import { integer, uint, units } from "./money.ts";
import type { Source, Token } from "./model.ts";

export type Two<T> = [T,T];
export interface MarginAccount {
  id:string;
  pool:string;
  owner:string;
  assets:Two<Token>;
  shares:Two<string>;
  debtSide:0|1|null;
}
export interface BorrowerRead {
  network:"mainnet";
  owner:string;
  accounts:MarginAccount[];
  source:Source;
  warnings:string[];
  health?:BorrowerHealth;
}
export interface PriceReading { raw:string; decimals:number }
export interface BorrowerHealth {
  manager:string;
  source:Source;
  balances:Two<string>;
  debts:Two<string>;
  threshold:string;
  valuation?:{
    prices:Two<PriceReading>;
    ratio:string;
  };
}
const maxRatio=1_000_000_000_000n;
const up=(n:bigint,d:bigint)=>(n+d-1n)/d;
const ten=(n:number)=>10n**BigInt(integer(n,0,38));
const as128=(amount:bigint)=>BigInt(uint(amount,128));
const as64=(amount:bigint)=>BigInt(uint(amount));

// Reproduce both upward roundings in DeepBook's oracle.move. The intervening
// USD amount has nine decimal places. The conversion buffer is 10 digits.
function toUsd(amount:bigint,asset:Token,reading:PriceReading) {
  const price=BigInt(uint(reading.raw));
  if(price===0n)throw Error("Missing oracle price");
  const priced=up(as128(amount*price),ten(reading.decimals));
  return as64(up(as128(priced*ten(10)),ten(10+asset.decimals-9)));
}
function fromUsd(usd:bigint,asset:Token,reading:PriceReading) {
  const n=as128(usd*ten(10+asset.decimals+reading.decimals-9));
  return as64(up(up(n,BigInt(uint(reading.raw))),ten(10)));
}
export function borrowerValue(account:MarginAccount,health:BorrowerHealth,prices:Two<PriceReading>) {
  const i=account.debtSide;
  if(i===null || health.manager!==account.id)throw Error("Debt identity mismatch");
  const j=i===0?1:0;
  const debt=BigInt(uint(health.debts[i])), limit=BigInt(uint(health.threshold));
  if(debt===0n || uint(health.debts[j])!=="0" || limit===0n || limit>maxRatio)throw Error("Invalid debt or threshold");
  const same=BigInt(uint(health.balances[i])), other=BigInt(uint(health.balances[j]));
  const held=toUsd(same,account.assets[i],prices[i]);
  const converted=toUsd(other,account.assets[j],prices[j]);
  const assets=as64(same+fromUsd(converted,account.assets[i],prices[i]));
  const thresholdValue=as64(debt*maxRatio/1_000_000_000n);
  const ratio=assets>=thresholdValue?maxRatio:assets*1_000_000_000n/debt;
  return {ratio:String(ratio),below:ratio<limit,atLimit:ratio===limit,capped:ratio===maxRatio,
    distance:String(ratio-limit),assetsInDebtUnits:String(assets),assetsUsd:units(held+converted,9),
    debtUsd:units(toUsd(debt,account.assets[i],prices[i]),9)};
}

export function borrowerShock(account:MarginAccount,health:BorrowerHealth,percent:number) {
  if(!health.valuation)throw Error("Verified prices required");
  const [base,quote]=health.valuation.prices;
  const change=integer(percent,-90,100);
  const raw=uint(BigInt(uint(base.raw))*BigInt(100+change)/100n);
  return borrowerValue(account,health,[{...base,raw},quote]);
}
