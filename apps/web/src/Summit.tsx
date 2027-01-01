import { Wordmark } from "./Wordmark";
import { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import { team } from './lib/team';
import { Brand } from './components/Brand';
import { WalletButton } from './components/WalletButton';
import { useCitadel, type WorldMode } from './lib/store';
import { NETWORK_LABEL } from './lib/sui';
import { TransferLab } from './TransferLab';

class ModelBoundary extends Component<{children: ReactNode; failed: () => void}, {failed: boolean}> {
  state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  componentDidCatch() { this.props.failed(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function usePortrait() {
  const [Portrait, setPortrait] = useState<typeof import("./world/Portrait").Portrait>();
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const fail = useCallback(() => setStatus("failed"), []);
  const ready = useCallback(() => setStatus(s => s === "loading" ? "ready" : s), []);
  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    let timer: number;
    const watch = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(fail, 30_000);
    };
    document.addEventListener("visibilitychange", watch);
    watch();
    async function open() {
      if (!active) return;
      // Avoid loading Three or the model on devices without WebGL 2.
      const test = document.createElement("canvas").getContext("webgl2");
      if (!test) return fail();
      test.getExtension("WEBGL_lose_context")?.loseContext();
      const model = await import("./world/Portrait");
      if (active) setPortrait(() => model.Portrait);
    }
    Promise.resolve().then(open).catch(() => { if (active) fail(); });
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", watch);
    };
  }, [status, fail]);

  return { Portrait, status, fail, ready, retry: () => {
    setPortrait(undefined);
    setStatus("loading");
  }};
}

function Arrow({turn=0}) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{transform:'rotate('+turn+'deg)'}}><path d="M3 12h17m-7-7 7 7-7 7"/></svg>;
}
export function Summit({enter}:{enter:(mode:WorldMode)=>void}){
  const [index,setIndex]=useState(0);
  const motion=useCitadel(s=>s.motion);
  const setMotion=useCitadel(s=>s.setMotion);
  const [full,setFull]=useState(false);
  const [lab,setLab]=useState(false);
  const paused=useCitadel(s=>s.policy.paused);
  const current=team[index]!;
  const {Portrait,status,fail,ready,retry}=usePortrait();
  return <main className="summit" data-motion={motion}>
    <div className="ridge"/>
    <header className="summit-nav">
      <Brand/>
      <nav aria-label="Start">
        <button className="summit-lab" onClick={()=>setLab(true)}>Transfer lab</button>
        <button className="summit-world" onClick={()=>enter('citadel')}>3D Citadel</button>
        <button onClick={()=>enter('ops')}>Operations</button>
        <a className="summit-desk" href="#risk"><span>Execution desk</span><Arrow turn={-45}/></a>
        <a className="summit-queue" href="#control"><span>Approval queue</span><Arrow turn={-45}/></a>
      </nav>
      <div className="summit-right"><span className="network"><i/>{NETWORK_LABEL}</span><WalletButton/></div>
    </header>
    {Portrait && status !== "failed"
      ? <ModelBoundary failed={fail}>
          <Portrait index={index} motion={motion && !lab} full={full} ready={status === "ready"} onReady={ready} onFailure={fail}/>
        </ModelBoundary>
      : <div className="portrait" aria-hidden="true"/>}
    <section className="summit-copy">
      <a className="instrument summit-verify" href="#verify" aria-label="Verified transfers"><i/> VERIFIED TRANSFERS <Arrow turn={-45}/></a>
      <Wordmark/>
      <p>Check transfer limits, test a sale, or review payment requests with your team. <a href="#glacier">Explore liquidity in Glacier →</a></p>
      <div className="launch"><button className="start-lab" onClick={()=>setLab(true)}>Open transfer lab <Arrow turn={-45}/></button>
        <button className="explore" onClick={()=>enter('citadel')}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 2 22 7.5v10L12 23 2 17.5v-10zM2 7.5l10 6 10-6M12 13.5V23"/></svg>Explore Citadel</button>
      </div>
      {paused && <b role="status">Firewall paused · Proposals blocked</b>}
    </section>
    {status === "ready" && <aside className="model-controls" aria-label="Portrait controls">
      <button title={full?'Portrait':'Full body'} aria-label={full?'Portrait':'Full body'} onClick={()=>setFull(!full)}><svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg></button>
      <button title={motion?'Pause motion':'Resume motion'} aria-label={motion?'Pause motion':'Resume motion'} onClick={()=>setMotion(!motion)}>{motion?<svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="3"><path d="M6 2v14m6-14v14"/></svg>:'▶'}</button>
    </aside>}
    {status === "failed" && <div className="model-fallback">
      <span role="status">Static preview</span>
      <button onClick={retry}>Retry 3D</button>
    </div>}
    <footer className="summit-foot">
      <div className="index"><b>0{index+1}</b> / 05 <span>{team.map(([name],i)=><button key={name} aria-label={name} aria-pressed={index===i} onClick={()=>setIndex(i)}/>)}</span></div>
      {status === "ready" && <div className="drag-hint"><svg width="32" height="18" viewBox="0 0 32 18" stroke="currentColor" fill="none"><path d="M10 14C-3 12-1 5 12 4m8 0c15 1 15 9-4 10l4-3m-4 3 4 3"/><circle cx="16" cy="5" r="3"/></svg>DRAG TO ROTATE</div>}
      <div className="picker"><div aria-live="polite" aria-atomic="true"><strong key={index}>{current[0]}</strong><small>{current[1]}</small></div>
        <button aria-label="Previous guardian" onClick={()=>setIndex((index+4)%5)}><Arrow turn={180}/></button>
        <button aria-label="Next guardian" onClick={()=>setIndex((index+1)%5)}><Arrow/></button>
      </div>
    </footer>
    {lab && <TransferLab agent={current[0]} close={()=>setLab(false)}/>}
  </main>;
}
