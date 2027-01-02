import { useEffect, useRef, useState } from "react";
import { ArrowRight, CircleAlert, Clock3, Play, ShieldCheck } from "lucide-react";
import { formatAmount, isExecutable, shortAddress } from "../../../../packages/policy/src/index.ts";
import { prepareSuiTransfer } from "../lib/chain";
import { reviewPayment } from "../lib/reviewLink";
import { useNow } from "../lib/rehearsal";
import {
  currentReview, REVIEW_LIFETIME_MS, reviewBinding, simulationExpired, singleSuiTransfer, walletReadiness, type TestnetCheck,
} from "../lib/review";
import { unresolvedRequest } from "../lib/ledger";
import { useCitadel, type Review } from "../lib/store";
import { sampleAddress } from "../lib/addresses";
import { NETWORK_LABEL, NETWORK_SHORT } from "../lib/sui";
import { useStation } from "../lib/station";
import { TransferSteps } from "../world/TransferSteps";
import { reviewSeconds, type Stage } from "../world/transferPath";
import { councilChecks, seats } from "../world/council";
import { Address, CopyText, DecisionPill, Pending, RuleReport } from "./ui";
import "../transfer-review.css";

const amountText = (n: string) => formatAmount(n, "SUI") + " SUI";
const feeText = (n: string) => amountText(n.startsWith("-") ? n.slice(1) : n);

function SimulationReport({ check, now }: { check: TestnetCheck; now: number }) {
  const { status, messages, gasSummary, gasUsed, balanceChanges } = check.detail;
  const expired = simulationExpired(check, now);
  const left = Math.max(0, Math.ceil((check.at + REVIEW_LIFETIME_MS - now) / 1000));
  const passed = status === "success";
  return <section className="simulation-report" aria-label={NETWORK_SHORT + " simulation"} data-expired={expired}>
    <div className="split-title">
      <strong>{expired ? "Previous simulation · expired" : passed ? "Simulation passed" :
        status === "failed" ? "Simulation failed" : "Simulation unavailable"}</strong>
      <span>{NETWORK_SHORT} · {new Date(check.at).toLocaleTimeString()}</span>
    </div>
    <p>{expired && passed ? "These estimates are out of date. Run a fresh simulation before wallet review." : messages.join(" ")}</p>
    {passed && <>
      <dl className="compact-list">
        <div><dt>{gasUsed?.startsWith("-") ? "Estimated net credit" : "Estimated net fee"}</dt>
          <dd>{gasUsed !== undefined ? feeText(gasUsed) : "Unavailable"}</dd></div>
        {balanceChanges?.map((b, i) => <div key={b.owner}>
          <dt>{i === 0 ? "Your wallet change" : "Recipient change"}</dt>
          <dd>{BigInt(b.amount) > 0n ? "+" : ""}{amountText(b.amount)}</dd>
        </div>)}
      </dl>
      {gasSummary && <details><summary>Fee and transaction details</summary>
        <p>Computation {gasSummary.computation} + storage {gasSummary.storage} − rebate {gasSummary.rebate} MIST.</p>
        <p>The wallet change includes net gas. Local limits count the payment amount alone.</p>
        {check.transaction && <>
          <p>The gas budget caps fees at {amountText(check.transaction.budget)}. It is already part of the transaction.</p>
          <strong>Simulated transaction digest</strong>
          <CopyText text={check.transaction.digest}/>
          <small>For comparison only. Nothing has been sent.</small>
        </>}
      </details>}
      {!expired && <div className="review-countdown" data-soon={left <= 30}>
        <Clock3 size={14} aria-hidden="true"/>
        <span>Review expires at {new Date(check.at + REVIEW_LIFETIME_MS).toLocaleTimeString()}</span>
        <span aria-hidden="true">{left}s left</span>
      </div>}
    </>}
  </section>;
}

