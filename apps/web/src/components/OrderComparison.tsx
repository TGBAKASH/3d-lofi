import { GitCompareArrows } from "lucide-react";
import type { StageEstimate, StageRow } from "../../../../packages/policy/src/index.ts";
import { usePlan, useStages } from "../lib/rehearsal";
import { explainStage, orderTradeOff, rowLabel } from "../lib/order";
import { localTime, sui, timeLabel } from "../WindowChart";
import "../order.css";

function Overview({ estimate, name, rule }: { estimate: StageEstimate; name: string; rule: string }) {
  return <div>
    <h4>{name}</h4>
    <p>{rule}</p>
    <strong>{estimate.count} of {estimate.rows.length} fit</strong>
    <small>{sui(estimate.total)} SUI · {estimate.approvals} {estimate.approvals === 1 ? "approval" : "approvals"}</small>
  </div>;
}

type When = (at: number) => string;

function Outcome({ row, when }: { row: StageRow; when: When }) {
  const approval = row.decision?.requiresHumanApproval;
  return <span className="stage-outcome" data-kind={row.status}>
    <strong>{rowLabel(row,when)}</strong>
    {row.status === "fits" && <small data-approval={approval}>{approval ? "Approval" : "Fits"}</small>}
  </span>;
}

function Explanation({ name, row, when }: { name: string; row: StageRow; when: When }) {
  const reason = explainStage(row);
  return <div className="stage-reason">
    <strong>{name} · {rowLabel(row,when)}</strong>
    {row.at !== null && <p>Allowance from {sui(row.before)} to {sui(row.after)} SUI. {row.decision.requiresHumanApproval && "Extra approval required."}</p>}
    {reason && <p>{reason}</p>}
  </div>;
}

export function OrderComparison() {
  const { sample, selected, select } = usePlan();
  const { comparison, error } = useStages();
  if (!comparison) return <p role="alert" className="notice">{error}</p>;
  const { now, horizon, strict, flexible, requested } = comparison;
  const when = (at: number) => at === now ? "Now" : at === horizon ? "+24h" :
    sample ? timeLabel(at - now) : localTime(at, true);
  return <section className="stage-comparison" aria-label="Payments in stages">
    <header>
      <div className="micro"><GitCompareArrows size={15}/> In stages · {sample ? "Sample" : "Browser"} · 24h</div>
      <h3>Which request fits first?</h3>
      <p>Start now with {sui(requested)} SUI requested. Each payment that fits uses some of the allowance for later requests.</p>
    </header>
    <div className="stage-options">
      <Overview estimate={strict} name="Strict order" rule="Wait for each request in turn."/>
      <Overview estimate={flexible} name="Flexible order" rule="Try later requests while one waits."/>
    </div>
    <p className="notice" role="status">{orderTradeOff(comparison, when)}</p>
    <div className="stage-results" role="group" aria-label="Select a request to inspect its timing">
      <div className="stage-heading" aria-hidden="true"><span>Request</span><span>Strict</span><span>Flexible</span></div>
      {strict.rows.map((row, index) => {
        const other = flexible.rows[index]!;
        return <button key={index} aria-pressed={selected === index} onClick={() => select(index)}>
          <span><strong>#{index + 1}</strong> {sui(row.amount)} SUI</span>
          <span><span className="sr-only">Strict </span><Outcome row={row} when={when}/></span>
          <span><span className="sr-only">Flexible </span><Outcome row={other} when={when}/></span>
        </button>;
      })}
    </div>
    <div className="stage-inspection" aria-live="polite">
      <h4>Request #{selected + 1} · {sui(strict.rows[selected]!.amount)} SUI</h4>
      <Explanation name="Strict" when={when} row={strict.rows[selected]!}/>
      <Explanation name="Flexible" when={when} row={flexible.rows[selected]!}/>
    </div>
    <details>
      <summary>How the 24-hour estimate works</summary>
      <p>Each column starts with {sui(comparison.spent)} SUI already spent against a {sui(comparison.ceiling)} SUI limit.
        It counts each distinct payment once, as soon as the order and local rules allow. Required approvals are assumed.</p>
      <p>At exactly +24h, payments from the start leave the rolling window.
        That leaves {sui(strict.remaining)} SUI in strict order and {sui(flexible.remaining)} SUI in flexible order after the final checks.</p>
      <p>Both estimates exclude fees and any other future activity. “At one time” checks the entire list afresh at each time you choose.</p>
    </details>
    <p className="fine-print">Estimates only. Nothing is scheduled, reserved or sent. Wallet funds and fees are unchecked.</p>
  </section>;
}
