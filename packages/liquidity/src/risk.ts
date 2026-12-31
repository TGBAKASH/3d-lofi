import { stale, type Details, type Pool, type Position, type Source } from "./model.ts";
import { D, DAY, Q64, USDC, coinType, integer, pairName, percent, sum, units, type Dec, type Numeric } from "./money.ts";
import { MAX_TICK, MIN_TICK } from "./range.ts";
import { sqrtAtTick } from "./ticks.ts";
import { returnStats } from "./returns.ts";
import { breakdown, deltaPct, field, observed, type PublicSample } from "./yield.ts";

export const riskVersion="glacier.guardian.1";
export const weights={depth:25,activity:15,yield:15,contract:15,market:20,operations:10} as const;
export type Dimension=keyof typeof weights;
export const dimensions:Record<Dimension,string>={depth:"Liquidity",activity:"Trading activity",yield:"Yield stability",contract:"Contract identity",market:"Market",operations:"Data and operations"};
export type Severity="critical"|"warning"|"notice";
export const levels:Record<Severity,number>={notice:1,warning:2,critical:3};
export type Outcome="triggered"|"clear"|"unknown";
export interface Check {
  id:string;title:string;state:Outcome;severity:Severity;detail:string;basis:"observation"|"heuristic";
  dimension?:Dimension;points?:number;source?:Source;
}
export const defaults={
  boundary:5,concentration:50,liquidityDrop:20,volumeDrop:40,volumeSurge:150,subsidy:60,expiryDays:7,
  depegBps:100,volatility:5,utilization:90,liquidationBuffer:15
};
export type Rules=typeof defaults;
export const limits:Record<keyof Rules,[string,number,number]>={
  boundary:["Range edge · %",1,40],concentration:["Position share · %",5,100],liquidityDrop:["Liquidity drop · %",1,100],
  volumeDrop:["Volume decline · %",1,100],volumeSurge:["Volume increase · %",10,1000],subsidy:["Incentive share · %",1,100],
  expiryDays:["Expiry · days",1,90],depegBps:["Peg deviation · bp",5,3000],volatility:["Daily volatility · %",1,100],
  utilization:["Lending use · %",5,100],liquidationBuffer:["Liquidation buffer · %",1,100]
};
export function readRules(rules:unknown) {
  const out={...defaults};
  if(!rules||typeof rules!=="object")return out;
  for(const k of Object.keys(limits) as (keyof Rules)[]){
    const [,min,max]=limits[k];
    try{out[k]=integer((rules as Rules)[k],min,max);}catch{ /* per-field default */ }
  }
  return out;
}
export function check(id:string,title:string,condition:boolean|undefined,severity:Severity,detail:string,
    source?:Source,basis:Check["basis"]="heuristic"):Check {
  return {id,title,state:condition===undefined?"unknown":condition?"triggered":"clear",severity,detail,source,basis};
}
const pegTypes=new Set([USDC,coinType("0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI"),
  coinType("0x375f70cf2ae4c00bf37117d0c85a2c71545e6ee05c4a5c7d282cd66a4504b068::usdt::USDT")]);
const plain=(v:Numeric)=>new D(v).toSignificantDigits(6).toFixed();
const percentLabel=(v:Numeric)=>new D(v).toDecimalPlaces(3).toFixed()+"%";
const usable=(s:Source|undefined,now:number)=>!!s&&!stale(s,now);
export const keyOf=(p:Pool)=>[p.network,p.protocol,p.id].join(":");
function ceilDiv(n:bigint,d:bigint){return (n+d-1n)/d;}

