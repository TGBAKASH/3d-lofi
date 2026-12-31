import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowRight, BookOpen, ChevronDown, ShieldCheck, Sparkles } from "lucide-react";
import {
  advisoryPreview, AGENT_IDS, detectMismatches, isExecutable,
  parseInstruction, type AgentId,
} from "../../../../packages/policy/src/index.ts";
import { runAdvisory, guardianRoles } from "../lib/agents";
import { externalExplanation, SharingStopped, type AiDestination, type ExternalNote } from "../lib/api";
import { currentReview, singleSuiTransfer, transferDraft } from "../lib/review";
import { ALTERNATE_RECIPIENT, sampleAddress } from "../lib/addresses";
import { useNow, usePlan, useActivityAhead } from "../lib/rehearsal";
import { evidenceSaved, ledgerCurrent, useCitadel, type Review } from "../lib/store";
import { IntentComparison } from "./IntentComparison";
import { ReviewHandoff } from "./ReviewHandoff";
import { DecisionPill, Pending, RuleReport } from "./ui";
import { CouncilChecks } from "./CouncilChecks";
import { InstructionEditor } from "./InstructionEditor";

const standard = "Send 0.25 SUI to the approved treasury address";
const instructionLimit = 440;
const examples = [
  { label: "0.25 SUI", text: standard },
  { label: "Over limit", text: "Send 2.5 SUI to treasury" },
  { label: "Changed recipient", text: standard, changed: true },
  { label: "Swap example", text: "Swap up to 0.5 SUI for USDC" },
];

// An incomplete sentence belongs to its active review, never a reusable plan.
const unfinished = new WeakMap<Review, { text: string; agent: AgentId }>();

function InstructionForm({ input }: { input: RefObject<HTMLTextAreaElement | null> }) {
  const review = useCitadel(s => s.review);
  const ahead = useActivityAhead();
  const draft = review && unfinished.get(review);
  const [text, setText] = useState(draft?.text ?? "");
  const [agent, setAgent] = useState<AgentId>(draft?.agent ?? review?.proposal.agentId ?? "GLACIER");
  useEffect(() => {
    if (review?.source === "instruction" && !review.proposal.intent.commands.length) {
      unfinished.set(review, { text, agent });
    }
  }, [review, text, agent]);
  const tooLong = text.length > instructionLimit;
  const checkable = !!text.trim() && !tooLong && !ahead;
  function submit(instruction: string, changed: boolean, example: boolean) {
    const { policy, inspect } = useCitadel.getState();
    const parsed = parseInstruction(instruction, {
      vaultId: policy.vaultId, safeRecipient: policy.allowedRecipients[0] ?? "",
      safePackage: policy.allowedPackages[0] ?? "", agentId: agent,
      tamperRecipient: changed ? ALTERNATE_RECIPIENT : undefined,
    });
    inspect(parsed.proposal, parsed.notes, example ? "example" : "instruction");
    const next = useCitadel.getState().review;
    if (!example && next?.proposal.id === parsed.proposal.id && parsed.kind !== "ambiguous") setText("");
  }
  return <form className="stack" onSubmit={e => { e.preventDefault(); if (checkable) submit(text, false, false); }}>
    <div className="field">
      <label htmlFor="request-text">Transfer instruction</label>
      {/* Native maxLength can turn a paste containing two requests into one valid command. */}
      <textarea ref={input} id="request-text" value={text} placeholder={standard} rows={2} spellCheck={false}
        aria-invalid={tooLong} aria-describedby={tooLong ? "instruction-limit" : undefined}
        onChange={e => setText(e.target.value)}/>
      {tooLong && <small className="alert-banner" role="alert" id="instruction-limit">
        Use {instructionLimit} characters or fewer. The full text is still here. Nothing was checked.
      </small>}
    </div>
    <div className="actions">
      <select aria-label="Proposing guardian" value={agent} onChange={e => setAgent(e.target.value as AgentId)}>
        {AGENT_IDS.map(id => <option key={id}>{id}</option>)}
      </select>
      <button type="submit" className="btn btn-primary" disabled={!checkable}>Check request <ArrowRight/></button>
    </div>
    <div className="chip-row" aria-label="Local examples">
      <span className="micro">Try</span>
      {examples.map(ex => <button type="button" className="filter-chip" disabled={ahead} key={ex.label} onClick={() => submit(ex.text, !!ex.changed, true)}>{ex.label}</button>)}
    </div>
    <small>Use “Send 0.25 SUI to treasury” or replace treasury with a full address. Only one request at a time. This checks local rules.</small>
  </form>;
}

