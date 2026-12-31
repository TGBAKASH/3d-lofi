import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { marginRate, supplierValue, type MarginPool, type MarginPortfolio } from "@citadel/liquidity/margin";
import { stale } from "@citadel/liquidity/model";
import { short, uint, units } from "@citadel/liquidity/money";
import { observed, type PublicSample } from "@citadel/liquidity/yield";
import { key, marginPoolOptions, path, privateRead, request, useAccount, validId } from "./api";
import { checkedMarginPool } from "./lendingMonitoring";
import { useGuardian } from "./monitor";
import { SupplyTimeline } from "./SupplyTimeline";
import { SupplierConcentration } from "./SupplierConcentration";
import { LendingPrices } from "./LendingPrices";
import { MarginAccounts } from "./MarginAccounts";
import { ReserveComparison } from "./ReserveComparison";
import { CopyId, Explore, Facts, fmt, Heading, Load, Metric, Note, Panel, pct, SourceLine, TokenBadge, useNow, Warnings, when } from "./ui";
import "./lending.css";

const rate=(raw:string)=>pct(units(raw,7),3);
const quantity=(p:MarginPool,raw:string,dp=3)=>fmt(units(raw,p.asset.decimals),dp);
const amount=(p:MarginPool,raw:string)=>quantity(p,raw,p.asset.decimals)+" "+p.asset.symbol;
const destination=(id:string)=>path("lending/"+id);

function Supplies() {
  const {owner,watching}=useAccount();
  const now=useNow();
  const q=useQuery({...privateRead,queryKey:[key,"margin-supply",owner],enabled:!!owner,
    queryFn:async({signal})=>{
      const result=await request<MarginPortfolio>("margin-supply",signal,{owner,network:"mainnet"});
      if(result.owner!==owner || result.network!=="mainnet")throw Error("Supply account mismatch.");
      const seen=new Set<string>();
      const items=result.items.map(item=>{
        const pool=checkedMarginPool(item.pool), label=pool.id+item.cap;
        if(!validId(item.cap) || seen.has(label) || pool.source.checkpoint!==result.source.checkpoint)
          throw Error("Inconsistent supplier records.");
        seen.add(label);
        return supplierValue(pool,item.cap,item.shares);
      });
      return {...result,items};
    }});
  const data=q.data;
  if(!owner)return <Panel title="Your supply"><p>Connect a Mainnet wallet or inspect a public address to see balances held through DeepBook supplier capabilities.</p>
    <a className="gl-link" href={path("portfolio")}>Inspect a Sui address <ArrowUpRight size={14}/></a></Panel>;
  return <><Panel title={watching?"Watched supply":"Your supply"} action={<small>{short(owner)}</small>}>
    <Load name="supplier balances" query={q}/>
    {data&&<>
      <Warnings items={data.warnings}/>
      {!data.items.length&&<p>{data.partial?"No supply was verified in the available records.":"No active DeepBook supply found for this address."}</p>}
      {data.items.map(({pool:p,cap,shares,amount:balance,withdrawalRoom,storedAmount})=>
        <div key={p.id+cap} className="gl-supply">
          <div className="gl-row"><a className="gl-link" href={destination(p.id)}><TokenBadge token={p.asset}/>{p.asset.symbol} pool <ChevronRight size={14}/></a>
            <span>Supplier cap <Explore network="mainnet" id={cap}/></span></div>
          <Facts items={[
            ["Balance incl. accrued interest",amount(p,balance)],["Raw shares",fmt(shares,0)],
            ["Raw units per share",units(p.metrics.supplyRatio,9)],
            ["Accrued since pool update",amount(p,String(BigInt(balance)-BigInt(storedAmount)))],
            ["Supply APR",rate(p.metrics.supplyApr)],
            ["Withdrawal upper bound",stale(data.source,now)?"Refresh required":amount(p,withdrawalRoom)],
          ]}/>
          <small>Last pool update {when(p.updatedAt,true)}. The withdrawal limit is shared across all suppliers.</small>
        </div>)}
      {data.items.length>0&&<small>Accrual covers only the time since the pool last updated. Earlier deposits, withdrawals and interest are already reflected in the balance. Lifetime profit is unknown.</small>}
      <SourceLine source={data.source}/>
    </>}
  </Panel><SupplyTimeline key={owner} owner={owner} data={q.isError?undefined:data}/></>;
}

