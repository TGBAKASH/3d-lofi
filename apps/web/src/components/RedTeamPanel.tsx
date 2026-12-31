import { showExample as choose } from "../lib/station";
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, ChevronRight, CircleAlert, Layers, RotateCcw } from "lucide-react";
import { exampleRecord, illustrate, policyExamples, summarizeExamples } from "../lib/examples";
import { useCitadel } from "../lib/store";
import { DecisionPill, RuleReport } from "./ui";
import { IntentComparison } from "./IntentComparison";
import "../examples.css";

export function RedTeamPanel() {
  const { policy, selectedExample, attackResults, recordExamples, evidence, storageError, selectEvidence, setDistrict } = useCitadel();
  const selected = policyExamples.findIndex(ex => ex.scenario.id === selectedExample);
  const active = policyExamples[selected];
  const last = attackResults.find(result => result.scenarioId === selectedExample);
  const record = exampleRecord(last,evidence);
  const rule = record?.decision.ruleResults.find(r => r.id === active?.scenario.expectedRule);
  const summary = summarizeExamples(attackResults);

  function check(all: boolean) {
    if (storageError) return;
    const examples = all ? policyExamples : active ? [active] : [];
    const now = Date.now();
    const batch = examples.map(({scenario}) => illustrate(scenario,policy,now));
    recordExamples(batch);
    if (all && !active) {
      const changed = batch.findIndex(x => !x.result.detected);
      choose(Math.max(0,changed));
    }
  }

  return <section className="panel example-panel">
    <header className="panel-head">
      <h2>Policy examples</h2>
      <button className="btn btn-primary btn-sm" onClick={() => check(true)} disabled={!!storageError}>
        <Layers/> Check all {policyExamples.length}
      </button>
    </header>
    <div className="panel-body stack">
      <p>See how your local rules handle nine sample requests. Payments, past activity and simulations are illustrative. No wallet or Testnet call is involved.</p>
      <div className="example-summary" role="status">
        <strong>{summary.count} of {summary.total} checked</strong>
        {summary.count > 0 && <span>{summary.matched} as expected · {summary.different} different</span>}
        <div className="example-meter" aria-hidden="true">
          {policyExamples.map(({scenario}) => <i key={scenario.id} data-match={attackResults.find(r => r.scenarioId === scenario.id)?.detected}/>)}
        </div>
      </div>
      <div className="example-grid" data-detail={!!active}>
        <div className="example-menu" role="group" aria-label="Choose an example">
          {policyExamples.map(({scenario,title},i) => {
            const result = attackResults.find(r => r.scenarioId === scenario.id);
            return <button key={scenario.id} id={"policy-example-"+i} aria-pressed={selected === i} onClick={() => choose(i)}>
              <span className="mono">{String(i+1).padStart(2,"0")}</span>
              <span>{title}{result && <small data-match={result.detected}>
                {result.detected ? <CheckCircle2/> : <CircleAlert/>} {result.detected ? "As expected" : "Different result"}
              </small>}</span>
              <ChevronRight size={15}/>
            </button>;
          })}
        </div>
        {active ? <article key={selectedExample} className="example-detail stack">
          <div className="split-title">
            <button className="text-action" onClick={() => choose(-1)}><ArrowLeft size={14}/> All examples</button>
            <span className="micro">Example {selected+1} / {summary.total}</span>
          </div>
          <h3 id="example-heading" tabIndex={-1}>{active.title}</h3>
          <p>{active.question}</p>
          <div className="example-expect">
            <small>Default expectation</small>
            <strong>Blocked · {active.scenario.expectedRule}</strong>
          </div>
          <div className="actions">
            <button className="btn btn-primary btn-sm" disabled={!!storageError} onClick={() => check(false)}>
              {last ? <><RotateCcw/>Check again</> : <>Check example <ArrowRight/></>}
            </button>
            <button className="btn btn-sm" onClick={() => choose((selected+1)%summary.total)}>Next example <ArrowRight/></button>
          </div>
          {last && <>
            <div className="split-title">
              <span className="micro">Local result</span>
              <DecisionPill decision={last.decision}/>
            </div>
            <div className={last.detected ? "info-banner" : "notice"} role="status">
              <strong>{last.detected ? "The expected rule applied." : "The result differs from the default."}</strong>
              {rule && <p>{rule.detail}</p>}
              {!last.detected && <p>Review your saved limits and approved recipients. A different result can reflect a change in those settings.</p>}
            </div>
            <small>Checked {new Date(last.at).toLocaleString()} · Local example</small>
            {record ? <>
              <details className="inset-details">
                <summary>Compare the recorded details</summary>
                <IntentComparison proposal={record.proposal} full/>
              </details>
              <RuleReport decision={record.decision}/>
              <button className="text-action" onClick={() => { selectEvidence(record.id); setDistrict("archive"); }}>
                <BookOpen size={16}/> View example in Archive
              </button>
            </> : <small>The full record is no longer linked. Check again for a new record.</small>}
            {!last.detected && <button className="text-action" onClick={() => setDistrict("treasury")}>Inspect local rules <ArrowRight size={14}/></button>}
          </>}
        </article> : <aside className="example-placeholder">
          <BookOpen size={26}/>
          <h3>Follow one rule</h3>
          <p>Choose an example to see the question it answers. Compare the expected outcome with the decision under your saved settings.</p>
        </aside>}
      </div>
      <small>Each check adds a browser record. Editing local rules clears the latest results here. The Archive keeps 120 recent records and any older unresolved wallet requests. Examples cannot certify a wallet or contract.</small>
    </div>
  </section>;
}