function Commentary({ review, destination }: { review: Review; destination: AiDestination }) {
  const [notes, setNotes] = useState<ExternalNote[]>([]);
  const panel = useRef<HTMLDetailsElement>(null);
  const consent = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  function permitted() {
    const ctx = useCitadel.getState();
    return !!(panel.current?.open && consent.current?.checked && !ctx.home && ctx.district === "tribunal" &&
      ctx.review === review && evidenceSaved(ctx,review.evidenceId) &&
      currentReview(ctx,review,Date.now()) && ledgerCurrent());
  }
  async function load() {
    if (!confirmed || busy || !permitted()) return;
    setBusy(true); setError("");
    try {
      const result = await externalExplanation(review.proposal, review.decision, destination, permitted);
      if (permitted()) setNotes(result);
    }
    catch (e) { setError(e instanceof SharingStopped ? e.message : "No validated commentary was returned. The local result still applies."); }
    finally { setBusy(false); setConfirmed(false); }
  }
  return <details ref={panel} className="inset-details" onToggle={e => { if (!e.currentTarget.open) setConfirmed(false); }}>
    <summary><Sparkles size={15}/> Optional external explanation</summary>
    <p>The local API receives the full review, including any addresses. Only the summary below goes to <strong>{destination.model}</strong> at {destination.origin}. Its answer cannot authorize a payment.</p>
    <pre aria-label="Model summary">{JSON.stringify(advisoryPreview(review),null,2)}</pre>
    {!notes.length && <>
      <label className="consent"><input ref={consent} type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)}/> Share this summary with the configured AI service.</label>
      <button className="btn btn-sm" disabled={!confirmed || busy} onClick={() => void load()}>{busy ? <Pending>Requesting</Pending> : "Request explanation"}</button>
    </>}
    {error && <p role="alert">{error}</p>}
    {notes.map(n => <p key={n.agentId}><strong>{n.title}</strong> · Advisory only<br/>{n.summary}</p>)}
  </details>;
}

function Findings({ review }: { review: Review }) {
  const { guardian, setGuardian, apiStatus, mode, setMode } = useCitadel();
  const saved = useCitadel(s=>evidenceSaved(s,review.evidenceId));
  const findings = useMemo(() => runAdvisory(review.proposal, review.decision, review.evidenceId), [review]);
  return <section className="panel">
    <div className="panel-head"><h2>Guardian notes</h2><span className="micro">Local · advisory</span></div>
    <div className="panel-body">
      {findings.map(f => {
        const expanded = guardian === f.agentId;
        return <div key={f.agentId} className="guardian-row" data-expanded={expanded}>
          <button aria-expanded={expanded} onClick={() => setGuardian(expanded ? null : f.agentId)}>
            <span className={`agent-chip agent-${f.agentId}`}>{f.agentId.slice(0, 2)}</span>
            <span><strong>{f.agentId}</strong><small>{guardianRoles[f.agentId]} · {f.title}</small></span>
            <ChevronDown size={16}/>
          </button>
          {expanded && <div className="guardian-answer"><p>{f.summary}</p>
            <CouncilChecks agent={f.agentId} decision={review.decision}/>
            {mode === "ops" && <button className="text-action" onClick={() => setMode("citadel")}>Find {f.agentId} in 3D <ArrowRight size={14}/></button>}
          </div>}
        </div>;
      })}
      {saved && apiStatus.ai && <Commentary key={JSON.stringify(apiStatus.ai)} review={review} destination={apiStatus.ai}/>}
    </div>
  </section>;
}

