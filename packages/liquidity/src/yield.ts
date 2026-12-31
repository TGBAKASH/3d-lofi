import { stale, type Candle, type Pool, type Position, type Source } from "./model.ts";
import { D, DAY, YEAR_SECONDS, decimal, integer, percent, positive, sum, totalUsd, type Dec, type Numeric } from "./money.ts";

export const yieldVersion="glacier.yield.1";
export type Period=1|7|30|90;
export interface PublicSample {
  key:string; source:Source; values:Record<string,string|number|boolean>;
}
export function field(s:PublicSample|undefined,key:string) {
  const v=s?.values[key];
  return typeof v==="string"||typeof v==="number"?String(v):undefined;
}
export function observed(s:PublicSample){return s.source.observedAt??s.source.fetchedAt;}
export function deltaPct(value?:Numeric,baseline?:Numeric) {
  return value===undefined||baseline===undefined?undefined:percent(new D(value).minus(baseline),baseline);
}
export function lpFees(gross:string|undefined,sharePpm?:number) {
  if(gross===undefined||sharePpm===undefined)return;
  return decimal(gross).mul(1_000_000-integer(sharePpm,0,1_000_000)).div(1_000_000).toFixed();
}
export function grossFees(volume:string|undefined,feePpm:number) {
  if(volume===undefined)return;
  return decimal(volume).mul(integer(feePpm,0,1_000_000)).div(1_000_000).toFixed();
}
export function annualPct(earnings?:Numeric,capital?:Numeric,days=1) {
  if(earnings===undefined||capital===undefined)return;
  const base=new D(capital);
  if(!base.isFinite()||base.lte(0))return;
  return new D(earnings).mul(36500).div(base).div(integer(days,1,3650)).toFixed();
}
export function apy(apr?:Numeric,compounds=12) {
  if(apr===undefined)return;
  integer(compounds,1,365);
  const unit=new D(apr).div(100).div(compounds).add(1);
  if(unit.lte(0))return;
  const result=unit.pow(compounds).minus(1).mul(100);
  return result.isFinite()&&result.e<50?result.toFixed():undefined;
}
export type AnnualCosts={gas:string;rebalance:string;compound:string;swaps:string;other:string};
export const costLabels={gas:"Gas",rebalance:"Rebalancing",compound:"Compounding",swaps:"Swap fees",other:"Other transactions"};
export function netProjection(capital:string,apr:string|undefined,costs:AnnualCosts,compounds:number) {
  const principal=positive(capital);
  const absent=(Object.keys(costLabels) as (keyof AnnualCosts)[]).filter(k=>costs[k]==="");
  const amount=sum((Object.keys(costLabels) as (keyof AnnualCosts)[]).map(k=>costs[k]===""?"0":decimal(costs[k])));
  const gross=apr===undefined?undefined:principal.mul(apr).div(100);
  const net=gross!==undefined&&!absent.length?gross.minus(amount):undefined;
  const netApr=annualPct(net,principal,365);
  return {absent,capital:principal.toFixed(),costs:amount.toFixed(),gross:gross?.toFixed(),net:net?.toFixed(),netApr,
    grossApy:apy(apr,compounds),compounds};
}

