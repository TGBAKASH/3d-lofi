import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DAppKitProvider, createDAppKit, useWalletConnection } from "@mysten/dapp-kit-react";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, ArrowRight, ArrowUpRight, Boxes, ChartNoAxesCombined, ChevronDown, Compass, LayoutDashboard, Menu, RefreshCw, Settings2, Vault, Wallet, X, type LucideIcon } from "lucide-react";
import { type Network } from "@citadel/liquidity/model";
import { D, short, sum } from "@citadel/liquidity/money";
import { WalletButton } from "../components/WalletButton";
import { networkAccount } from "../lib/addresses";
import { dAppKit } from "../lib/sui";
import { useCitadel } from "../lib/store";
import { AccountContext, key, path, request, useAccount, usePools, usePositions, validId } from "./api";
import { Facts, Heading, Load, Note, Panel, SourceLine, Time, tLabel, usd } from "./ui";
import { Pools, TopPools } from "./Pools";
import { Portfolio, PortfolioSummary, Vaults, WalletAllocation, WalletStatus, Watch } from "./Portfolio";
import { PoolDetail } from "./PoolDetail";
import { YieldPage } from "./Yield";
import { ChartPie, Landmark, SlidersHorizontal, Shield } from "lucide-react";
import { Guardian, Preferences, AlertList, LendingStatus, MarginStatus } from "./Guardian";
import { GuardianProvider, useGuardian } from "./monitor";
const Simulator=lazy(()=>import("./Simulator"));
const Lending=lazy(()=>import("./Lending"));
import "./glacier.css";

