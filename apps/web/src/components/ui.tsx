import { useEffect, useState } from "react";
import { Check, CheckCircle2, CircleAlert, CircleMinus, Copy, XCircle } from "lucide-react";
import { shortAddress, type DecisionKind, type PolicyDecision, type RuleStatus } from "../../../../packages/policy/src/index.ts";

export const DECISION_LABEL: Record<DecisionKind, string> = {
  ALLOWED: "Within limits",
  BLOCKED: "Blocked",
  NEEDS_HUMAN_APPROVAL: "Approval needed",
  SIMULATION_FAILED: "Simulation failed",
  INSUFFICIENT_INFORMATION: "Needs details",
};

export function DecisionPill({ decision }: { decision: DecisionKind }) {
  return <span className="pill" data-status={decision}>{DECISION_LABEL[decision]}</span>;
}

export function CopyText({ text, display }: { text: string; display?: string }) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");
  useEffect(() => {
    if (state === "ready") return;
    const timer = window.setTimeout(() => setState("ready"), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  return <span className="copy-value">
    <span className="mono" title={text}>{display ?? text}</span>
    <button type="button" className="copy-btn" aria-label="Copy full value" title="Copy full value" onClick={async e => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(text); setState("copied"); }
      catch { setState("failed"); }
    }}>
      {state === "copied" ? <Check size={14}/> : <Copy size={14}/>}
    </button>
    <span role="status">{state === "copied" ? "Copied" : state === "failed" ? "Copy unavailable" : ""}</span>
  </span>;
}

export function Address({ address, full = false }: { address: string; full?: boolean }) {
  return <CopyText text={address} display={full ? address : shortAddress(address)}/>;
}

const icons = { pass: CheckCircle2, fail: XCircle, warn: CircleAlert, skip: CircleMinus };
const statusLabel: Record<RuleStatus, string> = { pass: "Passed", fail: "Failed", warn: "Notice", skip: "Skipped" };

export function RuleList({ decision, compact = false }: { decision: PolicyDecision; compact?: boolean }) {
  return <ol className="rule-list">
    {decision.ruleResults.map(rule => {
      const Icon = icons[rule.status];
      return <li key={rule.id} className={`rule rule-${rule.status}`}>
        <Icon size={16} aria-hidden="true"/><span className="sr-only">{statusLabel[rule.status]}</span>
        <div>
          <div className="split-title"><strong>{rule.title}</strong><span className="rule-tag">{rule.id}</span></div>
          {(!compact || rule.status !== "pass") && <p>{rule.detail}</p>}
        </div>
      </li>;
    })}
  </ol>;
}

export function RuleReport({ decision }: { decision: PolicyDecision }) {
  return <details className="rule-report">
    <summary>All {decision.ruleResults.length} checks <span>{decision.passedRuleIds.length} passed</span></summary>
    <RuleList decision={decision}/>
  </details>;
}

export function Pending({ children }: { children: React.ReactNode }) {
  return <span className="pending" role="status"><span className="ring" aria-hidden="true"/>{children}</span>;
}