// Rate per unit of total TVL describes a pool. Per-position estimates instead
// hold its current active liquidity fraction fixed. Neither attributes past
// turnover or an on-chain claim to a wallet.
export function breakdown(p:Pool,at=p.source.observedAt??p.source.fetchedAt) {
  const warnings:string[]=[];
  const gross=p.grossFees24??grossFees(p.volume24,p.feePpm);
  const lp24=lpFees(gross,p.protocolSharePpm);
  const possible=!p.paused&&p.liquidity!=="0";
  const fees=lp24===undefined?undefined:possible?lp24:"0";
  const feeApr=annualPct(fees,p.tvl);
  const programs=p.rewards.map((r,i)=>{
    const active=possible&&(r.start===undefined||at>=r.start)&&(r.end===undefined||at<r.end)&&r.rawPerSecondX64!=="0";
    const perDay=active?new D(r.unitsPerSecond).mul(86400):new D(0);
    const dailyUsd=perDay.isZero()?"0":r.token.usd===undefined?undefined:perDay.mul(r.token.usd).toFixed();
    const remainingSeconds=r.end===undefined?undefined:Math.max(0,Math.floor((r.end-at)/1000));
    const annualUsd=dailyUsd===undefined?undefined:new D(dailyUsd).mul(Math.min(YEAR_SECONDS,remainingSeconds??YEAR_SECONDS)).div(86400).toFixed();
    if(annualUsd===undefined)warnings.push(r.token.symbol+" has unpriced emissions.");
    return {slot:i,reward:r,active,perDay:perDay.toFixed(),dailyUsd,annualUsd,apr:annualPct(annualUsd,p.tvl,365),remainingSeconds};
  });
  const programsKnown=!p.warnings.some(w=>w.includes("reward tokens"));
  const rewardAnnual=programsKnown&&programs.every(r=>r.annualUsd!==undefined)?sum(programs.map(r=>r.annualUsd!)).toFixed():undefined;
  const incentiveApr=annualPct(rewardAnnual,p.tvl,365);
  const total=feeApr===undefined||incentiveApr===undefined?undefined:new D(feeApr).plus(incentiveApr).toFixed();
  const dependency=total===undefined?undefined:percent(incentiveApr!,total);
  if(!possible)warnings.push("No current fee or incentive flow modeled while the pool is paused or has no active liquidity.");
  if(!p.tvl||new D(p.tvl).lte(0))warnings.push("A positive TVL is needed for a pool rate.");
  if(!programsKnown)warnings.push("One or more reward entries could not be decoded.");
  if(lp24===undefined)warnings.push("Trading fees need indexed turnover and a verified protocol cut.");
  if(programs.some(x=>x.active&&x.remainingSeconds===undefined))warnings.push("Funding and end dates are unverified. The projection assumes unchanged emissions.");
  const turnover=p.volume24!==undefined&&p.tvl?percent(p.volume24,p.tvl):undefined;
  const sources=[p.source,p.market,...programs.filter(r=>r.active).map(r=>r.reward.token.mark)].filter(s=>s!==undefined);
  const driver=total===undefined?"Incomplete":new D(total).eq(0)?"No modeled income":
    new D(dependency!).gte(50)?"Incentive-led":"Fee-led";
  return {version:yieldVersion,at,feeApr,incentiveApr,total,driver,dependency,programs,possible,turnover,
    gross,lp24,fees,rewardAnnual,sources,warnings,feeMethod:p.grossFees24!==undefined?"Indexed pool fees":"Volume × fee tier"};
}
export type Breakdown=ReturnType<typeof breakdown>;
export function positionRates(position:Position,market?:Pool) {
  const p=position.pool;
  if(market&&(market.network!==p.network||market.id!==p.id||market.protocol!==p.protocol||
    market.a.type!==p.a.type||market.b.type!==p.b.type||market.feePpm!==p.feePpm))throw Error("Different pool or fee schedule");
  const base=breakdown(market?{...p,market:market.market,volume24:market.volume24,grossFees24:market.grossFees24,tvl:market.tvl}:p);
  const active=position.range.active&&!p.paused;
  const share=!active?new D(0):p.liquidity==="0"||BigInt(position.range.liquidity)>BigInt(p.liquidity)?undefined:
    new D(position.range.liquidity).div(p.liquidity);
  const part=(value?:Numeric)=>!share?undefined:share.isZero()?"0":value===undefined?undefined:share.mul(value).toFixed();
  const lp24=part(base.fees),incentiveAnnual=part(base.rewardAnnual);
  const feeApr=annualPct(lp24,position.value);
  const incentiveApr=annualPct(incentiveAnnual,position.value,365);
  return {active,sharePct:share?.mul(100).toFixed(),lp24,incentiveAnnual,feeApr,incentiveApr,
    total:feeApr!==undefined&&incentiveApr!==undefined?new D(feeApr).plus(incentiveApr).toFixed():undefined,
    unpaidFees:totalUsd(position.fees??[]),unpaidIncentives:totalUsd(position.incentives??[]),base};
}

