import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useWalletConnection } from "@mysten/dapp-kit-react";
import { Box, ChevronRight, ChartNoAxesCombined, ClipboardCheck, LayoutDashboard, Menu, Pause, Play, ShieldCheck, X } from "lucide-react";
import { fetchApiHealth } from "./lib/api";
import { testnetAccount } from "./lib/addresses";
import { openDistrict, useCitadel, type AgentId, type District } from "./lib/store";
import { SelectedReview, useSceneJournal } from "./components/SelectedReview";
import { SceneControls } from "./components/SceneControls";
import { currentDistrict, navigation } from "./lib/districts";
import { useLocalWindow, useActivityAhead } from "./lib/rehearsal";
import { WalletButton } from "./components/WalletButton";
import { GatePanel } from "./components/GatePanel";
import { Brand } from "./components/Brand";
import { LedgerRecovery } from "./components/LedgerRecovery";
import { Pending } from "./components/ui";
import { Summit } from "./Summit";
import { sui } from "./WindowChart";

const CitadelCanvas = lazy(async () => ({ default: (await import("./world/CitadelCanvas")).CitadelCanvas }));
const RiskDesk = lazy(async () => ({ default: (await import("./risk/RiskDesk")).RiskDesk }));
const Glacier = lazy(() => import("./liquidity/Glacier"));
const ControlRoom = lazy(async () => ({ default: (await import("./control/ControlRoom")).ControlRoom }));
const Verification = lazy(async () => ({ default: (await import("./verify/Verification")).Verification }));
const panels = {
  gate: GatePanel,
  treasury: lazy(async () => ({ default: (await import("./components/TreasuryPanel")).TreasuryPanel })),
  tribunal: lazy(async () => ({ default: (await import("./components/TribunalPanel")).TribunalPanel })),
  execution: lazy(async () => ({ default: (await import("./components/ExecutionPanel")).ExecutionPanel })),
  redteam: lazy(async () => ({ default: (await import("./components/RedTeamPanel")).RedTeamPanel })),
  archive: lazy(async () => ({ default: (await import("./components/ArchivePanel")).ArchivePanel })),
};

class ViewBoundary extends Component<{ children: ReactNode; scene?: boolean }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="view-error" role="alert">
      <strong>{this.props.scene ? "3D view unavailable" : "This view could not load"}</strong>
      <p>{this.props.scene ? "All checks and controls are available in Operations." : "Reload to try again. Saved data will stay in this browser."}</p>
      <button className="btn" onClick={() => this.props.scene ? useCitadel.getState().setMode("ops") : window.location.reload()}>
        {this.props.scene ? "Open Operations" : "Reload"}
      </button>
    </div>;
  }
}

function Navigation({ map = false, onSelect }: { map?: boolean; onSelect?: (id: District) => void }) {
  const { district, setDistrict } = useCitadel();
  return <nav className={map ? "district-nav" : "side-nav"} aria-label={map ? "Citadel districts" : "Workspace"}>
    {navigation.map(({ id, label, map: place, icon: Icon, sub }) =>
      <button key={id} aria-current={id === district ? "page" : undefined}
        className={map ? "district-btn" : "nav-link"}
        onClick={() => (onSelect ?? setDistrict)(id)}>
        <Icon size={18} strokeWidth={1.8}/>
        <span>{map ? place : label}{!map && <small>{sub}</small>}</span>
        {!map && <ChevronRight size={14} className="nav-chevron"/>}
      </button>)}
    {!map && <a href="#glacier" className="nav-link"><ChartNoAxesCombined size={18}/><span>Glacier<small>Liquidity intelligence</small></span><ChevronRight size={14} className="nav-chevron"/></a>}
    {!map && <a href="#verify" className="nav-link verification-link">
      <ShieldCheck size={18}/><span>Verified transfers<small>Inspect and approve SUI</small></span><ChevronRight size={14} className="nav-chevron"/>
    </a>}
    {!map && <a href="#risk" className="nav-link execution-desk-link">
      <ChartNoAxesCombined size={18}/><span>Execution desk<small>Stress-test a SUI sale</small></span><ChevronRight size={14} className="nav-chevron"/>
    </a>}
    {!map && <a href="#control" className="nav-link approval-queue-link" aria-label="Approval queue">
      <ClipboardCheck size={18}/><span>Approval queue<small>Review team requests</small></span><ChevronRight size={14} className="nav-chevron"/>
    </a>}
  </nav>;
}

function finishNavigation(dialog: HTMLDialogElement | null) {
  if (!dialog?.open) return;
  dialog.close();
  document.getElementById("workspace")?.focus({ preventScroll: true });
}