function Result({ review, fix }: { review: Review; fix: () => void }) {
  const ctx = useCitadel();
  const { setDistrict, inspect, selectEvidence, storageError } = ctx;
  const { decision, notes, proposal } = review;
  const draft = transferDraft(proposal);
  const now = useNow();
  const changed = !currentReview(ctx, review, now);
  const saved = evidenceSaved(ctx, review.evidenceId);
  const ahead = useActivityAhead();
  const allowed = isExecutable(decision) && singleSuiTransfer(proposal);
  const mismatch = detectMismatches(proposal).length > 0;
  const [replace, setReplace] = useState(false);
  const heading = useRefHeading(review.evidenceId);
  return <>
    <section className="panel review-result" ref={heading} tabIndex={-1} aria-label="Local review result">
      <div className="panel-head"><h2>Local review</h2><DecisionPill decision={decision.decision}/></div>
      <div className="panel-body stack">
        <span className="micro">{storageError ? "Temporary review" : "Browser activity"} · {new Date(decision.evaluatedAt).toLocaleTimeString()}</span>
        {storageError && <p className="notice">This tab cannot verify saved activity. The result is illustrative. Saving, sharing and wallet review are paused.</p>}
        <IntentComparison proposal={proposal}/>
        {draft && sampleAddress(draft.recipient) &&
          <p className="notice">Sample recipient · You can simulate this example. Wallet signing is disabled for this address.</p>}
        <ReviewHandoff review={review} changed={changed}/>
        {review.source === "instruction" && !proposal.intent.commands.length &&
          <button className="text-action" onClick={fix}>Fix instruction <ArrowRight size={15}/></button>}
        {changed && <div className="notice" role="status">
          <strong>Review out of date</strong>
          <p>Activity or limits changed since this result. Run the review again before continuing.</p>
          <button className="btn btn-sm" disabled={ahead} onClick={() => inspect(proposal, notes, review.source)}>Recheck now</button>
        </div>}
        {decision.failures.map(rule => <div className={rule.status === "fail" ? "alert-banner" : "notice"} key={rule.id}>
          <strong>{rule.title}</strong><p>{rule.detail}</p>
        </div>)}
        {!decision.failures.length && <p className="info-banner">This request fits the local policy. No Testnet simulation has run.</p>}
        <div className="actions">
          {allowed && <button className="btn btn-primary" disabled={changed || !!storageError} onClick={() => setDistrict("execution")}>
            Continue to simulation <ArrowRight/>
          </button>}
          {mismatch && review.source === "example" && <button className="btn btn-primary" disabled={ahead} onClick={() => {
            const p = parseInstruction(standard, {
              vaultId: ctx.policy.vaultId, safeRecipient: proposal.declared.recipient ?? "",
              safePackage: ctx.policy.allowedPackages[0] ?? "", agentId: proposal.agentId,
            });
            inspect(p.proposal, p.notes, "example");
          }}>Check original example</button>}
          {draft && review.source === "lab" && <button className="btn" onClick={() => setDistrict("gate")}>Back to plan</button>}
          <InstructionEditor review={review} changed={changed}/>
          {draft && review.source !== "lab" && <button className="btn" onClick={() => setReplace(true)}>Edit in lab</button>}
          {!allowed && <button className="btn" onClick={() => setDistrict("treasury")}>Inspect local rules</button>}
        </div>
        {replace && draft && <div className="notice">
          <p>Replace the current lab draft with this request? Saved plans will stay intact.</p>
          <div className="actions">
            <button className="btn btn-sm" onClick={() => { usePlan.getState().load({ requests: [draft], sample: false }); setDistrict("gate"); }}>Replace draft</button>
            <button className="btn btn-sm" onClick={() => setReplace(false)}>Cancel</button>
          </div>
        </div>}
        <RuleReport decision={decision}/>
        {saved ? <button className="text-action" onClick={() => { selectEvidence(review.evidenceId); setDistrict("archive"); }}>
          <BookOpen size={15}/> View record in Archive
        </button> : !storageError && <small>This review is no longer in the browser Archive.</small>}
      </div>
    </section>
    {!changed && <Findings review={review}/>}
  </>;
}

function useRefHeading(id: string) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
  }, [id, element]);
  return setElement;
}

export function TribunalPanel() {
  const review = useCitadel(s => s.review);
  const input = useRef<HTMLTextAreaElement>(null);
  const fix = () => {
    input.current?.focus({ preventScroll: true });
    input.current?.scrollIntoView({ block: "center" });
  };
  return <>
    {review && <Result key={review.evidenceId} review={review} fix={fix}/>}
    <section className="panel">
      <div className="panel-head"><h2>{!review ? "Review an instruction" :
        review.source === "instruction" && !review.proposal.intent.commands.length ? "Complete the instruction" : "Check another request"}</h2><ShieldCheck className="section-icon" size={21}/></div>
      <div className="panel-body stack"><InstructionForm input={input}/><a href="#verify">Review actual Testnet payment bytes <ArrowRight size={15}/></a></div>
    </section>
  </>;
}