export function timeWeightedAverage(samples:PublicSample[],start:number,end:number,key:string,maxGap=3_600_000) {
  if(end<=start)return;
  const valid=samples.filter(s=>observed(s)>=start-maxGap&&observed(s)<end&&field(s,key)!==undefined).sort((a,b)=>observed(a)-observed(b));
  if(!valid.length||observed(valid[0]!)>start)return;
  let amount=new D(0);
  for(let i=0;i<valid.length;i++) {
    const a=valid[i]!,next=valid[i+1];
    const left=observed(a),right=next?observed(next):end;
    if(right-left>maxGap)return;
    if(right>start)amount=amount.plus(new D(field(a,key)!).mul(right-Math.max(start,left)));
  }
  return amount.div(end-start).toFixed();
}
export function feeWindow(p:Pool,candles:Candle[],interval:"hour"|"day",days:Period,asOf:number,samples:PublicSample[]=[]) {
  const step=interval==="hour"?DAY/24:DAY;
  const end=Math.floor(asOf/step)*step,start=end-days*DAY;
  const unique=new Map(candles.filter(c=>c.at>=start&&c.at<end&&c.at%step===0&&c.volumeUsd!==undefined).map(c=>[c.at,c.volumeUsd!]));
  const required=days*DAY/step;
  const volume=unique.size===required?sum([...unique.values()]).toFixed():undefined;
  const gross=grossFees(volume,p.feePpm);
  const lp=lpFees(gross,p.protocolSharePpm);
  const history=samples.filter(s=>s.key===[p.network,p.protocol,p.id].join(":"));
  const average=timeWeightedAverage(history,start,end,"tvl",days>7?2*3_600_000:3_600_000);
  const denominator=average??p.tvl;
  const scheduleChanged=history.some(s=>observed(s)>=start&&observed(s)<end&&(
    s.values.feePpm!==p.feePpm||s.values.cutPpm!==p.protocolSharePpm));
  return {start,end,days,required,coverage:unique.size,volume,gross,lp,average,denominator,scheduleChanged,
    annualPct:scheduleChanged?undefined:annualPct(lp,denominator,days)};
}
export interface Signal {id:string;label:string;detail:string;level:"info"|"watch"|"unknown"}
export function sustainability(p:Pool,y:Breakdown,history:PublicSample[],now:number,week?:string) {
  const signals:Signal[]=[];
  const push=(id:string,label:string,detail:string,level:Signal["level"]="info")=>signals.push({id,label,detail,level});
  const fmt=(v:Numeric)=>new D(v).toDecimalPlaces(2).toFixed()+"%";
  if(y.sources.some(s=>stale(s,now)))push("stale","Stale inputs","Refresh to check the current rate.","unknown");
  if(y.dependency!==undefined)push("subsidy",y.driver,fmt(y.dependency)+" of the modeled total comes from emissions. If incentives stop, only the fee component remains.",new D(y.dependency).gte(50)?"watch":"info");
  else push("subsidy",y.driver,"There is no complete, positive rate to decompose.","unknown");
  if(y.turnover!==undefined)push("turnover","Trading activity",fmt(y.turnover)+" of TVL traded over 24 hours. This uses current TVL.");
  if(week&&p.volume24!==undefined) {
    const change=deltaPct(p.volume24,new D(week).div(7));
    if(change)push("week","Recent pace",fmt(change)+" vs the daily average over seven completed days. Sources and interval boundaries can differ.",new D(change).lte(-30)?"watch":"info");
  }
  const previous=history.filter(s=>s.key===[p.network,p.protocol,p.id].join(":")&&observed(s)<=y.at-DAY&&observed(s)>=y.at-2*DAY).at(-1);
  if(previous) {
    const tvl=deltaPct(p.tvl,field(previous,"tvl")),volume=deltaPct(p.volume24,field(previous,"volume"));
    if(tvl!==undefined&&volume!==undefined) {
      const distortion=new D(tvl).lte(-15)&&new D(volume).gt(tvl);
      push("capital",distortion?"Smaller capital base":"Turnover drivers","Against the prior snapshot, TVL changed "+fmt(tvl)+" and volume "+fmt(volume)+"."+
        (distortion?" A shrinking denominator can raise displayed APR.":""),distortion?"watch":"info");
      if(new D(volume).lte(-30))push("decline","Activity fell","Rolling turnover is down by at least 30%.","watch");
    }
  } else push("baseline","Comparison pending","A prior local sample 24–48 hours old is needed for capital and reward trends.","unknown");
  for(const program of y.programs) {
    const t=program.reward.token;
    if(program.active&&program.remainingSeconds!==undefined&&program.remainingSeconds<=7*86400)
      push("expiry-"+program.slot,t.symbol+" ends soon","Less than a week of planned distribution remains. The annual value is capped at expiry.","watch");
    if(!program.active||!previous)continue;
    const price=deltaPct(t.usd,field(previous,"rewardPrice:"+t.type));
    if(price!==undefined)push("price-"+program.slot,t.symbol+" mark",fmt(price)+" since the previous daily observation. The mark changes the USD value of rewards.",new D(price).abs().gte(20)?"watch":"info");
  }
  return signals;
}
export function snapshotRates(p:Pool) {
  const y=breakdown(p);
  const values:PublicSample["values"]={yieldVersion,driver:y.driver,completeRewards:!p.warnings.some(w=>w.includes("reward tokens"))};
  const assign=(key:string,value?:string)=>{if(value!==undefined)values[key]=value;};
  assign("feeApr",y.feeApr);assign("incentiveApr",y.incentiveApr);assign("totalApr",y.total);
  assign("lpFees24",y.lp24);assign("rewardAnnual",y.rewardAnnual);
  for(const r of y.programs) {
    const t=r.reward.token,key="slot"+r.slot;
    values[key+":type"]=t.type;
    values[key+":raw"]=r.reward.rawPerSecondX64;
    values[key+":decimals"]=t.decimals;
    if(r.reward.start!==undefined)values[key+":start"]=r.reward.start;
    if(r.reward.end!==undefined)values[key+":end"]=r.reward.end;
    assign(key+":annual",r.annualUsd);
    if(t.mark)values[key+":markAt"]=t.mark.fetchedAt;
    const prior=values["emission:"+t.type]??"0";
    values["emission:"+t.type]=new D(String(prior)).plus(r.reward.unitsPerSecond).toFixed();
    assign("rewardPrice:"+t.type,t.usd);
  }
  return values;
}
