import { describe, it, expect } from "vitest";
import { analyzeSaleRisk, type ProviderDepth, type SaleRiskInput } from "../src/saleRisk.ts";

const SUI = 1_000_000_000n;
const now = Date.UTC(2026,11,27,18,30);
const input: SaleRiskInput = {
  bids: [
    {price:"2",size:"200000"}, {price:"1.997",size:"150000"}, {price:"1.989",size:"150000"},
    {price:"1.975",size:"120000"}, {price:"1.93",size:"120000"}, {price:"1.89",size:"150000"},
    {price:"1.8",size:"250000"},
  ],
  mandate: { quantity:"500000", lotSize:"1000", referencePrice:"2", maximumLossBps:100,
    exchangeFeeBps:10, fixedCostUSDC:"20", outsidePrice:"1.982", outsideCapacity:"100000" },
  stress: { removeBestLevel:true }, allocationSUI:"32000", source:{kind:"example"}, now,
};
const orders = [
  { group:1, price:"1.997", size:"100000" },
  { group:2, price:"1.989", size:"50000" },
  { group:1, price:"1.975", size:"100000" },
];
const analyze = (providers:ProviderDepth) => analyzeSaleRisk({...input,assumptions:{providers}});

describe("optional operator-supplied provider attribution", () => {
  it("ranks aggregate sizes across price levels and subtracts only those entered orders", () => {
    const plain = analyzeSaleRisk(input);
    expect(plain.book.attribution).toBeNull();
    expect(plain.book.scenarios.some(s=>s.id==="attributed")).toBe(false);
    const study = analyze({orders,exitCount:1});
    expect(study.evidence.providers).toBe("missing");
    expect(study.book.selected).toEqual(plain.book.selected);
    expect(study.book.scenarios.filter(s=>s.id!=="attributed")).toEqual(plain.book.scenarios);
    expect(study.book.attribution).toMatchObject({
      entries:[
        { group:1,size:200_000n*SUI,levels:2,withdrawn:true,sharePpm:212766n },
        { group:2,size:50_000n*SUI,levels:1,withdrawn:false,sharePpm:53192n },
      ],
      covered:250_000n*SUI,unknown:690_000n*SUI,withdrawn:200_000n*SUI,
      coveragePpm:265958n,withdrawnPpm:212766n,tie:false,
    });
    const scenario = study.book.scenarios.find(s=>s.id==="attributed")!;
    expect(scenario.levels.map(l=>l.used/SUI)).toEqual([0n,50_000n,150_000n,20_000n,120_000n,128_000n,0n]);
    expect(scenario).toMatchObject({
      bookFilled:468_000n*SUI,visible:740_000n*SUI,unfilled:0n,outside:32_000n*SUI,
      bookGross:911_220_000_000n,exchangeFee:911_220_000n,net:973_712_780_000n,margin:-16_287_220_000n,
    });
    const both = analyze({orders:orders.slice().reverse(),exitCount:2});
    expect(both.book.scenarios.find(s=>s.id==="attributed")).toMatchObject({
      visible:690_000n*SUI,net:966_250_250_000n,bookGross:903_750_000_000n,
    });
  });

  it("breaks equal-size ties by number, preserving group and price independence", () => {
    const shared = [
      {group:10,price:"1.997",size:"50000"},{group:2,price:"1.9970",size:"100000"},
      {group:10,price:"1.8",size:"50000"},
    ];
    const a=analyze({orders:shared,exitCount:1});
    const b=analyze({orders:shared.slice().reverse(),exitCount:1});
    expect(a.book.attribution).toEqual(b.book.attribution);
    expect(a.book.attribution).toMatchObject({
      entries:[{group:2,withdrawn:true},{group:10,withdrawn:false}],tie:true,
    });
    expect(a.book.attribution!.rows[1]!.size).toBe(50_000n*SUI);
    const c=analyze({orders:shared,exitCount:2});
    expect(c.book.attribution!.rows[1]!.size).toBe(0n);
    expect(c.book.attribution!.rows[6]!.size).toBe(200_000n*SUI);
    expect(c.book.attribution!.tie).toBe(false);
  });

  it("suspends proceeds if mapped orders leave no bids and validates age independently of attribution", () => {
    const all=input.bids.slice(1).map(b=>({...b,group:999}));
    const fresh=analyze({orders:all,exitCount:1,observedAt:now-90_000});
    expect(fresh.evidence).toMatchObject({providers:"current",currentBook:false});
    expect(fresh.book.attribution).toMatchObject({coveragePpm:1_000_000n,unknown:0n});
    expect(fresh.book.scenarios.find(s=>s.id==="attributed")).toMatchObject({
      net:null,margin:null,bookAverage:null,bookFilled:0n,unfilled:468_000n*SUI,
    });
    for(const [time,expected] of [[now-90_001,"stale"],[now+15_001,"future"]] as const) {
      const other=analyze({orders:all,exitCount:1,observedAt:time});
      expect(other.evidence.providers).toBe(expected);
      expect(other.book).toEqual(fresh.book);
    }
  });

  it("rejects unmapped, overfilled, duplicated or non-lot sizes and invalid dates or withdrawal counts", () => {
    const first = orders[0]!;
    const many = Array.from({length:201},(_,i)=>({...first,group:i+1,size:"0.1"}));
    for(const bad of [
      null, {}, {orders:[]},{orders:many},{orders:[null]},{observedAt:NaN},{observedAt:-1},
      {exitCount:3},{exitCount:0},{exitCount:1.1},{orders:many.slice(0,11),exitCount:11},
      {orders:[first,{...first,group:3,size:"50000.1"}]},
      {orders:[first,{...first,price:"1.99700",size:"0.1"}]},
      ...[{group:"1"},{group:0},{group:-1},{group:1.2},{group:1000},{price:"2"},{price:"1.996"},
          {size:"0"},{size:"0.01"},{size:"2e3"},{size:"150000.1"}].map(patch=>({orders:[{...first,...patch}]})),
    ]) {
      const invalid=bad && Object.keys(bad).length ? {orders,exitCount:1,...bad} : bad;
      expect(()=>analyze(invalid as ProviderDepth)).toThrow();
    }
    expect(()=>analyzeSaleRisk({...input,stress:{...input.stress,depthHaircutBps:5000},
      assumptions:{providers:{orders,exitCount:1}}})).toThrow(/does not fit/);
    const valid=analyze({orders:many.slice(0,200),exitCount:10});
    expect(valid.book.attribution!.covered).toBe(20n*SUI);
    expect(valid.book.attribution!.withdrawn).toBe(SUI);
  });
});
