import { D, DAY, sum, type Dec } from "./money.ts";
import type { Candle } from "./model.ts";

// Inputs are ordered, completed intervals. Skip a gap on both sides of a
// missing close. Never turn a multi-period change into a one-period return.
export function returnStats(data:readonly Candle[],step:number,minimum:number) {
  const changes:Dec[]=[];
  for(let i=1;i<data.length;i++) {
    if(data[i]!.at-data[i-1]!.at!==step)continue;
    changes.push(new D(data[i]!.price).div(data[i-1]!.price).minus(1));
  }
  const count=changes.length;
  if(count<Math.max(2,minimum))return {count,daily:undefined};
  const mean=sum(changes).div(count);
  const variance=sum(changes.map(x=>x.minus(mean).pow(2))).div(count-1);
  return {count,daily:variance.mul(DAY/step).sqrt().mul(100).toFixed()};
}