// Walk only the exact interval window present in the response. This is
// marginal input depth. Do not equate active L with an executable quantity.
export function depthMetrics({depth,pool:p}:Pick<Details,"depth"|"pool">) {
  if(depth.length<3||depth.length>64)return;
  const k=depth.findIndex(d=>d.tick<=p.tick&&p.tick<d.tick+p.spacing);
  if(k<0||depth[k]!.liquidity!==p.liquidity||depth.some((b,i)=>i>0&&b.tick-depth[i-1]!.tick!==p.spacing))return;
  const total=sum(depth.map(d=>d.liquidity));
  const central=percent(p.liquidity,total);
  const mid=BigInt(p.sqrtX64);
  function walk(dir:1|-1) {
    let x=mid,input=0n,output=0n,count=0;
    for(let j=k;j>=0&&j<depth.length;j+=dir) {
      const row=depth[j]!,l=BigInt(row.liquidity);
      if(!l)break;
      const tick=row.tick+(dir===1?p.spacing:0);
      if(tick<MIN_TICK||tick>MAX_TICK)break;
      const next=sqrtAtTick(tick);
      if(dir===-1) {
        if(next>x)throw Error("Invalid lower depth boundary");
        input+=ceilDiv(l*Q64*(x-next),x*next);
        output+=l*(x-next)/Q64;
      } else {
        if(next<x)throw Error("Invalid upper depth boundary");
        input+=ceilDiv(l*(next-x),Q64);
        output+=l*Q64*(next-x)/(x*next);
      }
      count++;x=next;
    }
    const from=dir===1?p.b:p.a,to=dir===1?p.a:p.b;
    const qty=units(input,from.decimals),result=units(output,to.decimals);
    const expected=dir===1?new D(qty).div(p.price):new D(qty).mul(p.price);
    return {bands:count,token:from.symbol,input:qty,output:result,outputToken:to.symbol,
      usd:from.usd?new D(qty).mul(from.usd).toFixed():undefined,
      slip:percent(expected.minus(result),expected)};
  }
  return {central,down:walk(-1),up:walk(1)};
}
export function volatility(d:Details,asOf=d.pool.source.observedAt??d.pool.source.fetchedAt) {
  const step=d.interval==="hour"?DAY/24:DAY;
  const end=Math.floor(asOf/step)*step;
  const start=end-(d.interval==="hour"?7:30)*DAY;
  const data=d.candles.filter(c=>c.at>=start&&c.at<end);
  const {daily,count}=returnStats(data,step,d.interval==="hour"?24:7);
  if(daily!==undefined)return {daily,count};
}