function ReviewTransfer({ review }: { review: Review }) {
  const ctx = useCitadel();
  const { walletAddress, walletPending, storageError, setDistrict } = ctx;
  const { proposal } = review;
  const leg = singleSuiTransfer(proposal)!;
  const demo = sampleAddress(leg.to);
  const [check, setCheck] = useState<TestnetCheck | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const tick = useNow(1000);
  // An async simulation can arrive between ticks. Read the clock again in
  // that case, without advancing a clock that really did move backwards.
  const now = check && tick < check.at ? Date.now() : tick;
  const stale = !currentReview(ctx, review, now);
  const binding = walletAddress && !stale && !storageError ? reviewBinding(ctx, proposal, walletAddress) : null;
  const readiness = walletReadiness({ ctx, proposal, sender: walletAddress, check, acknowledged: ack, now });
  const progress: Stage = walletPending ? "wallet" : storageError ? "history" : stale ? "stale" :
    !isExecutable(review.decision) ? "blocked" : !walletAddress ? "offline" :
    busy ? "simulating" : readiness.ready ? "ready" :
    !readiness.fresh ? check ? "expired" : readiness.params ? "waiting" : "local" :
    check?.detail.status !== "success" || !check.transaction ? "failed" :
    demo ? "simulated" : readiness.decision.requiresHumanApproval && !ack ? "acknowledge" : "simulated";
  const displayCheck = check && check.binding === binding ? check : null;
  const expiring = displayCheck && readiness.fresh && displayCheck.transaction &&
    now >= displayCheck.at + REVIEW_LIFETIME_MS - 30_000;
  const displaySender = walletAddress;

  const blockedBy = progress === "blocked" ?
    seats.find(id => councilChecks(review.decision, id).some(rule => rule.status === "fail")) : undefined;

  useEffect(() => {
    setCheck(null); setAck(false); setBusy(false); setError("");
    return () => { request.current?.abort(); request.current = null; };
  }, [binding]);

  useEffect(() => {
    if (check && !check.expired && simulationExpired(check, now)) {
      setAck(false);
      // Keep the old figures readable. A later clock adjustment cannot
      // restore the handoff or revive an earlier acknowledgment.
      setCheck({ ...check, expired: true, transaction: undefined });
    }
  }, [check, now]);

  async function simulate() {
    if (!readiness.params || !binding || request.current || walletPending || storageError ||
        !currentReview(useCitadel.getState(), review, Date.now())) return;
    const controller = new AbortController();
    request.current = controller;
    setCheck(null); setAck(false); setError(""); setBusy(true);
    const timeout = window.setTimeout(() => {
      if (request.current !== controller) return;
      controller.abort(); request.current = null;
      setError(NETWORK_SHORT + " did not respond in time. No wallet prompt was opened.");
      setBusy(false);
    }, 20_000);
    try {
      const result = await prepareSuiTransfer(readiness.params, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      const latest = useCitadel.getState();
      if (!latest.walletAddress || latest.storageError || latest.review !== review || !currentReview(latest, review, Date.now()) ||
          binding !== reviewBinding(latest, proposal, latest.walletAddress)) return;
      const at = Date.now();
      const pending = { ...result, at, binding };
      const assessed = walletReadiness({ ctx: latest, proposal, sender: latest.walletAddress, check: pending, acknowledged: false, now: at });
      setCheck(pending);
      if (assessed.fresh) latest.recordEvidence({
        kind: "proposal", title: NETWORK_SHORT + " simulation · " + result.detail.status,
        summary: result.detail.messages[0] ?? NETWORK_SHORT + " dry run",
        proposal: assessed.proposal, decision: assessed.decision,
      });
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  function continueReview() {
    const live = useCitadel.getState();
    const ready = walletReadiness({ ctx: live, proposal, sender: live.walletAddress, check, acknowledged: ack, now: Date.now() });
    if (live.review !== review || live.district !== "execution" || live.home || document.hidden || live.walletPending ||
        live.storageError || !live.walletAddress || !ready.ready || !currentReview(live, review, Date.now())) {
      setError("The current review changed. Simulate again before continuing.");
      return;
    }
    // Only an editable instruction crosses this boundary. The service constructs,
    // inspects and simulates new bytes before requesting any approval.
    reviewPayment(leg.to, leg.amount, "", live.walletAddress);
  }

  return <section className="panel transfer-review">
    <div className="panel-head"><h2 id="execution-review" tabIndex={-1}>Transfer review</h2>
      {!stale && !storageError && !walletPending &&
        <div className="review-verdict"><span>Local policy</span><DecisionPill decision={review.decision.decision}/></div>}
    </div>
    <div className="panel-body stack">
      <div className="review-amount">
        <div className="payment-amount">{formatAmount(leg.amount, "SUI")} <small>SUI</small></div>
        <div><strong>Direct wallet transfer on {NETWORK_LABEL}</strong>
          <small>Proposed by {proposal.agentId} · The Move vault is separate.</small></div>
      </div>
      <TransferSteps id={review.evidenceId} stage={progress} approval={review.decision.requiresHumanApproval}
        sample={demo} blockedBy={blockedBy} seconds={reviewSeconds(progress,displayCheck?.at,now)}/>
      <div className="review-route">
        <div><span className="micro">From</span>
          {displaySender ? <Address address={displaySender} full/> : <strong>No wallet connected</strong>}
        </div>
        <div><span className="micro">To</span><Address address={leg.to} full/></div>
      </div>
      {demo && <p className="notice">Reserved test address. Wallet signing is disabled for this recipient.</p>}
      {walletPending ?
        <p className="notice" id="execution-status" role="status" tabIndex={-1}>Waiting for your wallet. Check the transfer and fees there before you decide.</p> :
        stale ? <div className="notice" role="status">
        <strong>Review out of date</strong>
        <p>Local rules or activity changed. Return to Tribunal and check this request again.</p>
      </div> : <>
        <RuleReport decision={readiness.decision}/>
        {displayCheck && <SimulationReport check={displayCheck} now={now}/>}
        {displayCheck?.transaction && readiness.fresh && !demo && readiness.decision.requiresHumanApproval && <label className="consent">
          <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)}/>
          I checked the recipient, the {amountText(leg.amount)} amount and the estimated network cost. This local acknowledgment does not sign the transfer.
        </label>}
        <p className="notice" id="execution-status" tabIndex={-1} role="status">{storageError ?
          "Recover saved activity before continuing to wallet review." : busy ?
          "Requesting a dry run from " + NETWORK_LABEL + "…" : readiness.reason}
          {expiring && " Less than 30 seconds remain. You can run a new simulation without retyping your request."}
        </p>
        {error && <p role="alert" className="alert-banner">{error}</p>}
        <div className="actions review-actions">
          <button className="btn" disabled={!readiness.params || busy || walletPending || !!storageError} onClick={() => void simulate()}>
            {busy ? <Pending>Simulating</Pending> : <><Play/> {check ? "Simulate again" : "Simulate on " + NETWORK_SHORT}</>}
          </button>
          <button className="btn btn-primary" disabled={!readiness.ready || busy || !!storageError} onClick={continueReview}>
            <ShieldCheck/> Continue to verified review
          </button>
        </div>
      </>}
      <button className="text-action" disabled={walletPending} onClick={() => setDistrict("tribunal")}>Back to Tribunal <ArrowRight size={15}/></button>
    </div>
  </section>;
}

export function ExecutionPanel() {
  const review = useCitadel(s => s.review);
  const setDistrict = useCitadel(s => s.setDistrict);
  const records = useCitadel(s => s.evidence);
  const problem = useCitadel(s => s.storageError);
  const waiting = useCitadel(s => s.walletPending);
  const unresolved = records.filter(unresolvedRequest);
  const chosen = review && singleSuiTransfer(review.proposal);
  const matching = chosen && unresolved.find(e => {
    const previous = singleSuiTransfer(e.proposal);
    return previous && previous.to === chosen.to && previous.amount === chosen.amount;
  });
  const recent = records.filter(e => e.kind === "execution").slice(0, 6);
  const open = (id: string) => {
    const state = useCitadel.getState();
    state.selectEvidence(id);
    state.setDistrict("archive");
  };
  return <>
    {!waiting && unresolved.length > 0 && <section className="panel" aria-label="Unresolved wallet requests">
      <div className="panel-body stack">
        <strong>{matching ? "This payment may already have been sent" :
          unresolved.length === 1 ? "One wallet request needs checking" : unresolved.length + " wallet requests need checking"}</strong>
        <p>{matching ? "An earlier request has the same amount and recipient. " : ""}
          Check wallet activity and the {NETWORK_SHORT} receipt before trying again. Unverified amounts are excluded from local spending.</p>
        {(matching ? [matching] : unresolved.slice(0,3)).map(r => {
          const leg = singleSuiTransfer(r.proposal);
          return <button type="button" className="btn" key={r.id} onClick={() => open(r.id)}>
            Check request {leg && amountText(leg.amount) + " · " + shortAddress(leg.to, 4)} <ArrowRight size={15}/>
          </button>;
        })}
        {unresolved.length > (matching ? 1 : 3) && <button className="text-action" onClick={() => {
          useStation.setState({ filter: "handoff", query: "" });
          useCitadel.getState().selectEvidence(null);
          setDistrict("archive");
        }}>All wallet requests <ArrowRight size={15}/></button>}
      </div>
    </section>}
    {review && singleSuiTransfer(review.proposal) ? <ReviewTransfer key={review.evidenceId} review={review}/> :
      <section className="panel">
        <div className="panel-body stack">
          <CircleAlert className="section-icon"/>
          <h2>{review ? "This request is review-only" : "Choose a transfer first"}</h2>
          <TransferSteps id={review?.evidenceId ?? null} stage={problem ? "history" : review ? "unsupported" : "empty"}/>
          <div className="actions">
            <button className="btn btn-primary" onClick={() => setDistrict("gate")}>Open transfer lab <ArrowRight/></button>
            <button className="btn" onClick={() => setDistrict("tribunal")}>Go to Tribunal</button>
          </div>
        </div>
      </section>}
    <section className="panel">
      <div className="panel-head"><h2 id="execution-history" tabIndex={-1}>Recent transfers</h2><a href="#verify">Verified transfers and audit</a></div>
      <div className="panel-body stack">
        {problem ? <p className="notice">Saved transfer history is unavailable. This tab may only have a partial list.</p> :
          recent.length === 0 && <p className="muted">No confirmed transfers in this browser.</p>}
        {recent.map(r => <div className="split-title" key={r.id}>
          <span>{r.title}<small>{new Date(r.createdAt).toLocaleString()}</small></span>
          {r.txDigest && <button type="button" className="text-action" onClick={() => open(r.id)}>View receipt <ArrowRight size={15}/></button>}
        </div>)}
      </div>
    </section>
  </>;
}
