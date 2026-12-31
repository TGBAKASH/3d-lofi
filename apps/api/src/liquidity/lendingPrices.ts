import { lendingPriceStudy, priceDays, priceSource, utcDay, type FundingPrices, type PriceMarket } from "@citadel/liquidity/lendingPrices";
import { DAY, coinType, decimal, integer, positive } from "@citadel/liquidity/money";
import type { Candle } from "@citadel/liquidity/model";
import { GECKO } from "./pools.ts";
import { list, record, unavailable } from "./shared.ts";
import type { Transport } from "./transport.ts";

const limit=priceDays+2; // 31 completed closes plus the UTC day in progress
export function parseLendingPrices(pin:PriceMarket,raw:unknown,now:number):FundingPrices {
  const result=record(raw),meta=record(result.meta),data=record(result.data);
  // GeckoTerminal places the requested token first, including token=quote.
  if(data.type!=="ohlcv_request_response"||coinType(record(meta.base).address)!==pin.coin||
    coinType(record(meta.quote).address)!==pin.counter)throw unavailable("Daily price pair did not match this asset.");
  const end=utcDay(now),start=end-(priceDays+1)*DAY;
  let before=end+DAY;
  const candles:Candle[]=[];
  for(const rawRow of list(record(data.attributes).ohlcv_list,limit)) {
    const row=list(rawRow,6);
    const at=integer(row[0],1,10_000_000_000)*1000;
    if(row.length!==6||at%DAY||at>=before)throw unavailable("Invalid daily price interval.");
    before=at;
    if(at<start||at>=end)continue;
    const [open,high,low,close]=[positive(row[1]),positive(row[2]),positive(row[3]),positive(row[4])];
    if(open.lt(low)||open.gt(high)||close.lt(low)||close.gt(high))throw unavailable("Invalid daily price range.");
    const volume=decimal(row[5]);
    if(volume.isZero())continue;
    candles.push({at,price:close.toFixed(),volumeUsd:volume.toFixed()});
  }
  candles.reverse();
  const prices:FundingPrices={network:"mainnet",pool:pin.pool,coin:pin.coin,market:pin.id,counter:pin.counter,
    side:pin.side,currency:"usd",interval:"day",candles,source:priceSource(now,candles)};
  lendingPriceStudy(prices,pin.pool,now);
  return prices;
}

export function readLendingPrices(http:Transport,pin:PriceMarket) {
  const url=GECKO+"/pools/"+pin.id+"/ohlcv/day?aggregate=1&limit="+limit+"&token="+pin.side+"&currency=usd";
  return http.cache.read("lending-prices:"+pin.pool+":"+utcDay(http.now()),600_000,async()=>{
    const raw=await http.json("Daily USD prices",url,{max:80_000});
    return parseLendingPrices(pin,raw,http.now());
  });
}
