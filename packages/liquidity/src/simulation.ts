import type { Pool, Position } from "./model.ts";
import { D, Q64, decimal, integer, percent, positive, scale, totalUsd, uint, units, type Dec, type Numeric } from "./money.ts";
import { MIN_TICK, MAX_TICK, spot, underlying } from "./range.ts";
import { alignRange, sqrtAtPrice, sqrtAtTick } from "./ticks.ts";
import { breakdown } from "./yield.ts";

export const simulationVersion="glacier.simulation.1";
export type Strategy="standard"|"narrow"|"medium"|"wide"|"current"|"custom";
export interface Market {
  a:string;b:string;decimalsA:number;decimalsB:number;spacing:number;
  price:string;usdB:string;sqrtX64?:string;tick?:number;poolId?:string;protocol?:string;
  observedAt?:number;checkpoint?:number;feePpm?:number;paused?:boolean;
  activeLiquidity?:string;tvl?:string;
  current?:{lower:number;upper:number;liquidity:string;active:boolean;managed:boolean};
}
export interface Assumptions {
  capital:string;min:string;max:string;days:string;moveA:string;moveB:string;excursion:string;
  feeApr:string;incentiveApr:string;volumeChange:string;feeChange:string;rewardChange:string;
  removed:string;gas:string;exitFeeBps:string;slippageBps:string;rebalanceCost:string;rebalanceCount:string;
  collected:string;unpaid:string;priorRewards:string;
}
export interface Scenario {market:Market;inputs:Assumptions;strategy:Strategy;}
export const strategies:Record<Strategy,string>={
  standard:"Standard 50/50",narrow:"Narrow ±5%",medium:"Medium ±20%",wide:"Wide ±50%",current:"Current position",custom:"Custom range"
};
export const hypothetical:Market={a:"Token A",b:"Token B",decimalsA:9,decimalsB:6,spacing:10,price:"2",usdB:"1"};
export function marketFor(p:Pool,position?:Position):Market {
  if(position&&(position.pool.id!==p.id||position.network!==p.network||position.protocol!==p.protocol))throw Error("Position and pool differ.");
  const rate=p.b.usd??(p.a.usd?new D(p.a.usd).div(p.price).toSignificantDigits(24).toFixed():"");
  return {a:p.a.symbol,b:p.b.symbol,decimalsA:p.a.decimals,decimalsB:p.b.decimals,spacing:p.spacing,price:p.price,
    usdB:rate,sqrtX64:p.sqrtX64,tick:p.tick,observedAt:p.source.observedAt??p.source.fetchedAt,checkpoint:p.source.checkpoint,
    protocol:p.protocol,poolId:p.id,activeLiquidity:p.liquidity,tvl:p.tvl,paused:p.paused,feePpm:p.feePpm,
    current:position?{lower:position.range.lower,upper:position.range.upper,liquidity:position.range.liquidity,
      active:position.range.active,managed:position.kind==="vault"}:undefined};
}
const trim=(x:Numeric)=>new D(x).toSignificantDigits(24).toFixed();
export function assumptions(m:Market,p?:Pool,position?:Position):Assumptions {
  const y=p?breakdown(p):undefined;
  const price=positive(m.price);
  const opening=position&&m.usdB?sumLegs(position.holdings[0]!.units,position.holdings[1]!.units,price,new D(m.usdB)):undefined;
  const fees=position?.fees?totalUsd(position.fees):undefined,incentives=position?.incentives?totalUsd(position.incentives):undefined;
  return {capital:opening?.gt(0)?trim(opening):"1000",min:trim(price.times("0.8")),max:trim(price.times("1.2")),
    days:"30",moveA:"-20",moveB:"0",excursion:"0",feeApr:y?.feeApr?trim(y.feeApr):"0",incentiveApr:y?.incentiveApr?trim(y.incentiveApr):"0",
    volumeChange:"0",feeChange:"0",rewardChange:"0",removed:"0",gas:"0",exitFeeBps:"0",slippageBps:"0",
    rebalanceCost:"0",rebalanceCount:"0",collected:"0",unpaid:fees?trim(fees):"0",priorRewards:incentives?trim(incentives):"0"};
}
function sumLegs(a:Numeric,b:Numeric,price:Dec,usdB:Dec){return price.mul(a).plus(b).mul(usdB);}
const one=new D(1);
function bounded(v:string,name:string,min:Numeric,max:Numeric) {
  let n:Dec;
  try{n=decimal(v,true);}catch{throw Error("Enter a decimal for "+name+".");}
  if(n.lt(min)||n.gt(max))throw Error(name+" must be between "+min+" and "+max+".");
  return n;
}
function factor(v:string,name:string,allowZero=false,upper=10000) {
  return bounded(v,name,allowZero?-100:"-99.999999",upper).div(100).plus(1);
}
function whole(v:string,name:string,min:number,max:number) {
  try{return integer(v,min,max);}catch{throw Error(name+" must be a whole number from "+min+" to "+max+".");}
}
function selectedRange(m:Market,inputs:Assumptions,strategy:Strategy,spot:Dec) {
  const {decimalsA:a,decimalsB:b,spacing}=m;
  if(strategy==="current") {
    if(!m.current)throw Error("Select an owned or watched position.");
    const {lower,upper}=m.current;
    if(lower>=upper||lower<MIN_TICK||upper>MAX_TICK||lower%spacing||upper%spacing)throw Error("Invalid current position range.");
    return {lower,upper};
  }
  if(strategy==="custom")return alignRange(positive(inputs.min),positive(inputs.max),a,b,spacing);
  const width=strategy==="narrow"?5:strategy==="wide"?50:20;
  return alignRange(spot.mul(100-width).div(100),spot.mul(100+width).div(100),a,b,spacing);
}
function rawCoins(liquidity:bigint,current:bigint,lower:bigint,upper:bigint,a:number,b:number){
  const [x,y]=underlying(liquidity,current,lower,upper);
  return {a:units(x,a),b:units(y,b),rawA:String(x),rawB:String(y)};
}
export function segmentInRange(start:Dec,end:Dec,lower:Dec,upper:Dec) {
  if(start.eq(end))return new D(start.gte(lower)&&start.lt(upper)?1:0);
  const overlap=D.min(D.max(start,end),upper).minus(D.max(D.min(start,end),lower));
  return D.max(0,overlap).div(end.minus(start).abs());
}
export function rangeTime(start:Dec,mid:Dec,end:Dec,lower:Dec,upper:Dec) {
  const fraction=segmentInRange(start,mid,lower,upper).plus(segmentInRange(mid,end,lower,upper)).div(2);
  const crossings=(a:Dec,b:Dec)=>[lower,upper].filter(x=>a.lt(x)!==b.lt(x)).length;
  return {fraction,crossings:crossings(start,mid)+crossings(mid,end)};
}
interface Amounts {a:string;b:string;rawA?:string;rawB?:string}
export function simulate(scenario:Scenario) {
  const {market:m,inputs:i,strategy}=scenario;
  if(!Object.hasOwn(strategies,strategy))throw Error("Unsupported strategy.");
  const a=integer(m.decimalsA,0,38),b=integer(m.decimalsB,0,38);
  integer(m.spacing,1,MAX_TICK);
  const usd0=positive(m.usdB);
  const days=whole(i.days,"Horizon",1,3650);
  const price0=positive(m.price);
  const standard=strategy==="standard";
  const fa=factor(i.moveA,"Token A move"),fb=factor(i.moveB,"Token B move");
  const ratio=fa.div(fb);
  const usd1=usd0.mul(fb);
  const end=price0.mul(ratio);
  const mid=price0.plus(end).div(2).mul(factor(i.excursion,"Midpoint shock"));
  const volume=factor(i.volumeChange,"Volume change",true);
  const feeFactor=factor(i.feeChange,"Trading fee change",true);
  const rewardFactor=factor(i.rewardChange,"Incentive change",true);
  const remaining=one.minus(bounded(i.removed,"Liquidity removed",0,99).div(100));
  const exitFee=bounded(i.exitFeeBps,"Swap fee",0,10000).div(10000);
  const slippage=bounded(i.slippageBps,"Exit slippage",0,10000).div(10000);
  const costPer=bounded(i.rebalanceCost,"Rebalancing cost",0,"1e24");
  const count=whole(i.rebalanceCount,"Budgeted rebalances",0,10000);
  const gas=bounded(i.gas,"Gas",0,"1e24");
  const feeApr=bounded(i.feeApr,"Trading fee APR",0,"1e12");
  const incentiveApr=bounded(i.incentiveApr,"Incentive APR",0,"1e12");
  const carry=bounded(i.collected,"Collected fees",0,"1e24").plus(bounded(i.unpaid,"Unpaid fees",0,"1e24")).plus(bounded(i.priorRewards,"Accrued rewards",0,"1e24"));
  let capital=strategy==="current"?new D(0):positive(i.capital);
  let opening:Amounts,closing:Amounts,range:{lower:number;upper:number;min:string;max:string;liquidity:string}|undefined;
  let idle=new D(0),fraction=new D(1),efficiency=one,crossings=0;
  let state:"below"|"above"|"in"|"unbounded"="unbounded";
  let weight=one,allocation:"capital"|"share"="capital",activeShare:Dec|undefined;
  if(standard) {
    const amount=capital.div(usd0).div(2),movement=ratio.sqrt();
    opening={a:amount.div(price0).toFixed(),b:amount.toFixed()};
    closing={a:amount.div(price0).div(movement).toFixed(),b:amount.mul(movement).toFixed()};
  } else {
    const current=m.sqrtX64?BigInt(uint(m.sqrtX64,128)):sqrtAtPrice(price0,a,b);
    if(m.sqrtX64&&spot(current,a,b).minus(price0).abs().div(price0).gt("1e-60"))throw Error("The starting tick price changed.");
    const {lower,upper}=selectedRange(m,i,strategy,price0);
    const low=sqrtAtTick(lower),high=sqrtAtTick(upper);
    const x=current<low?low:current>high?high:current;
    const perA=new D(String((high-x)*Q64)).div(String(high*x)).div(scale(a));
    const perB=new D(String(x-low)).div(String(Q64)).div(scale(b));
    const perUnit=sumLegs(perA,perB,price0,usd0);
    const liquidity=strategy==="current"?BigInt(uint(m.current!.liquidity,128)):BigInt(capital.div(perUnit).floor().toFixed());
    if(liquidity<=0n||liquidity>=1n<<128n)throw Error("Capital cannot form a positive u128 liquidity position.");
    opening=rawCoins(liquidity,current,low,high,a,b);
    const openingValue=sumLegs(opening.a,opening.b,price0,usd0);
    if(openingValue.lte(0))throw Error("Both principal amounts round down to zero.");
    if(strategy==="current")capital=openingValue;
    else idle=D.max(0,capital.minus(openingValue));
    const min=spot(low,a,b),max=spot(high,a,b);
    range={lower,upper,min:min.toFixed(),max:max.toFixed(),liquidity:String(liquidity)};
    const target=end.lte(min)?low:end.gte(max)?high:ratio.eq(1)?current:sqrtAtPrice(end,a,b);
    closing=rawCoins(liquidity,target,low,high,a,b);
    const travel=rangeTime(price0,mid,end,min,max);
    fraction=travel.fraction;crossings=travel.crossings;
    state=end.lt(min)?"below":end.gte(max)?"above":"in";
    if(strategy==="current"&&price0.eq(end)&&price0.eq(mid)) {
      fraction=new D(m.current!.active?1:0);
      if(m.tick!==undefined)state=m.tick<lower?"below":m.tick>=upper?"above":"in";
    }
    efficiency=new D(String(liquidity*current*2n)).div(String(Q64)).div(scale(b)).mul(usd0).div(capital);
    if(m.activeLiquidity&&m.tvl&&new D(m.tvl).gt(0)&&BigInt(m.activeLiquidity)>0n) {
      const removedOwner=m.current?.active?BigInt(m.current.liquidity):0n;
      const others=BigInt(uint(m.activeLiquidity,128))-removedOwner;
      if(others<0n)throw Error("The position exceeds the active pool. Refresh the observation.");
      activeShare=new D(String(liquidity)).div(new D(String(others)).mul(remaining).plus(String(liquidity)));
      weight=activeShare.mul(m.tvl).div(capital);
      allocation="share";
    }
  }
  if(m.paused)fraction=new D(0);
  const hold=sumLegs(opening.a,opening.b,end,usd1).plus(idle);
  const lp=sumLegs(closing.a,closing.b,end,usd1).plus(idle);
  const annual=capital.mul(weight).mul(fraction).mul(days).div(36500);
  const fees=annual.mul(feeApr).mul(volume).mul(feeFactor);
  const rewards=annual.mul(incentiveApr).mul(rewardFactor);
  const rebalance=costPer.mul(count);
  const swapBase=new D(closing.a).mul(end).mul(usd1);
  const swap=swapBase.mul(exitFee),impact=swapBase.minus(swap).mul(D.min(1,slippage.div(remaining)));
  const costs=rebalance.plus(gas).plus(swap).plus(impact);
  const withFees=lp.plus(fees),withRewards=withFees.plus(rewards);
  const net=withRewards.minus(costs);
  const difference=net.minus(hold);
  const il=lp.minus(hold);
  return {
    strategy,opening,closing,range,state,crossings,allocation,days,
    price:price0.toFixed(),mid:mid.toFixed(),end:end.toFixed(),usdB:usd1.toFixed(),usdA:end.mul(usd1).toFixed(),
    activePct:fraction.mul(100).toFixed(),activeSharePct:activeShare?.mul(100).toFixed(),efficiency:efficiency.toFixed(),
    capital:capital.toFixed(),idle:idle.toFixed(),hold:hold.toFixed(),lp:lp.toFixed(),il:il.toFixed(),ilPct:percent(il,hold)!,
    fees:fees.toFixed(),rewards:rewards.toFixed(),withFees:withFees.toFixed(),withRewards:withRewards.toFixed(),
    swap:swap.toFixed(),impact:impact.toFixed(),gas:gas.toFixed(),rebalance:rebalance.toFixed(),costs:costs.toFixed(),
    net:net.toFixed(),difference:difference.toFixed(),returnPct:percent(net.minus(capital),capital)!,
    carry:carry.toFixed(),totalCash:net.plus(carry).toFixed()
  };
}
export type Outcome=ReturnType<typeof simulate>;
export function simulateSafely(scenario:Scenario) {
  try{return {result:simulate(scenario)};}catch(e){return {error:e instanceof Error?e.message:"Check your assumptions."};}
}
export function strategiesFor(s:Scenario) {
  const list:Strategy[]=["standard","narrow","medium","wide","custom"];
  if(s.market.current)list.push("current");
  const base=s.strategy==="current"?simulateSafely(s).result?.capital:undefined;
  return list.map(strategy=>({strategy,...simulateSafely({...s,inputs:{...s.inputs,capital:base??s.inputs.capital},strategy})}));
}
