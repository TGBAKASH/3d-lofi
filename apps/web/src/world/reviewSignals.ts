import type { AgentId, District, PolicyDecision, WorldReview } from "../lib/store.ts";
import { councilChecks, completeCouncilChecks } from "./council.ts";
import type { ShieldMode } from "./ShieldShader.tsx";

export type Signal = NonNullable<WorldReview["findings"][AgentId]> | "idle";
export type Flow = "rest" | "working" | "stopped" | "waiting" | "recorded";
type Route = Exclude<District, "tribunal">;
export interface Signals {
  shield: ShieldMode;
  findings: Record<AgentId, Signal>;
  paths: Record<Route,Flow>;
}
export const signalColor: Record<Exclude<Signal,"idle">, number> = {
  active:0x91dfff, clear:0x67dbc0, attention:0xffb959, blocked:0xf4564b, unknown:0xaeb5c3,
};
export const findingLabel: Record<Signal,string> = {
  idle:"No finding", active:"Analysing", clear:"Clear", attention:"Review", blocked:"Blocked", unknown:"Unverified",
};
export const phaseLabel: Record<WorldReview["phase"],string> = {
  DRAFT:"Draft", ANALYSING:"Analysing", POLICY_CHECK:"Checking policy", SIMULATING:"Simulating",
  AWAITING_APPROVAL:"Awaiting approval", APPROVED:"Approved", SIGNED:"Signed", SUBMITTED:"Submitted",
  CONFIRMED:"Confirmed", FAILED:"Failed", EXPIRED:"Expired", CANCELLED:"Cancelled",
};

function rehearsalSignal(decision: PolicyDecision|undefined, agent:AgentId): Signal {
  if (!decision) return "idle";
  const checks=councilChecks(decision,agent);
  if (checks.some(c=>c.status==="fail")) return "blocked";
  if (!completeCouncilChecks(checks,agent)) return "unknown";
  if (checks.some(c=>c.status==="warn")) return "attention";
  return checks.every(c=>c.status==="pass")?"clear":"unknown";
}

/** The physical seals continue to show the local thirteen-rule review. When
 * a selected transfer exists, it owns the dome, pathways and role lamps.
 * Views and clicks never advance a payment. A static mark means a result
 * was observed. Only an actual in-progress state sends a moving pulse. */
export function reviewSignals(selected:WorldReview|null, decision:PolicyDecision|undefined, paused:boolean): Signals {
  const phase=selected?.phase;
  paused=paused||!!selected?.pause;
  const inactive = phase==="DRAFT" || phase==="EXPIRED" || phase==="CANCELLED";
  const read = (agent:AgentId): Signal => {
    if (paused || selected?.stale || selected?.declined) return "unknown";
    if (!selected) return rehearsalSignal(decision,agent);
    if (inactive) return "idle";
    const mark=selected.findings[agent];
    if (!mark) return "idle";
    if (mark==="active" && phase!=="ANALYSING" && phase!=="POLICY_CHECK" && phase!=="SIMULATING") return "unknown";
    return mark;
  };
  const findings = {
    GLACIER:read("GLACIER"), ROUTER:read("ROUTER"), SENTINEL:read("SENTINEL"),
    RIPPLE:read("RIPPLE"), ARCHIVIST:read("ARCHIVIST"),
  };
  const paths:Record<Route,Flow> = {gate:"rest",treasury:"rest",redteam:"rest",archive:"rest",execution:"rest"};
  const state=(shield:ShieldMode):Signals=>({shield,findings,paths});
  if (paused) {
    paths.execution="stopped";
    return state("paused");
  }
  if (inactive || selected?.stale || selected?.declined) return state("idle");
  const blocked=Object.values(findings).includes("blocked");
  if (blocked || phase==="FAILED" || (!selected && (decision?.decision==="BLOCKED" || decision?.decision==="SIMULATION_FAILED"))) {
    paths.execution="stopped";
    // A transport failure on its own is not evidence of a policy violation.
    if(blocked || (!selected && decision?.decision==="BLOCKED")) paths.redteam="stopped";
    if (findings.SENTINEL==="blocked" || findings.RIPPLE==="blocked") paths.treasury="stopped";
    return state("blocked");
  }
  if (selected) {
    switch (phase) {
      case "ANALYSING":
        paths.gate="working";
        return state("scanning");
      case "POLICY_CHECK":
        paths.treasury="working";
        return state("scanning");
      case "SIMULATING":
        paths.execution="working";
        return state("scanning");
      case "AWAITING_APPROVAL":
      case "APPROVED":
      case "SIGNED":
        paths.execution="waiting";
        return state("approval");
      case "SUBMITTED":
        paths.archive="working";
        return state("scanning");
      case "CONFIRMED":
        paths.execution="recorded";
        paths.archive="recorded";
        return state("allowed");
      default:
        return state("idle");
    }
  }
  // A local decision never lights the finality route.
  if (decision?.decision==="NEEDS_HUMAN_APPROVAL") return state("approval");
  if (decision?.decision==="ALLOWED" && !Object.values(findings).includes("unknown")) return state("allowed");
  return state("idle");
}
