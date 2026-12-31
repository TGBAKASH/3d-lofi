import { saleDecimal, type SaleAnalysis } from "./executionCapacity.ts";
import { LOT, ppm } from "./saleMath.ts";

export interface ProviderOrder {
  group: number; // Anonymous numeric labels only. No provider names or addresses.
  price: string;
  size: string;
}

export interface ProviderDepth {
  orders: ProviderOrder[];
  exitCount: number;
  observedAt?: number;
}

/** A separate attribution supplied by the operator. Every size must fit the
 * surviving depth at the exact price. A partially supplied book cannot tell
 * us whether an unreported group is bigger. No ownership claim is inferred. */
export function attributeProviders(a: SaleAnalysis, data: ProviderDepth) {
  if (!data || !Array.isArray(data.orders) || data.orders.length < 1 || data.orders.length > 200) {
    throw new Error("Enter 1 to 200 provider lines.");
  }
  const available = new Map(a.levels.map(({price,size}) => [price,size]));
  const providers = new Map<number,{ group: number; size: bigint; orders: Map<bigint,bigint> }>();
  let covered = 0n;
  for (const [i,order] of data.orders.entries()) {
    const label = "Provider row "+(i+1);
    if (!order || !Number.isInteger(order.group) || order.group < 1 || order.group > 999) {
      throw new Error(label+" needs a group number from 1 to 999.");
    }
    const price = saleDecimal(order.price,12,label+" price");
    const size = saleDecimal(order.size,9,label+" size");
    if (size % LOT) throw new Error(label+" requires a multiple of 0.1 SUI.");
    const left = available.get(price);
    if (left === undefined || size > left) {
      throw new Error(label+" does not fit the remaining quantity at this price. Check your book and shocks.");
    }
    const item = providers.get(order.group) ?? {group:order.group,size:0n,orders:new Map<bigint,bigint>()};
    if (item.orders.has(price)) throw new Error(label+" repeats a price for this group. Combine the sizes first.");
    item.orders.set(price,size);
    item.size += size;
    providers.set(item.group,item);
    available.set(price,left-size);
    covered += size;
  }
  if (!Number.isInteger(data.exitCount) || data.exitCount < 1 || data.exitCount > 10 || data.exitCount > providers.size) {
    throw new Error("Choose between 1 and "+Math.min(10,providers.size)+" of the entered provider groups to withdraw.");
  }
  const sorted = [...providers.values()].sort((x,y) => x.size === y.size ? x.group-y.group : x.size>y.size ? -1 : 1);
  const entries = sorted.map(({group,size,orders},i) => ({
    group,size,levels:orders.size,withdrawn:i<data.exitCount,sharePpm:ppm(size,a.visible)!,
  }));
  const removed = new Map<bigint,bigint>();
  let withdrawn = 0n;
  for (const group of sorted.slice(0,data.exitCount)) {
    withdrawn += group.size;
    for (const [price,size] of group.orders) removed.set(price,(removed.get(price) ?? 0n)+size);
  }
  const boundary = sorted[data.exitCount-1]!;
  return {
    entries, covered, unknown:a.visible-covered, coveragePpm:ppm(covered,a.visible)!,
    withdrawn, withdrawnPpm:ppm(withdrawn,a.visible)!,
    tie:boundary.size===sorted[data.exitCount]?.size,
    rows:a.levels.map(({price,size})=>({price,size:size-(removed.get(price)??0n)})),
  };
}