const mainnetKit=createDAppKit({
  networks:["mainnet"],defaultNetwork:"mainnet",autoConnect:false,storage:null,slushWalletConfig:null,
  createClient:network=>new SuiGrpcClient({network,baseUrl:"https://fullnode.mainnet.sui.io:443"})
});
const nav: [string,string,LucideIcon][]=[
  ["overview","Overview",LayoutDashboard],["pools","Explore pools",Compass],["portfolio","Portfolio",Wallet],
  ["vaults","Vaults",Vault],["yield","Yield intelligence",ChartPie],["simulator","Simulator",SlidersHorizontal],
  ["guardian","Liquidity Guardian",Shield],["lending","Lending",Landmark],["settings","Settings",Settings2]
];
function Brand() {
  return <a href={path()} aria-label="Glacier overview" className="gl-brand">
    <svg viewBox="0 0 46 42" width="39" height="36" aria-hidden="true">
      <path fill="#bcf1ff" d="M23 1 3 34l15-12Z"/><path fill="#6ac4ff" d="M23 1 18 22l15-9Z"/>
      <path fill="#469de2" d="M3 34 18 22l13 18Z"/><path fill="#98dcff" d="M18 22 43 17 31 40Z"/>
      <path fill="#397bc4" d="M18 22 31 40 29 27Z"/><path fill="#e0faff" d="M18 22 43 17 29 27Z"/>
    </svg><span>GLACIER</span></a>;
}
function Sidebar({current,close}:{current:string;close?:()=>void}) {
  const open=useGuardian().alerts.filter(r=>!r.ended&&!r.reviewed).length;
  const active=current==="pool"?"pools":current==="position"?"portfolio":current;
  return <div className="gl-sidebar">
    <div className="gl-row"><Brand/>{close&&<button aria-label="Close navigation" onClick={close}><X size={18}/></button>}</div>
    <nav aria-label="Glacier workspace">
      <span className="gl-eyebrow">Workspace</span>
      {nav.map(([page,label,Icon])=><a href={path(page)} key={page} aria-current={active===page?"page":undefined} onClick={close}><Icon size={18} strokeWidth={1.7}/>{label}
        {page==="guardian"&&open>0&&<span className="gl-alert-count">{open}</span>}</a>)}
      <span className="gl-eyebrow">Citadel</span>
      <a href="#risk" onClick={close}><ChartNoAxesCombined size={18}/>Execution desk<ArrowUpRight size={14}/></a>
      <a href="#ops/gate" onClick={close}><Activity size={18}/>Operations<ArrowUpRight size={14}/></a>
      <a href="#home" onClick={close}><Boxes size={18}/>All tools<ArrowUpRight size={14}/></a>
    </nav>
    <div className="gl-sidefoot"><span>Glacier</span><small>Liquidity intelligence</small></div>
  </div>;
}
function Toolbar({open}:{open:()=>void}) {
  const {network,selectNetwork}=useAccount();
  const client=useQueryClient();
  const pending=useIsFetching({queryKey:[key]});
  const blocked=useCitadel(s=>s.walletPending);
  const [feedback,show]=useState(false);
  useEffect(()=>{if(feedback){const timer=setTimeout(()=>show(false),3200);return ()=>clearTimeout(timer);}},[feedback]);
  return <header className="gl-toolbar">
    <button className="gl-menu" aria-label="Open navigation" aria-haspopup="dialog" onClick={open}><Menu size={21}/></button>
    <span className="gl-section">Liquidity intelligence</span>
    <div className="gl-flex">
      {feedback&&<small role="status">Refresh finished</small>}
      <button className="gl-reload" aria-label="Refresh data" title="Refresh data" disabled={!!pending} onClick={async()=>{
        await client.invalidateQueries({queryKey:[key]});show(true);
      }}><RefreshCw className={pending?"gl-turn":""} size={15}/></button>
      <label className="gl-network" data-test={network==="testnet"}>
        <select aria-label="Sui network" value={network} disabled={blocked} onChange={e=>selectNetwork(e.target.value==="mainnet"?"mainnet":"testnet")}>
          <option value="mainnet">Mainnet</option><option value="testnet">Testnet</option>
        </select><ChevronDown size={13}/>
      </label>
      <WalletButton network={network}/>
    </div>
  </header>;
}
function Overview() {
  const alerts=useGuardian().alerts.filter(a=>!a.ended);
  const {owner,network,watching}=useAccount();
  const main=network==="mainnet";
  const data=usePools(main);
  const positions=usePositions();
  const valid=data.pools.filter(p=>p.tvl!==undefined);
  const volume=data.pools.filter(p=>p.volume24!==undefined);
  return <>
    <Heading title="Overview" description={owner?(watching?"Watching ":"Connected to ")+short(owner)+" · "+tLabel(network):"Liquidity and positions across Sui "+tLabel(network)+"."}>
      <a href={path(main?"pools":"portfolio")} className="gl-button gl-primary">{main?"Explore pools":"View portfolio"} <ArrowRight size={16}/></a>
    </Heading>
    {owner&&<><WalletStatus data={positions}/><PortfolioSummary data={positions}/></>}
    {main&&<section className="gl-hero">
      <div><span className="gl-eyebrow">Market coverage</span>
        <strong>{valid.length?usd(sum(valid.map(p=>p.tvl!)),true):"—"}</strong>
        <p>TVL across {valid.length} loaded pools</p></div>
      <div><span>24h volume</span><b>{volume.length?usd(sum(volume.map(p=>p.volume24!)),true):"—"}</b>
        <small>{volume.length} reporting pools</small></div>
      <div><span>Active pools</span><b>{data.pools.length?data.pools.filter(p=>!p.paused&&new D(p.liquidity).gt(0)).length:"—"}</b>
        <small>At the current price</small></div>
    </section>}
    <div className={main?"gl-grid gl-overview":"gl-stack"}>
      {main&&<TopPools data={data}/>}
      <div className="gl-stack">
        {positions.positions.length>0&&<WalletAllocation data={positions}/>}
        <Watch compact/>
        <LendingStatus compact/>
        <MarginStatus compact/>
        <Panel title="Liquidity Guardian" action={<a href={path("guardian")}>Inspect →</a>}>
          {alerts.length?<AlertList rows={alerts} limit={3}/>:<p>No open local alerts. Monitor a pool or wallet to track changes in range, depth and pricing.</p>}
        </Panel>
        {owner&&<a href={path("portfolio")} className="gl-button">Review portfolio <ArrowRight size={16}/></a>}
      </div>
    </div>
    {main&&<div className="gl-flex">{data.catalogs.map(c=><SourceLine key={c.protocol} source={c.pools[0]?.market}/>)}</div>}
  </>;
}
function Settings() {
  const {network}=useAccount();
  const status=useQuery({queryKey:[key,"status"],retry:false,queryFn:({signal})=>request<{stats:Record<string,number>}>("status",signal)});
  return <><Heading title="Settings" description="Review this session’s network, data access and storage."/>
    <div className="gl-grid">
      <Watch/>
      <Panel title="Connections">
        <p>Glacier reads Mainnet data and keeps Testnet accounts separate. Switch networks above. The wallet extension manages access to your account.</p>
        <Facts items={[["Selected network",tLabel(network)],["Automatic wallet connection","Off"],["Mainnet signing","Disabled"],["Wallet history","Optional · in Portfolio"]]}/>
      </Panel>
      <Panel title="Service activity">
        <Load name="service status" query={status}/>
        {status.data&&<Facts items={Object.entries({reads:"Liquidity reads",walletReads:"Wallet reads",upstream:"Provider requests",hits:"Cache hits",limited:"Rate limits",failures:"Provider failures"}).map(([k,v])=>[v,status.data.stats[k]])}/>}
        <small>Aggregate counters since this API process started. No provider credentials are shown.</small>
      </Panel>
      <Panel title="Data and privacy">
        <p>Reads use Sui GraphQL and gRPC. Market statistics come from Cetus and GeckoTerminal. Aftermath supplies estimated USD marks and route quotes. A dash means the value could not be verified or does not apply.</p>
        <p>Public market observations stay on the local API for up to 120 days. Watching an address grants no authority to sign.</p>
        <a href="#home">Open Citadel workspaces →</a>
      </Panel>
    </div>
    <Preferences/>
  </>;
}
function Page({route}:{route:string}) {
  const [,page="overview",a,b]=route.split("/");
  const {network,selectNetwork}=useAccount();
  if(network==="testnet"&&!["overview","settings","portfolio","position","guardian"].includes(page))
    return <><Heading title="Mainnet data"/><Panel><p>This view requires Mainnet. Your Testnet positions stay separate.</p>
      <button className="gl-button" onClick={()=>selectNetwork("mainnet")}>Switch to Mainnet</button></Panel></>;
  if(page==="overview")return <Overview/>;
  if(page==="pools")return <Pools/>;
  if(page==="vaults")return <Vaults/>;
  if(page==="yield"&&(!a||((a==="cetus"||a==="turbos")&&validId(b))))return <YieldPage protocol={a==="cetus"||a==="turbos"?a:undefined} id={validId(b)}/>;
  if(page==="settings")return <Settings/>;
  if(page==="guardian")return <Guardian/>;
  if(page==="lending"&&(!a||validId(a)))return <Suspense fallback={<small>Opening lending markets…</small>}><Lending id={validId(a)}/></Suspense>;
  if(page==="simulator")return <Suspense fallback={<small>Opening scenario tools…</small>}><Simulator first={a} second={b}/></Suspense>;
  if(page==="pool"&&(a==="cetus"||a==="turbos")&&b&&validId(b))return <PoolDetail protocol={a} id={validId(b)!}/>;
  if(page==="portfolio"||page==="position"&&validId(a))return <Portfolio id={page==="position"?validId(a):undefined}/>;
  return <Panel title="Unknown view"><a href={path()}>Return to overview →</a></Panel>;
}
function Clock({children}:{children:ReactNode}) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const tick=()=>setNow(Date.now());
    const interval=window.setInterval(tick,5000);
    document.addEventListener("visibilitychange",tick);
    return ()=>{clearInterval(interval);document.removeEventListener("visibilitychange",tick);};
  },[]);
  return <Time.Provider value={now}>{children}</Time.Provider>;
}
function Workspace({route,network,selectNetwork}:{route:string;network:Network;selectNetwork:(n:Network)=>void}) {
  const conn=useWalletConnection();
  const connected=networkAccount(conn.account,network);
  const [watch,inspect]=useState<string>();
  const owner=watch??connected??undefined;
  const menu=useRef<HTMLDialogElement>(null);
  const content=useRef<HTMLElement>(null);
  const current=route.split("/")[1]??"overview";
  useLayoutEffect(()=>{
    menu.current?.close();
    content.current?.scrollTo(0,0);
    content.current?.focus({preventScroll:true});
  },[route]);
  return <AccountContext.Provider value={{connected,network,owner,watching:!!watch,inspect,selectNetwork}}>
    <Clock><GuardianProvider>
      <div className="glacier">
        <a className="skip-link" href={"#"+route} onClick={e=>{e.preventDefault();content.current?.focus();}}>Skip to content</a>
        <aside><Sidebar current={current}/></aside>
        <dialog aria-label="Navigation" ref={menu} onClick={e=>{if(e.target===menu.current)menu.current.close();}}>
          <Sidebar current={current} close={()=>menu.current?.close()}/></dialog>
        <div className="gl-work">
          <Toolbar open={()=>menu.current?.showModal()}/>
          <main ref={content} tabIndex={-1} aria-label="Glacier">
            <div className="gl-content" key={route+":"+owner}>
              {conn.isConnected&&!connected&&<Note tone="bad">The connected account does not support Sui {tLabel(network)}. Switch accounts or disconnect.</Note>}
              {watch&&<div className="gl-row gl-watching"><span>Watch only · {short(watch)}</span><button className="gl-link" onClick={()=>inspect(undefined)}>Stop watching</button></div>}
              {network==="testnet"&&<Note tone="warn">Sui Testnet · Cetus positions only. Test tokens have no Mainnet value.</Note>}
              <Page route={route}/>
            </div>
          </main>
        </div>
      </div>
    </GuardianProvider></Clock>
  </AccountContext.Provider>;
}
let preferred:Network="mainnet";
export default function Glacier({route}:{route:string}) {
  const [network,set]=useState(preferred);
  const workspace=<Workspace key={network} route={route} network={network} selectNetwork={n=>{preferred=n;set(n);}}/>;
  return network==="mainnet"?<DAppKitProvider dAppKit={mainnetKit}>{workspace}</DAppKitProvider>:
    <DAppKitProvider dAppKit={dAppKit}>{workspace}</DAppKitProvider>;
}
