import { Wordmark } from "./Wordmark";
import { useState } from 'react';
import { Portrait, team } from './world/Portrait';
import { WalletButton } from './components/WalletButton';
import { useCitadel, type WorldMode } from './lib/store';
import { TransferLab } from './TransferLab';

function Arrow({turn=0}) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{transform:'rotate('+turn+'deg)'}}><path d="M3 12h17m-7-7 7 7-7 7"/></svg>;
}
export function Summit({enter}:{enter:(mode:WorldMode)=>void}){
  const [index,setIndex]=useState(0);
  const [motion,setMotion]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [full,setFull]=useState(false);
  const [lab,setLab]=useState(false);
  const paused=useCitadel(s=>s.policy.paused);
  const current=team[index]!;
  return <main className="summit" data-motion={motion}>
    <div className="ridge"/>
    <header className="summit-nav">
      <div className="wordmark"><svg width="46" height="36" viewBox="0 0 52 36" fill="currentColor" aria-hidden="true">
        <path d="M0 33 18 3l6 10-12 20zm17 0L34 3l18 30H40l-6-11-6 11z"/></svg>LOFI<span>/</span>CITADEL</div>
      <nav><button onClick={()=>setLab(true)}>Transfer lab</button><button onClick={()=>enter('citadel')}>3D Citadel</button><button onClick={()=>enter('ops')}>Operations</button></nav>
      <div className="summit-right"><span className="network"><i/>Sui Testnet</span><WalletButton/></div>
    </header>
    <Portrait index={index} motion={motion} full={full}/>
    <section className="summit-copy">
      <div className="instrument"><i/> SUI TRANSACTION FIREWALL</div>
      <Wordmark/>
      <p>Rehearse Sui transfers with five Yeti guardians. See what gets blocked before you sign.</p>
      <div className="launch"><button className="start-lab" onClick={()=>setLab(true)}>Try transfer lab <Arrow turn={-45}/></button>
        <button className="explore" onClick={()=>enter('citadel')}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 2 22 7.5v10L12 23 2 17.5v-10zM2 7.5l10 6 10-6M12 13.5V23"/></svg>Explore Citadel</button>
      </div>
      {paused && <b role="status">Firewall paused · Proposals blocked</b>}
    </section>
    <aside className="model-controls">
      <button title={full?'Portrait':'Full body'} aria-label={full?'Portrait':'Full body'} onClick={()=>setFull(!full)}><svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg></button>
      <button title={motion?'Pause motion':'Resume motion'} aria-label={motion?'Pause motion':'Resume motion'} onClick={()=>setMotion(!motion)}>{motion?<svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="3"><path d="M6 2v14m6-14v14"/></svg>:'▶'}</button>
    </aside>
    <footer className="summit-foot">
      <div className="index"><b>0{index+1}</b> / 05 <span>{team.map(([name],i)=><button key={name} aria-label={name} aria-pressed={index===i} onClick={()=>setIndex(i)}/>)}</span></div>
      <div className="drag-hint"><svg width="32" height="18" viewBox="0 0 32 18" stroke="currentColor" fill="none"><path d="M10 14C-3 12-1 5 12 4m8 0c15 1 15 9-4 10l4-3m-4 3 4 3"/><circle cx="16" cy="5" r="3"/></svg>DRAG TO ROTATE</div>
      <div className="picker"><div key={index} aria-live="polite"><strong>{current[0]}</strong><small>{current[1]}</small></div>
        <button aria-label="Previous guardian" onClick={()=>setIndex((index+4)%5)}><Arrow turn={180}/></button>
        <button aria-label="Next guardian" onClick={()=>setIndex((index+1)%5)}><Arrow/></button>
      </div>
    </footer>
    {lab && <TransferLab agent={current[0]} close={()=>setLab(false)}/>}
  </main>;
}