function RateStudy({pool:p}:{pool:MarginPool}) {
  const [chosen,set]=useState<number>();
  const now=Number(p.metrics.utilization)/10_000_000;
  const value=chosen??now, raw=String(Math.round(value*10_000_000));
  const quote=chosen===undefined?p.metrics:marginRate(p.curve,raw);
  const kink=Number(p.curve.optimal)/10_000_000;
  const cap=Number(p.maxUtilization)/10_000_000;
  const points=[...new Set([...Array.from({length:101},(_,i)=>i),kink,value])].sort((a,b)=>a-b);
  const curve=points.map(x=>({x,...marginRate(p.curve,String(Math.round(x*10_000_000)))}));
  const top=Math.max(Number(curve.at(-1)!.borrowApr),1);
  const x=(u:number)=>25+u*3.54, y=(n:string)=>143-Number(n)/top*120;
  const line=(field:"borrowApr"|"supplyApr")=>curve.map(row=>x(row.x)+","+y(row[field])).join(" ");
  return <Panel title="Rate sensitivity" action={<button className="gl-link" disabled={chosen===undefined} onClick={()=>set(undefined)}>Reset to pool</button>}>
    <div className="gl-row"><span className="gl-eyebrow">{chosen===undefined?"Observed utilization":"Hypothetical utilization"}</span><strong>{pct(value,3)}</strong></div>
    <div className="gl-rate-chart">
      <svg viewBox="0 0 406 174" role="img" aria-label={"Annual rates rise with utilization. Slope changes at "+pct(kink)+". Borrow APR reaches "+rate(curve.at(-1)!.borrowApr)+" at full use."}>
        <rect x={x(cap)} y="23" width={x(100)-x(cap)} height="120" fill="#f3c57814"/>
        {[23,63,103,143].map(v=><path d={"M25 "+v+" H379"} key={v} stroke="var(--line)"/>)}
        <path d={"M"+x(kink)+" 23V143"} stroke="var(--muted)" strokeDasharray="3 4"/>
        <text x={x(kink)-5} y="16" textAnchor="end">Slope change {pct(kink)}</text>
        <text x="25" y="16">{rate(curve.at(-1)!.borrowApr)}</text>
        <polyline points={line("borrowApr")} fill="none" stroke="var(--ice)" strokeWidth="2.5"/>
        <polyline points={line("supplyApr")} fill="none" stroke="var(--teal)" strokeWidth="2.5"/>
        <path d={"M"+x(value)+" 23V143"} stroke="var(--text)" strokeDasharray="2 3"/>
        <circle cx={x(value)} cy={y(quote.borrowApr)} r="4" fill="var(--ice)" stroke="var(--bg)"/>
        {!p.metrics.impaired&&<circle cx={x(value)} cy={y(quote.supplyApr)} r="4" fill="var(--teal)" stroke="var(--bg)"/>}
        {[0,25,50,75,100].map(n=><text key={n} x={x(n)} y="163" textAnchor="middle">{n}%</text>)}
      </svg>
      <input aria-label="Scenario utilization" aria-valuetext={pct(value,3)} type="range" min="0" max="100" step=".1" value={value} onChange={e=>set(e.target.valueAsNumber)}/>
    </div>
    <div className="gl-row"><span data-tone="good">Supply APR <strong>{rate(quote.supplyApr)}</strong></span>
      <span data-tone="info">Borrow APR <strong>{rate(quote.borrowApr)}</strong></span></div>
    {value>=cap&&<Note tone="warn">This reaches the borrowing limit. The part of the curve above {pct(cap)} shows rate sensitivity only.</Note>}
    <p>At {pct(kink)} utilization the borrowing rate changes slope. As demand rises, less cash may remain for withdrawals. Rates can change before interest settles.</p>
  </Panel>;
}

function History({pool:p}:{pool:MarginPool}) {
  const q=useQuery({queryKey:[key,"margin-history",p.id,p.clock],retry:false,gcTime:0,
    queryFn:async({signal})=>{
      const {samples}=await request<{samples:PublicSample[]}>("margin-history?id="+p.id,signal);
      return samples.filter(row=>row.key==="mainnet:deepbook:"+p.id&&row.values.asset===p.asset.type&&observed(row)<=p.clock)
        .map(row=>({at:observed(row),use:uint(row.values.utilization),debt:uint(row.values.borrow)}));
    }});
  const first=q.data?.[0];
  const latest=q.data?.at(-1);
  return <Panel title="Observed demand" action={<small>Past 7 days</small>}>
    <Load name="pool history" query={q}/>
    {first&&latest&&latest.at>first.at?<><Facts items={[
      ["Utilization",rate(first.use)+" → "+rate(latest.use)],
      ["Borrowed",quantity(p,first.debt)+" → "+amount(p,latest.debt)],
      ["First sample",when(first.at)],["Latest sample",when(latest.at)],
    ]}/><small>{q.data?.length} local observations. Gaps between visits are unmeasured.</small></>:
      !q.isFetching&&!q.isError&&<p>More observations are needed to compare borrowing. The service saves at most one public sample every five minutes while markets are viewed.</p>}
  </Panel>;
}

