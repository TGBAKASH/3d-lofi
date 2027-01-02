import { Check, CircleAlert, Minus, X } from "lucide-react";
import type { AgentId, PolicyDecision, RuleResult } from "../../../../packages/policy/src/index.ts";
import { councilChecks, statusName, topics } from "../world/council";
import { NETWORK_SHORT } from "../lib/sui";
import "./council.css";

const marks = {pass:Check, warn:CircleAlert, fail:X, skip:Minus};

export function CheckMark({rule}: {rule:RuleResult}) {
  const Icon = marks[rule.status];
  return <span className="council-mark" data-mark={rule.status} aria-hidden="true">
    <Icon strokeWidth={2.8}/>
  </span>;
}

export function CouncilChecks({agent,decision}: {agent:AgentId; decision:PolicyDecision}) {
  const rules = councilChecks(decision,agent);
  return <section className="council-checks" tabIndex={-1} id={"council-"+agent} aria-label={agent+" local checks"}>
    <h3>{topics[agent]} · {rules.length} local {rules.length===1?"check":"checks"}</h3>
    <ul>
      {rules.map(rule => <li key={rule.id}>
        <CheckMark rule={rule}/>
        <div data-rule={rule.id}>
          <strong>{rule.title}</strong>
          <span className="check-status">{statusName[rule.status]}</span>
          <p>{rule.id === "SIMULATION" && rule.status === "warn"
            ? "This local review has no " + NETWORK_SHORT + " result. Wallet review requires a fresh simulation."
            : rule.detail}</p>
        </div>
      </li>)}
    </ul>
  </section>;
}