export function poolRisk(d:Details,history:PublicSample[],now:number,rules:Rules=defaults) {
  const p=d.pool,y=breakdown(p),src=p.source;
  const fresh=usable(p.source,now);
  const rolling=usable(p.market,now)&&fresh;
  const key=keyOf(p);
  const past=history.filter(s=>s.key===key&&observed(s)<=y.at-60_000&&observed(s)>=y.at-2*DAY).sort((x,y)=>observed(x)-observed(y));
  const prior=past.filter(s=>observed(s)>=y.at-2*3_600_000).at(-1);
  const daily=past.filter(s=>observed(s)<=y.at-DAY);
  function indexedSample(s:PublicSample|undefined) {
    const at=s?.values.marketAt;
    return rolling&&s?.values.market===p.market?.label&&typeof at==="number"&&
      Number.isSafeInteger(at)&&at>0&&at<=(p.market?.fetchedAt??0)-60_000;
  }
  const tvlPrior=past.filter(s=>observed(s)>=y.at-2*3_600_000&&indexedSample(s)&&field(s,"tvl")!==undefined).at(-1);
  const dailyMarket=daily.filter(s=>indexedSample(s)&&field(s,"volume")!==undefined).at(-1);
  const baseline=daily.at(-1);
  const marks=[p.a,p.b].every(t=>t.usd&&usable(t.mark,now));
  const rows:Check[]=[];
  function add(dim:Dimension,points:number,c:Check) {
    rows.push({...c,points:c.state==="unknown"?undefined:c.state==="triggered"?points:0,dimension:dim});
  }
  const metrics=depthMetrics(d);
  const vol=volatility(d);
  const change=deltaPct(p.liquidity,field(prior,"liquidity"));
  const tvlChange=deltaPct(p.tvl,field(tvlPrior,"tvl"));
  const falling=(v:string|undefined)=>v!==undefined&&new D(v).lte(-rules.liquidityDrop);
  add("depth",100,check("empty","No active liquidity",fresh?p.liquidity==="0":undefined,"critical","Observed active L is "+p.liquidity+".",src,"observation"));
  add("depth",40,check("small","Low reported TVL",rolling&&p.tvl!==undefined?new D(p.tvl).lt(100000):undefined,"notice",
    p.tvl!==undefined?"$"+plain(p.tvl)+" reported. Review below $100,000.":"No verified dollar total.",p.market));
  add("depth",70,check("central","Concentrated tick depth",fresh&&metrics?.central!==undefined?new D(metrics.central).gte(40):undefined,"warning",
    metrics?.central!==undefined?percentLabel(metrics.central)+" of the sum of sampled tick-band liquidity lies at spot. Flag at 40%. This is a depth concentration proxy.":"Insufficient adjacent ticks.",src));
  add("depth",85,check("withdrawal","Liquidity decline",fresh&&change!==undefined?falling(change):undefined,"warning",
    change!==undefined?"Active L changed "+percentLabel(change)+" since "+new Date(observed(prior!)).toISOString()+". Review a decline of "+rules.liquidityDrop+"%. Price crossing a boundary can also change L.":"Needs an earlier observation 1–120 minutes old.",src));
  add("depth",80,check("tvl","Reported TVL decline",rolling&&tvlChange!==undefined?falling(tvlChange):undefined,"warning",
    tvlChange!==undefined?"TVL moved "+percentLabel(tvlChange)+". Threshold −"+rules.liquidityDrop+"%. Marks and net flows both affect TVL.":"No comparable recent TVL.",p.market));
  const exit=metrics?.down.usd&&metrics.up.usd?D.min(metrics.down.usd,metrics.up.usd):undefined;
  add("depth",60,check("thin","Thin sampled depth",fresh&&marks&&exit!==undefined?exit.lt(10000):undefined,"warning",
    exit!==undefined?"The smaller side reaches the edge of sampled ticks after $"+plain(exit)+" of input before fees. Flag below $10,000.":"Two priced sides and adjacent ticks required.",src));
  const turnover=y.turnover;
  add("activity",45,check("turnover","Limited turnover",rolling&&turnover!==undefined?new D(turnover).lt(2):undefined,"notice",
    turnover!==undefined?percentLabel(turnover)+" of TVL in 24h volume. Review below 2%.":"Rolling volume or positive TVL unavailable.",p.market));
  const activityBase=field(dailyMarket,"volume");
  const reference=activityBase&&new D(activityBase).gt(0)?new D(activityBase):d.volume7d&&usable(d.candleSource,now)?new D(d.volume7d).div(7):undefined;
  const delta=deltaPct(p.volume24,reference);
  const threshold=delta!==undefined&&(new D(delta).lte(-rules.volumeDrop)||new D(delta).gte(rules.volumeSurge));
  add("activity",80,check("volume","Unusual trading volume",rolling&&delta!==undefined?threshold:undefined,"warning",
    delta!==undefined?"Volume moved "+percentLabel(delta)+" vs "+(activityBase&&new D(activityBase).gt(0)?"the previous daily snapshot":"the seven-day daily average")+
    ". Flags at −"+rules.volumeDrop+"% and +"+rules.volumeSurge+"%.":"A positive prior volume or complete week is needed.",p.market));
  const rewardsFresh=y.programs.every(r=>!r.active||usable(r.reward.token.mark,now));
  add("yield",65,check("subsidy","Incentive dependence",rolling&&rewardsFresh&&y.total!==undefined?new D(y.dependency??0).gte(rules.subsidy):undefined,"warning",
    y.dependency!==undefined?percentLabel(y.dependency)+" comes from incentives. Review at "+rules.subsidy+"%.":"No positive combined rate for attribution.",p.market));
  const grouped=new Map<string,Dec>();
  p.rewards.forEach(r=>grouped.set(r.token.type,(grouped.get(r.token.type)??new D(0)).plus(r.unitsPerSecond)));
  const incomplete=p.warnings.some(w=>w.includes("reward tokens"));
  const changes:string[]=[];
  if(prior&&prior.values.yieldVersion&&prior.values.completeRewards===true&&!incomplete){
    const types=new Set([...grouped.keys(),...Object.keys(prior.values).filter(k=>k.startsWith("emission:")).map(k=>k.slice(9))]);
    for(const type of types){
      const before=field(prior,"emission:"+type)??"0",current=grouped.get(type)??new D(0);
      if(!current.eq(before))changes.push(type.split("::").at(-1)+" "+plain(before)+" → "+plain(current)+" per second");
    }
  }
  add("yield",70,check("emission","Emission change",fresh&&prior?.values.yieldVersion&&prior.values.completeRewards===true&&!incomplete?changes.length>0:undefined,"warning",
    changes.join(". ")||"Compares configured rates by coin type against a prior complete snapshot within two hours.",src,"observation"));
  const nearing=y.programs.filter(r=>r.active&&r.remainingSeconds!==undefined&&r.remainingSeconds<=rules.expiryDays*86400);
  const expiryKnown=!y.programs.some(r=>r.active&&r.remainingSeconds===undefined);
  add("yield",80,check("expiry","Incentive expiry",fresh&&!incomplete&&(nearing.length||expiryKnown)?!!nearing.length:undefined,"warning",
    nearing.length?nearing.map(r=>r.reward.token.symbol).join(", ")+" ends within "+rules.expiryDays+" days.":expiryKnown?"No confirmed imminent end date.":"One or more end dates are unavailable.",src));
  const recentlyEnded=p.rewards.filter(r=>r.end!==undefined&&r.end<=y.at&&r.end>y.at-2*DAY&&r.rawPerSecondX64!=="0");
  add("yield",70,check("reward-ended","Incentive programme ended",fresh&&!incomplete?recentlyEnded.length>0:undefined,"notice",
    recentlyEnded.length?recentlyEnded.map(r=>r.token.symbol+" · "+new Date(r.end!).toISOString()).join(", ")+". End was configured on-chain.":
      "Checks explicitly dated programmes ending in the previous 48 hours.",src,"observation"));
  const jumps=y.programs.filter(r=>r.active).map(r=>deltaPct(r.reward.token.usd,field(baseline,"rewardPrice:"+r.reward.token.type)));
  add("yield",55,check("reward-price","Reward price change",rewardsFresh&&fresh&&!incomplete&&jumps.every(v=>v!==undefined)?jumps.some(v=>new D(v!).abs().gte(20)):undefined,"warning",
    "A move of at least 20% versus a snapshot 24–48 hours old. "+jumps.map(v=>v===undefined?"Unknown":percentLabel(v)).join(", "),src));
  const upgrade=p.deployment&&p.deployment.published!==p.deployment.expected;
  add("contract",100,check("package","Unexpected package version",fresh?upgrade:undefined,"critical",
    p.deployment?"Published version "+p.deployment.version+" "+(upgrade?"differs from":"matches")+" the pinned package ID.":"Current package could not be confirmed.",src,"observation"));
  add("contract",100,check("paused","Pool paused",fresh?p.paused:undefined,"critical",p.paused?"On-chain pool flag is paused.":"Pool is currently unpaused.",src,"observation"));
  add("contract",0,check("authority","Upgrade authority and audit scope",undefined,"notice","Current administrative capability holders and audit coverage have not been independently established.",src,"observation"));
  add("market",75,check("volatility","High relative volatility",fresh&&usable(d.candleSource,now)&&vol?new D(vol.daily).gte(rules.volatility):undefined,"warning",
    vol?percentLabel(vol.daily)+" daily standard deviation from "+vol.count+" adjacent "+(d.interval==="hour"?"hourly":"daily")+" returns. Threshold "+rules.volatility+"%.":"Needs 24 hourly or seven daily adjacent returns.",d.candleSource));
  const gap=marks?new D(p.price).mul(p.b.usd!).div(p.a.usd!).minus(1).mul(100):undefined;
  add("market",70,check("divergence","Price divergence",fresh&&gap?gap.abs().gte(3):undefined,"warning",
    gap?"The pool mark for "+p.a.symbol+" differs from the USD cross by "+percentLabel(gap)+". Review at 3%.":"Needs two fresh, independent USD marks.",p.a.mark));
  for(const [i,t] of [p.a,p.b].entries())if(p.network==="mainnet"&&pegTypes.has(t.type)) {
    const diff=t.usd&&usable(t.mark,now)?new D(t.usd).minus(1).abs().mul(10000):undefined;
    add("market",95,check("peg-"+i,t.symbol+" peg deviation",diff&&fresh?diff.gte(rules.depegBps):undefined,"critical",
      diff?"Aftermath mark $"+plain(t.usd!)+" is "+plain(diff)+" bp from $1. Review at "+rules.depegBps+" bp. A provider can assume par.":"The dollar mark is missing or stale.",t.mark));
  }
  add("operations",100,check("stale","Expired pool observation",!fresh,"critical","Observations expire after 120 seconds. Check node health before using them.",src,"observation"));
  add("operations",70,check("marks","Price service coverage",!marks||!rewardsFresh,"warning","Both underlying assets and every active reward require current dollar marks.",p.a.mark,"observation"));
  add("operations",60,check("index","Market source coverage",!rolling||!usable(d.candleSource,now)||!d.candles.length,"notice","Checks availability of both rolling market data and recent closed candles.",p.market,"observation"));
  const scores=(Object.keys(weights) as Dimension[]).map(id=>{
    const group=rows.filter(c=>c.dimension===id);
    const known=group.filter(c=>c.points!==undefined);
    return {id,weight:weights[id],known:known.length,count:group.length,points:known.length?Math.max(...known.map(c=>c.points!)):undefined};
  });
  const coverage=percent(rows.filter(c=>c.state!=="unknown").length,rows.length)!;
  const complete=scores.every(s=>s.points!==undefined)&&new D(coverage).gte(65)&&fresh&&!!p.deployment;
  const weighted=complete?sum(scores.map(s=>new D(s.weight).mul(s.points!))).div(100):undefined;
  const critical=rows.some(c=>c.state==="triggered"&&c.severity==="critical");
  const score=weighted?.toDecimalPlaces(1).toFixed();
  const status=critical?"Critical":!score?"Incomplete":weighted!.gte(55)?"Elevated":weighted!.gte(25)?"Watch":"Lower signal";
  return {key,name:pairName(p),at:y.at,version:riskVersion,rules,coverage,score,status,scores,checks:rows,metrics,vol,change,tvlChange,delta};
}
export type Assessment=ReturnType<typeof poolRisk>;
export function positionChecks(p:Position,concentration:string|undefined,now:number,rules:Rules=defaults) {
  const src=p.source,fresh=usable(src,now)&&usable(p.pool.source,now);
  const price=new D(p.pool.price);
  const lower=price.minus(p.range.min).div(price).mul(100),upper=new D(p.range.max).minus(price).div(price).mul(100);
  const near=D.min(lower,upper);
  const exists=p.range.liquidity!=="0";
  const pause=p.pool.paused||!!p.vault?.paused;
  return [
    check("position-stale","Position data expired",!fresh,"warning","Refresh the position and underlying pool.",src,"observation"),
    check("outside","Out of range",fresh?exists&&!p.range.active:undefined,"critical","Tick "+p.pool.tick+" against ["+p.range.lower+", "+p.range.upper+"). Normal trading fees stop outside this interval.",src,"observation"),
    check("edge","Near range boundary",fresh?exists&&p.range.active&&near.lte(rules.boundary):undefined,"warning",
      "Nearest boundary "+percentLabel(near.abs())+" away. Review within "+rules.boundary+"%.",src),
    check("allocation","Concentrated LP exposure",fresh&&concentration!==undefined?new D(concentration).gte(rules.concentration):undefined,"warning",
      concentration!==undefined?percentLabel(concentration)+" of priced LP exposure. Threshold "+rules.concentration+"%.":"Complete principal marks required.",src),
    check("position-pause","Pool or vault paused",fresh?pause:undefined,"critical","Check on-chain status before acting.",src,"observation"),
    check("position-package","Position package mismatch",fresh&&p.pool.deployment&&(!p.vault||p.vault.deployment)?
      p.pool.deployment.expected!==p.pool.deployment.published||!!p.vault?.deployment&&p.vault.deployment.expected!==p.vault.deployment.published:undefined,
      "critical","Checks the pool and any managed vault against the pinned version.",src,"observation"),
    check("claims","Unpriced or unsettled claims",fresh?p.kind==="direct"&&(!p.fees||!p.incentives||[...p.fees,...p.incentives].some(h=>h.usd===undefined)):undefined,
      "notice","A complete direct position needs both balance reads and prices for each nonzero asset.",p.accrualSource,"observation")
  ];
}
