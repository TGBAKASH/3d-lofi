import { useId, type ReactNode } from "react";
import { useNow } from "../lib/rehearsal";
import type { SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";
import { px, type DeskCase } from "./case";
import { studyAge } from "./study";
import { percent } from "./studyText";

export function StudyField({ label, value, unit, change, hint, mode = "numeric", placeholder }: {
  label: string; value: string; unit?: string; change: (value: string) => void;
  hint?: string; mode?: "numeric" | "decimal" | "text"; placeholder?: string;
}) {
  const id = useId();
  return <label className="desk-number">
    <span>{label}</span>
    <div><input value={value} type="text" inputMode={mode} autoComplete="off" spellCheck={false}
      placeholder={placeholder} aria-label={label} aria-describedby={hint ? id : undefined}
      onChange={event => change(event.target.value)}/>
      {unit && <b>{unit}</b>}
    </div>
    {hint && <small id={id}>{hint}</small>}
  </label>;
}

export function Fact({ label, children, good }: { label: string; children: ReactNode; good?: boolean }) {
  return <div><dt>{label}</dt><dd data-result={good === undefined ? undefined : good ? "good" : "bad"}>{children}</dd></div>;
}

export function Age({ data, study, pool, providers }: { data: DeskCase; study: SaleRisk; pool?: boolean; providers?:boolean }) {
  const now = useNow(1000);
  const age = studyAge(data, now);
  if (providers) {
    return <p className="study-source">Entered provider sizes · {data.imported && "Unverified file · "}
      {age.providers==="missing" ? "No observation time supplied." :
        age.providers==="future" ? "Time ahead of this clock. Check the source." :
        age.providers==="stale" ? "Historical assignment. Recheck all quantities." :
        "Within the 90-second window. Source unverified."}
    </p>;
  }
  if (pool) {
    return <p className="study-source">Manual reserves · {data.imported && "Unverified file · "}
      {age.pool === "missing" ? "No observation time supplied." :
        age.pool === "future" ? "Time ahead of this clock. Check the source." :
        age.pool === "stale" ? "Historical observation. Recheck the reserves." :
        "Within the 90-second window. Source unverified."}
    </p>;
  }
  const details = study.snapshot;
  if (!details) return null;
  return <div className="study-source">
    <strong>{data.imported ? "Imported book · unverified" : age.currentBook ? "Snapshot within the time window" :
      age.age === "future" ? "Snapshot ahead of this clock" : "Historical book · refresh before use"}</strong>
    <p>Spread {percent(details.spreadPpm)} · Midpoint {px(details.midpoint)} USDC/SUI.{" "}
      {details.matches === "midpoint" ? "The floor uses this midpoint." :
        "The selected reference differs from it by " + percent(details.referenceVsMidpointPpm) + "."}
      {details.trade !== null && (age.currentComparison
        ? " The separate spot trade differs by " + percent(details.tradeVsMidpointPpm) + "."
        : " The separate trade is historical or unverified.")}
      {details.matches === "comparison" && !age.currentComparison && " The floor still uses that comparison price."}
      {details.trade === null && " No independent trade is available."}
    </p>
    {(details.referenceBeyondTolerance || age.currentComparison && details.tradeBeyondTolerance) &&
      <p className="study-warning">
        {details.referenceBeyondTolerance && "The reference differs from the midpoint by more than the loss tolerance. "}
        {age.currentComparison && details.tradeBeyondTolerance && "The comparison trade differs from the midpoint by more than the loss tolerance. "}
        Check prices and observation times before relying on the floor.
      </p>}
  </div>;
}

export function StudyJump({ id, children, className = "desk-link" }: { id: string; children: ReactNode; className?: string }) {
  return <button type="button" className={className} onClick={() => {
    const target = document.getElementById(id);
    target?.focus({ preventScroll:true });
    target?.scrollIntoView({ block:"start" });
  }}>{children}</button>;
}