function Details({pool:p}:{pool:MarginPool}) {
  const m=p.metrics, expired=stale(p.source,useNow());
  return <>
    <Heading title={p.asset.symbol+" lending pool"} description="DeepBook Margin · Mainnet" back={<a href={path("lending")}>← All lending markets</a>}>
      <Explore id={p.id} network="mainnet">Pool object</Explore>
    </Heading>
    <SourceLine source={p.source}/>
    {expired&&<Note tone="warn">This observation has expired. Refresh before evaluating current withdrawal limits.</Note>}
    {m.impaired?<Note tone="bad">Debt exceeds recorded supply. Suppliers may have suffered a loss.</Note>:
      m.aboveOptimal&&<Note tone="warn">Utilization is above the rate curve’s slope change. Borrowing costs rise more quickly and withdrawals may be constrained.</Note>}
    <div className="gl-metrics">
      <Metric label="Supply APR" value={rate(m.supplyApr)} note="After protocol spread" tone="good"/>
      <Metric label="Borrow APR" value={rate(m.borrowApr)} note="Variable annual rate"/>
      <Metric label="Utilization" value={rate(m.utilization)} note={"Borrow limit "+rate(p.maxUtilization)}/>
      <Metric label="Withdrawal upper bound" value={expired?"Stale":quantity(p,m.withdrawalRoom)} note={p.asset.symbol+" · shared across suppliers"}/>
    </div>
    <div className="gl-grid">
      <RateStudy key={p.id} pool={p}/>
      <Panel title="Pool accounting">
        <Facts items={[
          ["Supplied incl. accrual",amount(p,m.accruedSupply)],["Borrowed incl. accrual",amount(p,m.accruedBorrow)],
          ["Vault cash",amount(p,p.cash)],["Withdrawal allowance",expired?"Refresh required":m.withdrawalLimit!==undefined?amount(p,m.withdrawalLimit):"No rate limit"],
          ["Supply cap",amount(p,p.supplyCap)],["Protocol spread",rate(p.curve.spread)],
          ["Minimum borrow",amount(p,p.minBorrow)],["Last interest update",when(p.updatedAt,true)],
        ]}/>
        <small>APR and utilization use stored balances. Accrued amounts include estimated interest through the chain clock. The smaller of vault cash and remaining rate allowance limits withdrawals. Neither is reserved for you.</small>
        <CopyId text={p.asset.type}/>
      </Panel>
      <History pool={p}/>
      <SupplierConcentration key={p.id} pool={p}/>
      <LendingPrices key={"prices:"+p.id} pool={p}/>
      <Panel title="What can change">
        <p>Supplier returns depend on borrower demand. Unrecovered debt can reduce share value. Token prices can fall even when the balance increases.</p>
        <p>Borrower health depends on the pair’s oracle and liquidation rules. Liquidation can be permissionless and happen without a grace period.</p>
        <small>Individual borrower health requires a separate margin account check.</small>
      </Panel>
    </div>
    <ReserveComparison pools={[p]}/>
  </>;
}

export default function Lending({id}:{id?:string}) {
  const now=useNow();
  const {lendingWatch}=useGuardian();
  const q=useQuery({...marginPoolOptions,refetchInterval:lendingWatch.items.length?false:marginPoolOptions.refetchInterval});
  const rows=q.isSuccess?q.data.items:undefined, pool=rows?.find(p=>p.id===id);
  return <>
    {!id&&<Heading title="Lending" description="Compare variable rates, borrowing demand and withdrawal limits on Sui Mainnet."><span className="gl-tag">Read only</span></Heading>}
    <Load name="DeepBook markets" query={q.isError?{...q,data:undefined}:q}/>
    <Warnings items={q.data?.warnings??[]}/>
    {id?pool?<Details pool={pool}/>:rows&&<Panel title="Pool unavailable"><a href={path("lending")}>Return to lending markets</a></Panel>:<>
      {rows&&<Panel title="DeepBook Margin" action={<SourceLine source={rows[0]?.source}/>}>
        <div className="gl-credit-list">
          <div className="gl-credit-labels"><span>Asset</span><span>Supplied</span><span>Borrowed</span><span>Utilization</span><span>Supply APR</span><span>Borrow APR</span><span/></div>
          {rows.map(p=><a key={p.id} href={destination(p.id)} aria-label={"Inspect "+p.asset.symbol+" lending pool"}>
            <strong><TokenBadge token={p.asset}/>{p.asset.symbol}</strong>
            <span data-title="Supplied">{quantity(p,p.metrics.accruedSupply)}</span>
            <span data-title="Borrowed">{quantity(p,p.metrics.accruedBorrow)}</span>
            <span data-title="Utilization" data-tone={p.metrics.aboveOptimal?"warn":undefined}>{rate(p.metrics.utilization)}
              <i><i style={{width:units(p.metrics.utilization,7)+"%"}}/></i></span>
            <span data-title="Supply APR" data-tone="good">{rate(p.metrics.supplyApr)}</span>
            <span data-title="Borrow APR">{rate(p.metrics.borrowApr)}</span>
            <ChevronRight size={15}/>
          </a>)}
        </div>
        {rows.some(p=>stale(p.source,now))&&<Note tone="warn">These market observations have expired. Refresh for current rates.</Note>}
        <small>Balances include accrued interest in each asset’s own units. Supply APR excludes incentives and already deducts the protocol spread. Select an asset to explore its rate curve and available cash.</small>
      </Panel>}
      {rows&&<ReserveComparison pools={rows}/>}
      <Supplies/>
      <MarginAccounts/>
      <Panel title="Lending operations">
        <p>Supply, withdrawal, borrowing and repayment are disabled for both markets. Glacier can read public balances and estimate risk. It cannot open, adjust or close a loan.</p>
      </Panel>
    </>}
  </>;
}
