import { describe, expect, it } from "vitest";
import { analyzeExecution, saleDecimal, saleUnits, type Bid, type ExecutionMandate } from "../src/executionCapacity.ts";
const sui = (n: number) => BigInt(n) * 10n ** 9n;
const book = [
  ["2","200000"],["1.997","150000"],["1.989","150000"],["1.975","120000"],
  ["1.93","120000"],["1.89","150000"],["1.8","250000"],
].map(([price,size]) => ({price:price!,size:size!}));
const mandate: ExecutionMandate = {
  quantity:"500000", lotSize:"1000", referencePrice:"2", maximumLossBps:100, exchangeFeeBps:10,
  fixedCostUSDC:"20", outsidePrice:"1.982", outsideCapacity:"100000",
};
const shock = {removeBestLevel:true};

describe("SUI sale rehearsal", () => {
  it("finds the exact boundary and its nearest failing neighbor", () => {
    const a = analyzeExecution(book,mandate,shock);
    expect(a.target).toBe(990000000000n);
    expect(a.base.net).toBe(996882100000n);
    expect(a.exchangeOnly.net).toBe(988290700000n);
    expect(a.minimumPassingAllocation?.outside).toBe(sui(32000));
    expect(a.allocation(sui(31000)).margin).toBe(-37470000n);
    expect(a.allocation(sui(32000)).margin).toBe(16460000n);
    expect(a.minimumPrice).toEqual({outside:sui(80000),price:1949436250000n});
    expect(a.capacity).toBe(sui(467000));
    expect(a.lastExchangeCut).toBeNull();
    expect(a.lastCombinedCut).toBe(1517);
    for (const bps of [1517,1518]) {
      expect(analyzeExecution(book,mandate,{...shock,depthHaircutBps:bps}).best?.passes).toBe(bps === 1517);
    }
  });
  it("rejects an oversize outside allocation even when a smaller one passes", () => {
    const a = analyzeExecution(book,{...mandate,outsidePrice:"1.95"},shock);
    expect(a.bands).toEqual([{from:sui(78000),to:sui(81000)}]);
    expect(a.best?.outside).toBe(sui(80000));
    expect(a.allocation(sui(77000)).passes).toBe(false);
    expect(a.allocation(sui(82000)).passes).toBe(false);
    expect(a.allocation(sui(100000)).passes).toBe(false);
  });
  it("respects an exchange minimum without inventing continuous coverage", () => {
    const a = analyzeExecution([{price:"2",size:"2"}],{...mandate,quantity:"2",lotSize:"0.1",fixedCostUSDC:"0",outsideCapacity:"10",outsidePrice:"2"});
    expect(a.bands).toEqual([{from:0n,to:sui(1)},{from:sui(2),to:sui(2)}]);
    expect(a.allocation(1100000000n)).toMatchObject({reason:"minimum",complete:false,net:null,margin:null,unfilled:900000000n});
    expect(a.allocation(sui(2)).passes).toBe(true);
    expect(() => a.allocation(1n)).toThrow(/off step/);
    expect(() => a.allocation(sui(3))).toThrow(/cap/);
  });
  it("uses the aggregate best level, then front withdrawal, then per-level haircut", () => {
    const a = analyzeExecution([{price:"1.8",size:"4.1"},{price:"2",size:"10"},{price:"2.0",size:"20"},{price:"1.90",size:"2.1"}],mandate,
      {...shock,withdrawnSUI:"0.2",depthHaircutBps:5000});
    expect(a.levels.map(l=>l.original)).toEqual([sui(30),2100000000n,4100000000n]);
    expect(a.levels.map(l=>l.size)).toEqual([0n,900000000n,sui(2)]);
    expect(a.base.filled).toBe(36200000000n);
    expect(a.visible).toBe(2900000000n);
    expect(a.exchangeOnly).toMatchObject({reason:"depth",complete:false,net:null,margin:null});
    expect(a.best).toBeNull();
    expect(a.minimumPrice).toBeNull();
  });
  it("distinguishes missing size from price and a fully negotiated ticket", () => {
    const a = analyzeExecution([],{...mandate,outsideCapacity:"500000"});
    expect(a.minimumPassingAllocation?.outside).toBe(sui(500000));
    expect(a.lastCombinedCut).toBe(10000);
    expect(a.lastExchangeCut).toBeNull();
    expect(a.capacity).toBe(0n);
    const b = analyzeExecution(book,{...mandate,outsideCapacity:"0"},{depthHaircutBps:10000});
    expect(b.best).toBeNull();
    expect(b.base.passes).toBe(true);
    expect(b.visible).toBe(0n);
    expect(b.minimumPrice).toBeNull();
  });
  it("applies cash rounding only once, conservative on the floor and the target", () => {
    const a = analyzeExecution([{price:"0.0000019",size:"1"}],{
      ...mandate,quantity:"1",lotSize:"1",referencePrice:"0.0000011",maximumLossBps:0,fixedCostUSDC:"0",exchangeFeeBps:0,
    });
    expect(a.target).toBe(2n);
    expect(a.base.net).toBe(1n);
    expect(a.bands).toEqual([{from:sui(1),to:sui(1)}]);
    expect(a.capacity).toBe(0n);
    expect(saleUnits(-1234000n,6)).toBe("-1.234");
    expect(saleUnits(saleDecimal(".000000000001",12,"Price"),12)).toBe("0.000000000001");
  });
  it("does not iterate over a u64-sized allocation grid", () => {
    const max = "18446744073.709551615";
    const a = analyzeExecution([{price:"1",size:max}],{
      ...mandate,quantity:max,lotSize:"0.000000001",outsideCapacity:max,referencePrice:"1",maximumLossBps:0,
      fixedCostUSDC:"0",outsidePrice:"1",exchangeFeeBps:0,
    },{},{sizeStep:"0.000000001",minimum:"0.000000001"});
    expect(a.capacity).toBe(18446744073709551000n);
    expect(a.exchangeOnly.margin).toBe(-1n);
    expect(a.best?.passes).toBe(false);
  });
  it("validates every field before calculation", () => {
    for (const bad of [""," ","+-2","2.0000000000","1e4","1,0","0","-0.1","18446744073.709551616","Infinity"]) {
      expect(()=>analyzeExecution(book,{...mandate,quantity:bad})).toThrow();
    }
    for (const patch of [{lotSize:"0"},{lotSize:".01"},{exchangeFeeBps:10000},{maximumLossBps:-1},{outsidePrice:"0"},
      {fixedCostUSDC:"0.0000001"},{quantity:"501001"},{maximumLossBps:1.2}]) {
      expect(()=>analyzeExecution(book,{...mandate,...patch})).toThrow();
    }
    expect(()=>analyzeExecution(book,mandate,{depthHaircutBps:10001})).toThrow();
    expect(()=>analyzeExecution([{size:"1.01",price:"2"}],mandate)).toThrow();
    expect(()=>analyzeExecution(Array(201).fill(book[0]),mandate)).toThrow();
  });

  it("matches an independent per-unit sweep across random books, fee ties and sub-cent discontinuities", () => {
    // Independent oracle: one array item for each visible SUI. No bucket
    // inversion, cumulative sums, division helper or search code is shared.
    let seed = 359847;
    const rand = (max: number) => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)%max);
    const den = 10n**10n;
    for(let run=0;run<650;run++) {
      const scale = [1n, 100_000n, 999_999_999n][rand(3)]!;
      const px = () => BigInt(1+rand(2400))*scale;
      const q=1+rand(30), c=rand(34), min=1+rand(4), ref=px(), out=px();
      const bps=rand(9500), fee=rand(3200), fixed=BigInt(rand(3));
      const floor = (BigInt(q)*ref*BigInt(10000-bps)+den-1n)/den;
      const bids:Bid[] = [], units:bigint[] = [];
      for(let k=0;k<5;k++){
        const price=px(), size=rand(7)+1;
        units.push(...Array(size).fill(price));
        bids.push({price:saleUnits(price,12),size:String(size)});
      }
      units.sort((a,b)=>a>b?-1:a<b?1:0);
      const a=analyzeExecution(bids,{
        quantity:String(q),lotSize:"1",referencePrice:saleUnits(ref,12),maximumLossBps:bps,
        exchangeFeeBps:fee,fixedCostUSDC:saleUnits(fixed,6),outsidePrice:saleUnits(out,12),outsideCapacity:String(c),
      },{},{sizeStep:"1",minimum:String(min)});
      let capacity=0, required:bigint|null=null, best:bigint|null=null;
      const sum=(size:number)=>units.slice(0,size).reduce((a,b)=>a+b,0n)*BigInt(10000-fee);
      for(let i=min;i<=units.length;i++){
        if((sum(i)/den-fixed)*den>=BigInt(i)*ref*BigInt(10000-bps)) capacity=i;
      }
      expect(a.capacity,"capacity run "+run).toBe(sui(capacity));
      for(let x=0;x<=Math.min(q,c);x++){
        const split=a.allocation(sui(x));
        const possible=q-x<=units.length&&(q===x||q-x>=min);
        const net=possible?(sum(q-x)+BigInt(x)*out*10000n)/den-fixed:null;
        const passes=net!==null&&net>=floor;
        if(net!==null&&(best===null||net>best))best=net;
        if(possible&&x>0) {
          const num=(floor+fixed)*den-sum(q-x);
          const denom=BigInt(x)*10000n;
          const price=num<0n?0n:(num+denom-1n)/denom;
          if(required===null||price<required)required=price;
          expect(split.requiredQuote).toBe(price);
        }
        expect(split.net).toBe(net);
        expect(split.passes).toBe(passes);
        expect(a.bands.some(b=>sui(x)>=b.from&&sui(x)<=b.to)).toBe(passes);
      }
      expect(a.best?.net??null).toBe(best);
      expect(a.minimumPrice?.price??null).toBe(required);
    }
  });
});
