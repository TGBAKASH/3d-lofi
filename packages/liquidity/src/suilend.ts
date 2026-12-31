import { integer, uint, YEAR_SECONDS } from "./money.ts";
import type { Source, Token } from "./model.ts";

// Reserve amounts marked Wad are raw token units with 18 extra decimal places.
// Preserve Move's u256 checks and floor after every fixed-point operation.
const one=10n**18n;
const u256=(n:unknown)=>BigInt(uint(n,256));
const mul=(a:bigint,b:bigint)=>u256(a*b)/one;
const div=(a:bigint,b:bigint)=>u256(a*one)/b;
const fromBps=(n:string)=>BigInt(uint(n))*(one/10_000n);

export interface ReserveCurve {
  utilizationPct:number[];
  borrowBps:string[];
  spreadBps:string;
}
export interface ReserveState {
  cash:string;
  shares:string;
  debtWad:string;
  feesWad:string;
  cumulativeRate:string;
  updatedSeconds:number;
  curve:ReserveCurve;
}
export interface SuilendReserve extends ReserveState {
  protocol:"suilend";
  network:"mainnet";
  market:string;
  id:string;
  index:number;
  asset:Token;
  clock:number;
  source:Source;
  metrics:ReturnType<typeof reserveMetrics>;
}

export function reserveRates(curve:ReserveCurve,utilization:string) {
  const u=u256(utilization), spread=fromBps(curve.spreadBps);
  const {utilizationPct:x,borrowBps:y}=curve;
  if(u>one || spread>one || !Array.isArray(x) || !Array.isArray(y) ||
     x.length<2 || x.length>101 || x.length!==y.length || x[0]!==0 || x.at(-1)!==100)
    throw Error("Invalid Suilend interest curve");
  let left=0n,apr=fromBps(y[0]!),borrow:bigint|undefined;
  for(let i=1;i<x.length;i++){
    const right=BigInt(integer(x[i],1,100))*(one/100n),next=fromBps(y[i]!);
    if(right<=left || next<apr)throw Error("Non-monotonic Suilend curve");
    if(borrow===undefined && u<=right)borrow=apr+mul(div(u-left,right-left),next-apr);
    left=right;
    apr=next;
  }
  if(borrow===undefined)throw Error("Missing Suilend rate");
  return {borrowApr:String(borrow),supplyApr:String(mul(mul(one-spread,borrow),u))};
}

function compound(rate:bigint,seconds:number) {
  let base=one+rate/BigInt(YEAR_SECONDS), result=one;
  for(let n=seconds;n>0;n=Math.floor(n/2)){
    if(n%2===1)result=mul(result,base);
    base=mul(base,base);
  }
  return result;
}

export function reserveMetrics(r:ReserveState,clock:number) {
  const at=Math.floor(integer(clock,1000,Number.MAX_SAFE_INTEGER)/1000);
  const elapsed=at-integer(r.updatedSeconds,1,at);
  const cash=BigInt(uint(r.cash))*one, shares=BigInt(uint(r.shares));
  const debt=u256(r.debtWad), fees=u256(r.feesWad), index=u256(r.cumulativeRate);
  if(fees>cash || index<one)throw Error("Inconsistent Suilend accounting");
  const supply=u256(cash+debt)-fees;
  if(shares===0n && supply!==0n)throw Error("Missing Suilend shares");
  const utilization=supply===0n?0n:div(debt,supply);
  const rates=reserveRates(r.curve,String(utilization));
  const factor=compound(BigInt(rates.borrowApr),elapsed);
  const interest=mul(debt,factor-one), spread=mul(interest,fromBps(r.curve.spreadBps));
  const accruedDebt=u256(debt+interest), accruedFees=u256(fees+spread);
  const accruedSupply=u256(cash+accruedDebt)-accruedFees;
  return {
    ...rates,utilization:String(utilization),interestWad:String(interest),spreadWad:String(spread),
    accruedDebtWad:String(accruedDebt),accruedFeesWad:String(accruedFees),accruedSupplyWad:String(accruedSupply),
    accruedRate:String(mul(index,factor)),
    shareRatio:String(shares===0n?one:div(accruedSupply,shares*one)),
  };
}
