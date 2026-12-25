import { useCallback, useMemo, useRef, useState } from "react";
import {
  detectMismatches,
  formatAmount,
  normalizeSuiAddress,
  shortAddress,
  type AssetId,
  type PolicyDecision,
  type Proposal,
} from "../../../../packages/policy/src/index.ts";
import { useCitadel, type DecisionKind } from "../lib/store";

export const DECISION_LABEL: Record<DecisionKind, string> = {
  ALLOWED: "ALLOWED",
  BLOCKED: "BLOCKED",
  NEEDS_HUMAN_APPROVAL: "NEEDS HUMAN APPROVAL",
  SIMULATION_FAILED: "SIMULATION FAILED",
  INSUFFICIENT_INFORMATION: "INSUFFICIENT INFORMATION",
};

export const DECISION_CLASS: Record<DecisionKind, string> = {
  ALLOWED: "pill-allowed",
  BLOCKED: "pill-blocked",
  NEEDS_HUMAN_APPROVAL: "pill-approval",
  SIMULATION_FAILED: "pill-simfail",
  INSUFFICIENT_INFORMATION: "pill-insufficient",
};

export function DecisionPill({ decision, large = false }: { decision: DecisionKind; large?: boolean }) {
  return (
    <span className={`pill ${DECISION_CLASS[decision]}`} style={large ? { fontSize: 13, padding: "6px 14px", letterSpacing: "0.14em" } : undefined}>
      <span style={{ width: 6, height: 6, borderRadius: 3, background: "currentColor" }} />
      {DECISION_LABEL[decision]}
    </span>
  );
}

export function CopyText({ text, display }: { text: string; display?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <span className="mono" style={{ fontSize: 11 }}>{display ?? text}</span>
      <button
        className="copy-btn"
        title="Copy"
        onClick={(e) => {
          e.stopPropagation();
          void navigator.clipboard?.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? "copied" : "copy"}
      </button>
    </span>
  );
}

export function RuleList({ decision, compact = false }: { decision: PolicyDecision; compact?: boolean }) {
  const icon: Record<string, string> = { pass: "✓", fail: "✕", warn: "!", skip: "–" };
  const color: Record<string, string> = { pass: "var(--green)", fail: "var(--red)", warn: "var(--amber)", skip: "var(--dim)" };
  return (
    <div>
      {decision.ruleResults.map((r) => (
        <div key={r.id} className={`rule rule-${r.status}`}>
          <div className="rule-icon" style={{ color: color[r.status] }}>{icon[r.status]}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span className="rule-title">{r.title}</span>
              <span className="tag">{r.id}</span>
            </div>
            {!compact && <div className="rule-detail">{r.detail}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ProposalCard({ proposal }: { proposal: Proposal }) {
  const decision = useCitadel((s) => s.decisions[proposal.id]);
  const transfers = proposal.intent.commands.filter((c) => c.kind === "transfer");
  const calls = proposal.intent.commands.filter((c) => c.kind === "moveCall");
  return (
    <div className="panel">
      <div className="panel-head">
        <span className="panel-title">Proposal · {proposal.id}</span>
        {decision && <DecisionPill decision={decision.decision} />}
      </div>
      <div className="panel-body">
        <div style={{ marginBottom: 8 }}>{proposal.intent.summary ?? `${proposal.intent.action} by ${proposal.agentId}`}</div>
        {transfers.map((t, i) => (
          <div key={i} className="mono" style={{ fontSize: 12, marginBottom: 4 }}>
            transfer {formatAmount(t.amount, t.asset)} {t.asset} → {shortAddress(t.to)}
          </div>
        ))}
        {calls.map((c, i) => (
          <div key={i} className="mono" style={{ fontSize: 12, marginBottom: 4 }}>
            call {shortAddress(c.packageId)}::{c.module}::{c.function}
          </div>
        ))}
        {decision && decision.failures.length > 0 && (
          <>
            <div className="divider" />
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Failed: {decision.failedRuleIds.join(", ")}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Quick utility: parse "0.25" SUI into base units string. */
export function parseAmountSafe(value: string, asset: AssetId): string | null {
  const trimmed = value.trim();
  if (!/^\d*(\.\d*)?$/.test(trimmed) || trimmed === "" || trimmed === ".") return null;
  const decimals = asset === "USDC" ? 6 : 9;
  const [whole = "0", frac = ""] = trimmed.split(".");
  if (frac.length > decimals) return null;
  const combined = `${whole}${frac.padEnd(decimals, "0")}`.replace(/^0+(?=\d)/, "");
  return combined === "" ? "0" : combined;
}

export function removeDuplicateSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export { useCallback, useMemo, useRef };

