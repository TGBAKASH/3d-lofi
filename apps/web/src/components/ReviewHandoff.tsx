import { localTime, sui, timeLabel } from "../WindowChart";
import { handoffFor } from "../lib/rehearsal";
import type { allowanceResult } from "../lib/handoff";
import type { Review } from "../lib/store";
import { DECISION_LABEL } from "./ui";

type Allowance = ReturnType<typeof allowanceResult>;

export function AllowanceLine({ result }: { result: Allowance }) {
  const { before, after, shortfall } = result;
  return <p className="allowance-line">
    <span><b>{sui(before)} SUI</b> before</span>
    {shortfall > 0n ? <span className="shortfall"><b>{sui(shortfall)} SUI</b> short</span>
      : <span><b>{sui(after)} SUI</b> {after === before ? "unchanged" : "after"}</span>}
  </p>;
}

function Outcome({ label, result }: { label: string; result: Allowance }) {
  return <div className="handoff-outcome">
    <dt>{label}</dt>
    <dd>
      <strong data-status={result.decision}>{DECISION_LABEL[result.decision]}</strong>
      <AllowanceLine result={result}/>
      {result.blockers.length > 0 && <small>{result.blockers.join(" · ")}
        {result.approval && " · Approval threshold also met"}</small>}
    </dd>
  </div>;
}

export function ReviewHandoff({ review, changed }: { review: Review; changed: boolean }) {
  const handoff = handoffFor(review);
  if (!handoff) return <>{review.notes.map((note, i) => <p className="muted" key={i}>{note}</p>)}</>;
  const { forecast, review: local, number, sample } = handoff;
  const history = sample ? "Sample" : "This browser";
  const time = forecast?.pinnedAt !== undefined ? localTime(forecast.pinnedAt, true) : timeLabel(forecast?.offset ?? 0);
  return <section className="review-handoff" aria-label="Forecast and local review">
    <h3>Request {number} from the {sample ? "sample" : "browser"} rehearsal · 24h allowance</h3>
    <dl>
      {forecast && <Outcome label={`Forecast · ${history} · ${time}`} result={forecast}/>}
      <Outcome label={`${changed ? "Previous review" : "Review"} · This browser · ${localTime(local.at, true)}`} result={local}/>
    </dl>
    <p>
      {forecast ? <>
        {sample ? <>The forecast counted {sui(forecast.spent)} SUI in sample payments. </>
          : forecast.spent < local.spent ? <>By the forecast time, {sui(local.spent - forecast.spent)} SUI would leave the 24-hour window. </>
          : forecast.spent > local.spent && <>The forecast counted {sui(forecast.spent)} SUI in recorded payments. </>}
        {forecast.priorities.length > 0 &&
          <>{forecast.priorities.map(n => "#" + n).join(", ")} would use {sui(forecast.prioritySpend)} SUI first. </>}
      </> : <>Compare order tests two schedules. Neither applies here. </>}
      The review checked #{number} alone with {sui(local.spent)} SUI recorded here in the prior 24 hours.
    </p>
  </section>;
}
