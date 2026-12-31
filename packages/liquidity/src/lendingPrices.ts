import { marginPools } from "./lendingMarkets.ts";
import { source, type Candle, type Source } from "./model.ts";
import { coinType, D, DAY, positive, SUI, USDC } from "./money.ts";
import { returnStats } from "./returns.ts";

const usdSuiPool="0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105";
const hbtc=coinType("0xd30fb3f8914efdbeb7b8e85fae1d65dc584b44a1281f66737b92bb9f03a59d06::btc::BTC");
function market([pool,coin]:typeof marginPools[number],id:string,counter:string,side:"base"|"quote",pair:string) {
  return {pool,coin,id,counter,side,pair};
}
// One reviewed Mainnet Cetus pool per asset. Side refers to the indexer's
// listing. Neither a ticker nor a claimed USD peg is a price source.
export const lendingPriceMarkets=[
  market(marginPools[0],usdSuiPool,USDC,"quote","USDC / SUI"),
  market(marginPools[1],usdSuiPool,SUI,"base","USDC / SUI"),
  market(marginPools[2],"0xe01243f37f712ef87e556afb9b1d03d0fae13f96d324ec912daffc339dfdcbd2",SUI,"base","DEEP / SUI"),
  market(marginPools[3],"0x72f5c6eef73d77de271886219a2543e7c29a33de19a6c69c5cf1899f729c3f17",SUI,"base","WAL / SUI"),
  market(marginPools[4],"0x93372a4880cb4cbd4a9974a822c097aa36279a1dbeed7ebd7249d07b923238cf",USDC,"base","suiUSDe / USDC"),
  market(marginPools[5],"0x4f98b765617ce77f7c3e38ade485cbafceddf055a7cd7c2ff681add5af8e8b07",hbtc,"quote","hBTC / xBTC"),
  market(marginPools[6],"0xa7417fb5f59e23b0a7826d78f025653823c49265be07bbf6dd9e553ba4249a56",USDC,"base","USDSUI / USDC"),
];
export type PriceMarket=typeof lendingPriceMarkets[number];
export type FundingPrices={
  network:"mainnet";pool:string;coin:string;market:string;counter:string;side:"base"|"quote";
  currency:"usd";interval:"day";candles:Candle[];source:Source;
};
export const priceDays=30, minReturns=21, thinDayUsd=1_000;
export const utcDay=(now:number)=>Math.floor(now/DAY)*DAY;
export function priceSource(now:number,rows:readonly Candle[]) {
  const last=rows.at(-1);
  return source("GeckoTerminal · daily USD closes","indexed",now,DAY,last?last.at+DAY:undefined);
}

export function lendingPriceStudy(data:FundingPrices,pool:string,now:number) {
  const pin=lendingPriceMarkets.find(p=>p.pool===pool);
  if(!pin||data.network!=="mainnet"||data.pool!==pool||data.market!==pin.id||data.coin!==pin.coin||
    data.counter!==pin.counter||data.side!==pin.side||data.currency!=="usd"||data.interval!=="day")
    throw Error("Lending price market mismatch.");
  const rows=data.candles;
  const s=data.source;
  if(!Array.isArray(rows)||rows.length>priceDays+1||!Number.isSafeInteger(s.fetchedAt)||s.fetchedAt<=(priceDays+1)*DAY||
    s.fetchedAt>now+15_000)throw Error("Invalid price history.");
  const end=utcDay(s.fetchedAt),start=end-(priceDays+1)*DAY;
  const values=Array<string|undefined>(priceDays+1).fill(undefined);
  let previous=start-DAY;
  for(const c of rows) {
    if(!Number.isSafeInteger(c.at)||c.at%DAY||c.at<start||c.at>=end||c.at<=previous||
      typeof c.price!=="string"||typeof c.volumeUsd!=="string")throw Error("Invalid daily observation.");
    positive(c.volumeUsd);
    values[(c.at-start)/DAY]=positive(c.price).toFixed();
    previous=c.at;
  }
  const expected=priceSource(s.fetchedAt,rows);
  if(s.label!==expected.label||s.quality!==expected.quality||s.observedAt!==expected.observedAt||
    s.expiresAt!==expected.expiresAt||s.checkpoint!==undefined)throw Error("Invalid price observation time.");
  const stats=returnStats(rows,DAY,minReturns);
  const liquidRows=rows.filter(row=>positive(row.volumeUsd).gte(thinDayUsd));
  const liquid=returnStats(liquidRows,DAY,minReturns);
  const thinDays=rows.length-liquidRows.length;
  const robustDaily=liquidRows.at(-1)?.at===end-DAY?liquid.daily:undefined;
  const first=values[0],last=values.at(-1);
  const change=first&&last?new D(last).div(first).minus(1).mul(100).toFixed():undefined;
  let drawdown:string|undefined;
  if(rows.length===priceDays+1) {
    let peak=new D(rows[0]!.price),worst=new D(0);
    for(const {price} of rows) {
      peak=D.max(peak,price);
      worst=D.min(worst,new D(price).div(peak).minus(1));
    }
    drawdown=worst.mul(100).toFixed();
  }
  return {pin,start,end,values,change,drawdown,last,count:stats.count,daily:last?stats.daily:undefined,source:expected,
    thinDays,robustDaily,liquidCount:liquid.count};
}
