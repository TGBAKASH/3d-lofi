import { useState } from "react";
import { ArrowLeft, ArrowRight, Eye, RotateCw, Wallet } from "lucide-react";
import { names, stale, type Position, type Vault } from "@citadel/liquidity/model";
import { D, pairName, percent, short, totalUsd, units } from "@citadel/liquidity/money";
import { path, poolPath, positionPath, useAccount, useActivity, usePositions, useVaults, validId } from "./api";
import { ActivityList, Assets, CopyId, Explore, Facts, fee, fmt, Heading, Load, Metric, Note, Pair, Panel, pct, SourceLine, Switch, tLabel, usd, useNow, Warnings, when } from "./ui";
import { Allocation, Plot, RangeGauge } from "./Charts";
import { useObservations } from "./snapshots";
import { Exit } from "./Exit";
import { PositionYield } from "./Yield";
import { PositionRisk } from "./Guardian";
import { FeeCollectionPreview } from "./FeeCollectionPreview";

export type WalletData=ReturnType<typeof usePositions>;
export function Watch({compact=false}:{compact?:boolean}) {
  const {owner,connected,watching,inspect,network}=useAccount();
  const [value,set]=useState("");
  const [error,show]=useState(false);
  return <Panel className="gl-watch" title={<span className="gl-flex">{watching?<Eye size={17}/>:<Wallet size={17}/>}{owner?(watching?"Public address · watch only":"Connected account"):"Inspect a Sui address"}</span>}
    action={<span className="gl-tag">{tLabel(network)}</span>}>
    {owner&&<div className="gl-row"><CopyId text={owner}/>
      {watching&&<button className="gl-link" onClick={()=>inspect()}>{connected?"Return to connected wallet":"Stop watching"}</button>}</div>}
    {(!owner||!compact)&&<>
      <p>{owner?"Inspect another address without changing the connected account.":"Connect a wallet above or inspect a public address. Only the selected network is queried."}</p>
      <form className="gl-row" onSubmit={e=>{
        e.preventDefault();const id=validId(value.trim());
        if(!id){show(true);return;}
        inspect(id===connected?undefined:id);set("");show(false);
      }}><input aria-label="Public Sui address" className="gl-address" spellCheck={false} autoComplete="off" required maxLength={68}
        placeholder="0x… 64 hexadecimal digits" value={value} aria-invalid={error} onChange={e=>{set(e.target.value);show(false);}}/>
        <button className="gl-button gl-primary" type="submit"><Eye size={16}/>View positions</button>
      </form>
      {error&&<Note tone="bad">Use a nonzero Sui address with 0x followed by 64 hexadecimal digits.</Note>}
      <small>Reading an address shares it with the local API and Sui data providers. No signature is needed.</small>
    </>}
  </Panel>;
}
export function WalletStatus({data}:{data:WalletData}) {
  const {owner}=useAccount();
  const now=useNow();
  if(!owner)return null;
  const old=data.positions.some(p=>stale(p.source,now)||stale(p.pool.source,now)||p.holdings.some(h=>h.token.mark&&stale(h.token.mark,now)));
  return <>{data.reports.map(r=><div className="gl-load" key={r.section}>
    <Load query={r} name={r.section==="vaults"?"Vault shares":names[r.section]+" positions"}/>
    <Warnings items={r.data?.warnings??[]}/>
  </div>)}
  {data.lookup&&<Load query={data.lookup} name="direct position"/>}
  <Warnings items={[data.partial&&"Coverage is incomplete. Totals include only positions that could be read.",
    !!data.unpriced&&data.unpriced+" positions without complete USD marks are excluded from totals.",
    old&&"Position data or prices are stale. Refresh before using these estimates."]}/>
  {!data.positions.length&&!data.loading&&!data.failed&&<Note>{data.partial?"No verified positions in the responding sources.":"No supported positions found for this address."} Staked, wrapped and externally managed NFTs outside the verified registry are excluded.</Note>}</>;
}
export function PortfolioSummary({data}:{data:WalletData}) {
  const all=data.positions.length;
  const unpriced=data.unpriced||data.partial||data.loading;
  return <div className="gl-metrics">
    <Metric label={unpriced?"Priced subtotal":"Estimated LP value"} value={usd(data.value)} note={data.priced+" of "+all+" priced · principal"}/>
    <Metric label="In range" value={all?data.active+" / "+all:"—"} note={all?data.inactive+" outside or inactive":"CLMM and managed"}/>
    <Metric label="Unclaimed fees" value={usd(data.feeValue)} note={data.partialFees?"Partial · direct only":"Direct positions"}/>
    <Metric label="Pending incentives" value={usd(data.rewardValue)} note={data.partialRewards?"Partial · direct only":"Direct positions"}/>
  </div>;
}
export function PositionList({data}:{data:WalletData}) {
  return <Panel title="Liquidity positions" action={<span className="gl-tag">{data.positions.length} verified</span>}>
    <div className="gl-scroll"><table className="gl-table"><thead><tr><th>Pool / product</th><th>Exposure</th><th>Value</th><th>Share</th><th>State</th><th>Position</th></tr></thead>
    <tbody>{data.positions.map(p=><tr key={p.id}><td><Pair p={p.pool} link={p.network==="mainnet"} sub={names[p.protocol]+(p.kind==="vault"?" · Managed shares":" · Direct NFT")}/></td>
      <td>{p.holdings.map(h=><small key={h.token.type}>{fmt(h.units,6)} {h.token.symbol}</small>)}</td>
      <td>{usd(p.value)}</td><td>{pct(data.concentrations.find(s=>s.id===p.id)?.pct,1)}</td>
      <td><span data-tone={p.range.active&&!p.pool.paused?"good":"warn"}>{p.pool.paused?"Paused":p.range.active?"In range":p.range.liquidity==="0"?"Empty":"Out of range"}</span></td>
      <td><a className="gl-link" href={positionPath(p)} title={p.id}>{short(p.id)} <ArrowRight size={14}/></a></td>
    </tr>)}</tbody></table></div>
    <small>Position share uses priced LP principal. Managed values cover the deployed share of the underlying position. Dollar values use estimated Aftermath marks.</small>
  </Panel>;
}
export function WalletAllocation({data}:{data:WalletData}) {
  const [group,set]=useState<"byToken"|"byPool"|"byProtocol">("byToken");
  return <Panel title="Allocation" action={<Switch label="Allocation" items={[["byToken","Token"],["byProtocol","Protocol"],["byPool","Pool"]] as const} value={group} onChange={set}/>}>
    <Allocation items={data[group].map(x=>({...x,label:group==="byProtocol"?names[x.id as "cetus"|"turbos"]:group==="byPool"?x.label+" · "+short(x.id):x.label}))}/>
  </Panel>;
}
function Timeline({data,p}:{data:WalletData;p?:Position}) {
  const record=useObservations(data.positions,!data.loading&&!data.partial&&data.positions.length>0);
  const [field,change]=useState<"value"|"fees"|"rewards"|"active">("value");
  const rows=record.rows.map(row=>({at:row.at,data:p?row.positions.find(s=>s.id===p.id):row})).filter(r=>r.data);
  const values=rows.map(({data:r})=>field==="active"?typeof r?.active==="boolean"?r.active?"1":"0":String(r?.active):r?.[field]);
  return <Panel title={p?"Position history":"Wallet history"} action={record.enabled||record.issue?
    <button className="gl-link" onClick={record.forget}>Clear and stop</button>:<button className="gl-button" onClick={record.enable}>Save on device</button>}>
    <Warnings items={[record.issue]}/>
    {record.enabled&&<><Switch label="Saved metric" items={[["value","Value"],["fees","Fees"],["rewards","Incentives"],["active","In range"]] as const} value={field} onChange={change}/>
      {rows.length?<><Plot label="Observed wallet history" series={[{label:field,values}]}
        format={v=>field==="active"?v??"—":usd(v,true)} steps={rows.map(r=>r.at)} labels={rows.map(r=>when(r.at))}/>
        <small>{rows.length} observations since {when(rows[0]!.at)}. {field==="active"&&p?"1 means active and 0 means inactive. ":""}Fees and incentives are unpaid balances at observation time. Changes can include claims, transfers or valuation changes.</small>
      </>:<small>No complete, fresh observations saved yet.</small>}
    </>}
    <small>Optional local history stores this address, position IDs, balances in USD, pool prices and range states for up to 120 days. Records one sample per 15 minutes while viewing fresh data. Clearing removes the whole wallet history for this network.</small>
  </Panel>;
}
function PositionActivity({p}:{p:Position}) {
  const query=useActivity(p);
  return <Panel title={p.kind==="vault"?"Wrapped position activity":"Position activity"}>
    <Load name="position activity" query={query}/>
    {p.kind==="vault"&&<small>These events concern the managed position. They cannot establish individual deposits or withdrawals.</small>}
    {query.data&&<><ActivityList items={query.data.activity} pool={p.pool}/><SourceLine source={query.data.source}/></>}
  </Panel>;
}
function PositionView({p,data}:{p:Position;data:WalletData}) {
  const pool=p.pool;
  const managed=p.kind==="vault";
  const {watching}=useAccount();
  const price=new D(pool.price);
  const distance=(v:string)=>pct(new D(v).div(price).minus(1).mul(100));
  const pctPosition=data.concentrations.find(s=>s.id===p.id)?.pct;
  return <>
    <Heading title={pairName(pool)} description={names[p.protocol]+" · "+(managed?"Managed vault shares":"Direct liquidity NFT")+" · "+(watching?"Watch only":"Connected owner")}
      back={<a href={path("portfolio")}><ArrowLeft size={14}/> Portfolio</a>}>
      {p.network==="mainnet"&&<a className="gl-button" href={poolPath(pool)}>Inspect pool <ArrowRight size={15}/></a>}
      {p.network==="mainnet"&&p.range.liquidity!=="0"&&<a className="gl-button gl-primary" href={positionPath(p,"simulator")}>Simulate position</a>}
    </Heading>
    <WalletStatus data={data}/>
    <Warnings items={[...p.warnings,...pool.warnings,...p.vault?.warnings??[]]}/>
    <div className="gl-metrics"><Metric label="Estimated principal" value={usd(p.value)} note={pct(pctPosition)+" of priced LP value"}/>
      <Metric label="Liquidity units" value={fmt(p.range.liquidity,0)} note={managed?"Pro rata share":"On-chain position"}/>
      <Metric label="Unclaimed fees" value={usd(totalUsd(p.fees??[]))} note={managed?"Vault managed":"Excluded from principal"}/>
      <Metric label="Incentives" value={usd(totalUsd(p.incentives??[]))} note={managed?"Vault managed":"Excluded from principal"}/></div>
    <div className="gl-grid">
      <Panel title="Composition"><Assets items={p.holdings}/>
        {p.shares&&p.vault&&<Facts items={[["Share tokens",p.shares.units],["Share of supply",pct(percent(p.shares.raw,p.vault.supply),5)],
          ["Wrapped NFT",<Explore id={p.vault.wrapped} network={p.network}/>]]}/>}
        <SourceLine source={pool.a.mark??pool.b.mark}/>
        <details><summary>Exact principal amounts and coin types</summary>{p.holdings.map(h=><div key={h.token.type}>
          <CopyId text={h.token.type}/><small>{h.raw} raw · {h.token.decimals} decimals · {h.units} {h.token.symbol}</small>
        </div>)}</details>
      </Panel>
      <Panel title="Active range"><RangeGauge p={pool} range={p.range}/>
        <Facts items={[["Move to lower boundary",distance(p.range.min)],["Move to upper boundary",distance(p.range.max)]]}/>
        {!p.range.active&&p.range.liquidity!=="0"&&<Note tone="warn">Outside the active range, the position holds only {pool.tick<p.range.lower?pool.a.symbol:pool.b.symbol}. Normal trading fees stop accruing.</Note>}
      </Panel>
      <Panel title="Accrued balances">
        {managed?<p>The vault controls harvests and reinvestment. Unpaid manager fees and rewards cannot be treated as claimable by an individual shareholder.</p>:<>
          <h3>Trading fees</h3><Assets items={p.fees}/>
          <h3>Pending incentives</h3><Assets items={p.incentives} empty={p.incentives?"No configured incentives.":"Pending rewards could not be verified."}/>
          <SourceLine source={p.accrualSource}/>
        </>}
      </Panel>
      <Panel title="Ownership and sources"><Facts items={[
        ["Address",<Explore kind="account" id={p.owner} network={p.network}/>],[managed?"Vault":"Position NFT",<Explore id={p.id} network={p.network}/>],
        ["Pool",<Explore id={pool.id} network={p.network}/>],["Last object change",p.lastTx?<Explore kind="tx" id={p.lastTx} network={p.network}>{when(p.lastMutation,true)}</Explore>:undefined],
        ["Fee tier",fee(pool)]
      ]}/><SourceLine source={p.source}/><SourceLine source={pool.source}/><CopyId text={p.id}/></Panel>
    </div>
    <FeeCollectionPreview p={p}/>
    <PositionYield position={p}/>
    <PositionRisk position={p} share={data.partial||data.unpriced||data.loading?undefined:pctPosition}/>
    <Timeline data={data} p={p}/>
    <Exit pool={pool} holdings={p.holdings}/>
    <PositionActivity p={p}/>
  </>;
}
function DirectLookup() {
  const [value,set]=useState("");
  const [error,warn]=useState(false);
  return <Panel title="Find a direct position">
    <p>Look up one NFT outside the loaded pages. Glacier checks the selected address, network and underlying pool.</p>
    <form className="gl-fields" onSubmit={e=>{
      e.preventDefault();
      const id=validId(value.trim());
      if(!id){warn(true);return;}
      location.hash=path("position/"+id);
    }}>
      <label className="gl-field"><span>Position NFT ID</span><input value={value} maxLength={66} placeholder="0x…" autoComplete="off"
        onChange={e=>{set(e.target.value);warn(false);}}/></label>
      <button className="gl-button" type="submit">Look up NFT</button>
    </form>
    {error&&<Note tone="warn">Enter a full Sui object ID.</Note>}
  </Panel>;
}
export function Portfolio({id}:{id?:string}) {
  const account=useAccount(),data=usePositions(true,false,id);
  const p=data.positions.find(x=>x.id===id);
  if(p)return <PositionView key={p.id} p={p} data={data}/>;
  return <>
    <Heading title={id?"Position lookup":"Portfolio"} description="Direct liquidity positions and managed vault shares, verified for one address.">
      {account.owner&&<button className="gl-button" disabled={data.reports.some(r=>r.isFetching)} onClick={()=>data.reports.forEach(r=>void r.refetch())}><RotateCw size={14}/>Refresh</button>}
    </Heading>
    <Watch/>
    {!id&&account.network==="mainnet"&&<a className="gl-link" href={path("lending")}>View DeepBook supply balances separately <ArrowRight size={14}/></a>}
    <WalletStatus data={data}/>
    {account.owner&&data.partial&&!data.loading&&<DirectLookup/>}
    {id&&<><a href={path("portfolio")} className="gl-link"><ArrowLeft size={14}/>All positions</a>
      {!data.loading&&account.owner&&<Note tone="warn">This position could not be verified for the selected address and network.</Note>}</>}
    {!id&&!!data.positions.length&&<>
      <PortfolioSummary data={data}/>
      <PositionList data={data}/>
      <div className="gl-grid">
        <WalletAllocation data={data}/>
        <Panel title="Unclaimed balances">
          <h3>Trading fees</h3><Assets items={data.fees}/>
          <h3>Token incentives</h3><Assets items={data.rewards}/>
          <small>Direct NFTs only. Turbos amounts use stored counters and can exclude unsettled growth.</small>
        </Panel>
      </div>
      <Timeline data={data}/>
    </>}
    {!id&&!account.owner&&<div className="gl-grid"><Panel title="Direct positions">
      <p>Read supported Cetus {account.network==="mainnet"?"and Turbos ":""}NFTs, their token amounts, active ranges and unclaimed balances.</p>
      {account.network==="mainnet"&&<a className="gl-link" href={path("pools")}>Explore pools <ArrowRight size={14}/></a>}</Panel>
      <Panel title="Managed positions"><p>Cetus vaults on Mainnet use share tokens. Glacier verifies the wrapped position and calculates your share of deployed assets.</p>
      {account.network==="mainnet"&&<a className="gl-link" href={path("vaults")}>Browse vaults <ArrowRight size={14}/></a>}</Panel></div>}
  </>;
}
export function VaultCard({v,held}:{v:Vault;held?:Position}) {
  const value=totalUsd(v.underlying);
  return <Panel title={<Pair p={v.pool} sub={"Cetus vault · "+short(v.id)}/>} action={<span className="gl-tag" data-tone={v.paused||v.rebalancing?"warn":"info"}>{v.paused?"Paused":v.rebalancing?"Check strategy status":"Managed"}</span>}>
    <Warnings items={[...v.warnings,...v.pool.warnings]}/>
    <div className="gl-metrics"><Metric label="Deployed value" value={usd(value,true)} note="Estimated USD"/>
      <Metric label="Share supply" value={fmt(units(v.supply,v.share.decimals),3)} note={"Vault fee "+pct(new D(v.feeBps).div(100))}/></div>
    <RangeGauge p={v.pool} range={v.range}/>
    <details><summary>Underlying assets and identifiers</summary>
      <Assets items={v.underlying}/><CopyId text={v.share.type}/>
      <Facts items={[["Vault",<Explore id={v.id} network="mainnet"/>],["Wrapped position",<Explore id={v.wrapped} network="mainnet"/>],
        ["Liquidity units",v.range.liquidity]]}/>
    </details>
    {held&&<a className="gl-link" href={positionPath(held)}>View {held.shares?.units} shares <ArrowRight size={15}/></a>}
    <a className="gl-link" href={poolPath(v.pool,"yield")}>Underlying pool yield <ArrowRight size={14}/></a>
    <SourceLine source={v.source}/>
  </Panel>;
}
export function Vaults() {
  const query=useVaults(),data=usePositions();
  return <>
    <Heading title="Vaults" description="Cetus strategies that manage a concentrated liquidity position on behalf of shareholders.">
      <a className="gl-button" href={path("portfolio")}>My positions <ArrowRight size={14}/></a>
    </Heading>
    <Note>Share estimates cover deployed assets only. Managers may rebalance or reinvest. Pending harvests, buffers and withdrawal costs may affect redemption. Deposit and withdrawal are unavailable in Glacier.</Note>
    <Load name="Cetus vault registry" query={query}/><Warnings items={query.data?.warnings??[]}/>
    {query.data&&!query.data.items.length&&<Note>No verified managed vaults in the current registry.</Note>}
    <div className="gl-grid">{query.data?.items.map(v=><VaultCard v={v} held={data.positions.find(p=>p.kind==="vault"&&p.id===v.id)} key={v.id}/>)}</div>
  </>;
}