function Header() {
  const { mode, setMode, district, setDistrict } = useCitadel();
  const menu = useRef<HTMLDialogElement>(null);
  // A route can also change through Back or Forward. Close after the
  // destination main has mounted, leaving non-drawer map selections alone.
  useLayoutEffect(() => finishNavigation(menu.current), [district, mode]);
  useEffect(() => {
    const compact = matchMedia("(max-width: 940px)");
    const changed = () => { if (!compact.matches) finishNavigation(menu.current); };
    compact.addEventListener("change", changed);
    return () => compact.removeEventListener("change", changed);
  }, []);
  return <header className="topbar">
    <div className="brand-group">
      <button className="icon-button menu-trigger" aria-label="Open navigation" aria-haspopup="dialog" aria-controls="navigation-drawer" onClick={() => menu.current?.showModal()}><Menu/></button>
      <a href="#home" title="Home" aria-label="Home"><Brand/></a>
    </div>
    <div className="mode-switch" role="group" aria-label="Workspace view">
      <button aria-label="Operations" aria-pressed={mode === "ops"} onClick={() => setMode("ops")}><LayoutDashboard/> <span>Operations</span></button>
      <button aria-label="3D Citadel" aria-pressed={mode === "citadel"} onClick={() => setMode("citadel")}><Box/> <span>3D Citadel</span></button>
    </div>
    <div className="topbar-right">
      <span className="network"><i/>Sui Testnet</span>
      <WalletButton/>
    </div>
    <dialog className="nav-drawer" id="navigation-drawer" ref={menu} aria-label="Navigation" onClick={e => { if (e.target === menu.current) menu.current.close(); }}>
      <div className="stack">
        <div className="split-title"><Brand/><button className="icon-button" aria-label="Close navigation" onClick={() => menu.current?.close()}><X/></button></div>
        <Navigation onSelect={id => id === district ? finishNavigation(menu.current) : setDistrict(id)}/>
        <button className="btn" onClick={() => setMode(mode === "ops" ? "citadel" : "ops")}>
          {mode === "ops" ? "View in 3D" : "Open Operations"} <ChevronRight/>
        </button>
        <small>Sui Testnet · {currentDistrict(district).map}</small>
        <SideStatus afterToggle={()=>finishNavigation(menu.current)}/>
      </div>
    </dialog>
  </header>;
}

function SideStatus({afterToggle}: {afterToggle?:()=>void}) {
  const { policy, apiStatus, togglePaused, walletPending, storageError } = useCitadel();
  const { spent, total, unavailable, used } = useLocalWindow();
  return <aside className="side-status stack">
    <div className="split-title"><span className="micro"><ShieldCheck size={15}/> Local rules</span>
      <i className={policy.paused || storageError ? "state-dot halted" : "state-dot"}/>
    </div>
    <div>
      <small>Spent in this browser · 24h</small>
      <strong>{unavailable ? "Unavailable" : `${sui(spent)} / ${sui(total)} SUI`}</strong>
      {!unavailable && <div className="progress"><span style={{ width: used*100 + "%" }}/></div>}
    </div>
    <button className="btn btn-sm" disabled={walletPending || !!storageError}
      onClick={()=>{togglePaused(); afterToggle?.();}}>
      {policy.paused ? <Play/> : <Pause/>} {policy.paused ? "Resume transfers" : "Pause transfers"}
    </button>
    <small>{afterToggle ? "Applies to this browser only. The on-chain vault is unchanged." :
      (apiStatus.online ? "Local API connected" : "Browser only")+" · Testnet"}</small>
  </aside>;
}

function ActivePanel({ district }: { district: District }) {
  const Panel = panels[district];
  return <ViewBoundary key={district}><Suspense fallback={<Pending>Opening {currentDistrict(district).label}</Pending>}>
    <Panel/>
  </Suspense></ViewBoundary>;
}

function OperationsMode() {
  const district = useCitadel(s => s.district);
  const item = currentDistrict(district);
  return <div className="ops">
    <div className="ops-sidebar"><Navigation/><SideStatus/></div>
    <main key={district} id="workspace" className="ops-main" aria-label={item.label} tabIndex={-1}>
      <div className={`ops-content view-${district}`}>
        <header className="page-heading">
          <span className="micro"><i className="stripes"/> Operations / {item.map}</span>
          {district !== "gate" && <h1>{item.label}</h1>}
        </header>
        <ActivePanel district={district}/>
      </div>
    </main>
  </div>;
}

