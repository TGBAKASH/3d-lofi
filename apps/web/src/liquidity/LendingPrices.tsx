import { useQuery } from "@tanstack/react-query";
import { lendingPriceStudy, minReturns, priceDays, thinDayUsd, utcDay, type FundingPrices } from "@citadel/liquidity/lendingPrices";
import type { MarginPool } from "@citadel/liquidity/margin";
import { D, DAY } from "@citadel/liquidity/money";
import { stale } from "@citadel/liquidity/model";
import { key, path, request } from "./api";
import { Plot } from "./Charts";
import { useGuardian } from "./monitor";
import { Facts, fmt, Load, Note, Panel, pct, SourceLine, useNow } from "./ui";

const dollars=(v?:string)=>v===undefined?"No trade data":"$"+fmt(v,6);
const date=(n:number)=>new Date(n).toISOString().slice(0,10);

export function LendingPrices({pool}:{pool:MarginPool}) {
  const now=useNow();
  const {prefs:{rules}}=useGuardian();
  const q=useQuery({queryKey:[key,"margin-prices",pool.id,utcDay(now)],retry:false,staleTime:600_000,
    queryFn:async({signal})=>{
      const prices=await request<FundingPrices>("margin-prices?id="+pool.id,signal);
      if(prices.coin!==pool.asset.type)throw Error("Price asset mismatch.");
      return lendingPriceStudy(prices,pool.id,Date.now());
    }});
  const study=q.isSuccess?q.data:undefined;
  const daily=study&&!stale(study.source,now)?study.daily:undefined;
  return <Panel title={pool.asset.symbol+" price risk"} action={<small>30 days · USD</small>}>
    <Load name="daily USD prices" query={q.isError?{...q,data:undefined}:q}/>
    {study&&<>
      <Facts items={[
        ["Daily volatility",daily===undefined?"Unavailable":pct(daily,3)],
        ["Daily returns",study.count+" of "+priceDays],
        ["30-day change",pct(study.change,3)],
        ["Max. drawdown",pct(study.drawdown,3)],
      ]}/>
      {daily===undefined?<Note tone="warn">Volatility needs the latest completed UTC day and at least {minReturns} adjacent daily returns.</Note>:
        study.robustDaily!==undefined&&new D(daily).gte(rules.volatility)&&new D(study.robustDaily).gte(rules.volatility)&&
        <Note tone="warn">Daily volatility reached your {rules.volatility}% Guardian threshold. Interest may be small compared with price changes.</Note>}
      {study.thinDays>0&&<Note tone="warn">{study.thinDays} trading {study.thinDays===1?"day had":"days had"} less than ${fmt(thinDayUsd,0)} in pool volume. The estimate includes these closes. {study.robustDaily===undefined?
        "Too little evidence remains to compare with your threshold.":"Excluding them leaves "+study.liquidCount+" daily returns and "+pct(study.robustDaily,3)+" volatility."}</Note>}
      {study.values.some(Boolean)?<Plot label={pool.asset.symbol+" daily USD closes"} height={135}
        labels={study.values.map((_,i)=>date(study.start+i*DAY))}
        series={[{label:"Close",values:study.values}]} format={dollars}/>:<small>No completed days with recorded trades.</small>}
      <small>Prices come from one <a href={path("pool/cetus/"+study.pin.id)}>Cetus {study.pin.pair} pool</a>. Thin trading can distort prices. Lending protocols use separate oracles.</small>
      <details className="gl-reserve-source"><summary>How to read price risk</summary>
        <p>Daily volatility measures the sample standard deviation of one-day percentage changes. Missing and zero-volume days leave gaps. No stablecoin price is assumed.</p>
        <p>Change compares the first and last closes. Drawdown measures the largest drop from an earlier peak and needs all 31 closes. The chart labels each trading day in UTC.</p>
        <p>The {rules.volatility}% threshold is a reference for this view. A warning requires both the full sample and the sample excluding days below ${fmt(thinDayUsd,0)} to reach it. This volume filter is a screening rule. Lending alerts monitor utilization separately.</p>
      </details>
      <SourceLine source={study.source}/>
    </>}
  </Panel>;
}
