import { useLayoutEffect, useRef } from "react";
import { ArrowUpRight, ChartNoAxesCombined } from "lucide-react";
import { useStation, vaultSections } from "../lib/station";
import { LocalPolicy } from "./vault/LocalPolicy";
import { TestnetVault } from "./vault/TestnetVault";
import "../treasury.css";

export function TreasuryPanel() {
  const treasury = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = treasury.current?.closest(".district-panel");
    if (!panel) return;
    const headings = vaultSections.map(({id})=>document.getElementById(id));
    const followScroll = () => {
      const start = panel.getBoundingClientRect().top + Math.min(140,panel.clientHeight*.42);
      let current = 0;
      for (const [index,heading] of headings.entries()) {
        if (heading && heading.getBoundingClientRect().top <= start) current = index;
      }
      if (panel.scrollTop > 0 && panel.scrollTop + panel.clientHeight >= panel.scrollHeight-2) current = headings.length-1;
      if (useStation.getState().vaultSection !== current) useStation.setState({vaultSection:current});
    };
    followScroll();
    panel.addEventListener("scroll",followScroll,{passive:true});
    return () => panel.removeEventListener("scroll",followScroll);
  },[]);
  return <div className="treasury" ref={treasury}>
    <a className="treasury-desk" href="#risk">
      <ChartNoAxesCombined size={21} aria-hidden="true"/>
      <span><strong>Rehearse a SUI sale</strong><small>Test USDC proceeds against changing bids. This leaves your vault and transfer limits untouched.</small></span>
      <ArrowUpRight size={17} aria-hidden="true"/>
    </a>
    <a href="#verify/rules">Verified transfer limits and recipient permissions <ArrowUpRight size={15}/></a>
    <LocalPolicy/>
    <TestnetVault/>
  </div>;
}