function CitadelMode() {
  useSceneJournal();
  const { district, setDistrict, motion, guardian, setGuardian, worldReview } = useCitadel();
  const [expanded, setExpanded] = useState(false);
  const [overview, setOverview] = useState(false);
  const [reset, setReset] = useState(0);
  useEffect(() => { setExpanded(false); setOverview(false); }, [district]);
  const recenter = () => setReset(n => n+1);
  const select = (id: District) => {
    setOverview(false);
    setExpanded(false);
    if (id === "tribunal") setGuardian(null);
    if (id === district) recenter();
    else setDistrict(id);
  };
  const selectGuardian = (id: AgentId | null) => {
    setOverview(false);
    setExpanded(false);
    setGuardian(id);
    if (district !== "tribunal") setDistrict("tribunal");
  };
  return <div className="citadel-wrap" data-expanded={expanded}>
    <ViewBoundary scene>
      <div className="citadel-canvas">
        <Suspense fallback={<Pending>Loading the Citadel</Pending>}>
          <CitadelCanvas district={district} overview={overview} guardian={district==="tribunal" ? guardian : null}
            motion={motion && !expanded} reset={reset} onSelect={select} onGuardian={selectGuardian}/>
        </Suspense>
      </div>
      <SceneControls overview={overview} toggleOverview={() => setOverview(!overview)}
        reset={recenter} select={select} selectGuardian={selectGuardian}/>
    </ViewBoundary>
    <main className="district-panel" id="workspace" key={district} aria-label={currentDistrict(district).label} tabIndex={-1}>
      <button className="sheet-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Show map" : "Expand workspace"}
      </button>
      {worldReview?.id && ["tribunal","execution","archive","treasury"].includes(district)&&<SelectedReview/>}
      {(!worldReview?.id || (district!=="execution"&&district!=="tribunal"))&&<ActivePanel district={district}/>}
    </main>
    <Navigation map onSelect={select}/>
  </div>;
}

function ClockNotice() {
  const ahead = useActivityAhead();
  return ahead ? <div className="pause-banner" role="alert">Some activity is dated ahead of this device. Check the time. Transfer reviews are paused.</div> : null;
}

export function App() {
  const { mode, home, glacier, desk, control, verify, district, policy, setWallet, setApiStatus, storageError, togglePaused, motion, walletPending } = useCitadel();
  const inGlacier = !!glacier;
  const conn = useWalletConnection();
  const account = testnetAccount(conn.account);
  useEffect(() => { setWallet(account); }, [account, setWallet]);
  useEffect(() => {
    document.title = inGlacier ? "Glacier · Liquidity intelligence" : verify ? "Verified transfers · LOFI CITADEL" : control ? "Approval queue · LOFI CITADEL" : desk ? "Execution desk · LOFI CITADEL" :
      home ? "LOFI CITADEL | Sui Rehearsal" : currentDistrict(district).label + " · LOFI CITADEL";
  }, [home, district, desk, control, verify, inGlacier]);
  useEffect(() => {
    if (home || desk || control || verify || inGlacier) return;
    let active = true;
    let last = 0;
    const check = async () => {
      if (document.hidden) return;
      const id = ++last;
      const h = await fetchApiHealth();
      if (active && id === last) setApiStatus(h);
    };
    void check();
    document.addEventListener("visibilitychange", check);
    const id = window.setInterval(check, 60_000);
    return () => { active = false; clearInterval(id); document.removeEventListener("visibilitychange", check); };
  }, [home, desk, control, verify, inGlacier, setApiStatus]);

  if (glacier) return <ViewBoundary key="glacier"><Suspense fallback={<Pending>Opening Glacier</Pending>}><Glacier route={glacier}/></Suspense></ViewBoundary>;

  if (verify) return <ViewBoundary key="verify"><Suspense fallback={<Pending>Opening verified transfers</Pending>}><Verification/></Suspense></ViewBoundary>;
  if (control) return <ViewBoundary key="control"><Suspense fallback={<Pending>Opening approval queue</Pending>}><ControlRoom/></Suspense></ViewBoundary>;
  if (desk) return <ViewBoundary key="risk"><Suspense fallback={<Pending>Opening execution desk</Pending>}><RiskDesk/></Suspense></ViewBoundary>;
  if (home) return <Summit enter={next => openDistrict(next, "gate")}/>;
  return <div className="app" data-motion={motion}>
    <a className="skip-link" href="#workspace" onClick={e => { e.preventDefault(); document.getElementById("workspace")?.focus(); }}>Skip to workspace</a>
    <Header/>
    <LedgerRecovery/>
    {!storageError && <ClockNotice/>}
    {policy.paused && <div className="pause-banner" role="status">
      Local transfers paused · On-chain vault unchanged
      <button onClick={togglePaused} disabled={!!storageError || walletPending}>Resume</button>
    </div>}
    {mode === "citadel" ? <CitadelMode/> : <OperationsMode/>}
  </div>;
}
