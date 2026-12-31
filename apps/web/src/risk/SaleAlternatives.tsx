import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { PoolSale, SaleRisk } from "../../../../packages/policy/src/saleRisk.ts";
import { cash, cutLabel, px, signedCash, sizeLabel, type DeskCase } from "./case";
import { emptyPool, type PoolDraft, type StudyDraft } from "./study";
import { percent, shortResult } from "./studyText";
import { Age, Fact, StudyField } from "./StudyUI";
import { PoolProfile } from "./PoolProfile";
import { PoolStressView } from "./PoolStressView";

type Props = { study?: SaleRisk; draft: StudyDraft; update: (patch: Partial<StudyDraft>) => void };
type Comparison = Pick<PoolSale, "unfilled" | "net" | "margin" | "passes">;

function Outcome({ label, row, selected }: { label: string; row: Comparison; selected?: boolean }) {
  return <div className="study-outcome" data-selected={selected}>
    <span>{label}</span>
    <strong>{row.net === null ? sizeLabel(row.unfilled) : cash(row.net)}{" "}<span>{row.net === null ? "SUI unfilled" : "USDC net"}</span></strong>
    <small data-result={row.passes ? "good" : "bad"}>{row.margin === null ? "No full-sale margin" : signedCash(row.margin) + " USDC margin"}</small>
  </div>;
}

export function StageStudy({ study, draft, update }: Props) {
  const [adverse,setAdverse]=useState(false);
  const plan = adverse ? study?.staging?.adverse : study?.staging;
  const min = plan?.firstPassing;
  const active = plan?.current;
  return <div className="study-alternative">
    <div className="study-inputs">
      <h3>Split the sale</h3>
      <p>Use only the surviving order book. Every stage pays a separate cost reserve. There is no private buyer, pool or scheduling.</p>
      <StudyField label="Stage count" value={draft.stages} change={stages=>update({stages})} hint="2 to 12 stages, with extra steps sold first."/>
      <StudyField label="Replenishment" unit="bp" value={draft.refillBps} change={refillBps=>update({refillBps})}
        hint="After each stage, restore this fraction of the missing size at each price. 10,000 bp restores all missing bids."/>
      <div className="study-presets">{[0,2500,5000,10000].map(n =>
        <button key={n} aria-pressed={draft.refillBps === String(n)} onClick={()=>update({refillBps:String(n)})}>
          {cutLabel(n)}
        </button>)}</div>
      <p>Replenishment is hypothetical. This model assumes no other sellers and makes no time forecast between stages.</p>
    </div>
    {study && (plan && active ? <div className="study-results">
      <div className="study-presets" role="group" aria-label="Price path">
        <button type="button" aria-pressed={!adverse} onClick={()=>setAdverse(false)}>Flat prices</button>
        <button type="button" aria-pressed={adverse} onClick={()=>setAdverse(true)}>Fall by {cutLabel(study.settings.moveBps)}</button>
      </div>
      <p>{adverse ? "Each price falls in equal increments from its initial bid to a "+cutLabel(study.settings.moveBps)+" decline on the final stage." :
        "Every stage uses the initial bid prices. Test a decline to see how much replenishment would still be sufficient."}</p>
      <div className="study-outcomes" aria-label="Replenishment comparison">
        <Outcome label="No replenishment" row={plan.none}/>
        <Outcome label={cutLabel(active.refillBps)+" assumed"} row={active} selected/>
        <Outcome label="Full replenishment" row={plan.full}/>
      </div>
      <p aria-live="polite">{min ? <>
        <strong>{cutLabel(min.refillBps)} is the minimum replenishment that meets the floor.</strong>{" "}
        {plan.previous && <>One bp lower leaves {shortResult(plan.previous)}.</>}
      </> : <strong>Even complete replenishment fails at these prices and costs.</strong>}</p>
      {min && <div className="actions">
        <button className="desk-link" disabled={min.refillBps === active.refillBps}
          onClick={()=>update({refillBps:String(min.refillBps)})}>Test minimum replenishment <ArrowRight size={14}/></button>
        {min.refillBps > 0 && <button className="desk-link" disabled={min.refillBps-1 === active.refillBps}
          onClick={()=>update({refillBps:String(min.refillBps-1)})}>Test one bp less</button>}
      </div>}
      <dl className="stress-facts">
        <Fact label="Single book sale">{study.bookOnly === null ? "Incomplete" : cash(study.bookOnly)+" USDC"}</Fact>
        <Fact label="Combined reserves">{cash(active.reserve)} USDC</Fact>
      </dl>
      <div className="tranche-list" role="list" aria-label="Staged book fills">
        {active.rows.map((row,index)=><div role="listitem" key={index}>
          <span>{String(index+1).padStart(2,"0")}</span>
          <div><b>{sizeLabel(row.amount)} SUI</b><small>{sizeLabel(row.available)} available</small></div>
          <div><b>{sizeLabel(row.filled)} SUI filled</b><small>{cash(row.fee)} USDC fee</small></div>
          <div>{row.net === null ? "Incomplete" : cash(row.net)+" USDC"}<small>{row.net === null
            ? sizeLabel(row.amount-row.filled)+" SUI left" : "Net after reserve"}</small></div>
        </div>)}
      </div>
      <small>Replenishment rounds down to 0.1 SUI at each price, with a cap at pre-stage depth. Proceeds round down per stage. Any incomplete stage prevents a total.</small>
    </div> : <p className="study-warning">Too few allocation steps for that many stages. Each book order must be at least 1 SUI. Try fewer stages or revise the ticket.</p>)}
  </div>;
}

function PoolFields({ pool, update, noBids }: { pool: PoolDraft; update: Props["update"]; noBids: boolean }) {
  const edit = (key: keyof PoolDraft) => (value: string) => update({pool:{...pool,[key]:value}});
  return <div className="study-inputs">
    <h3>Manual pool</h3>
    <p>Use the reserves of one constant-product SUI/USDC pool. Concentrated liquidity and stable curves require different models.</p>
    <StudyField label="SUI reserve" unit="SUI" value={pool.reserveSUI} mode="decimal" change={edit("reserveSUI")}/>
    <StudyField label="USDC reserve" unit="USDC" value={pool.reserveUSDC} mode="decimal" change={edit("reserveUSDC")}/>
    <StudyField label="Pool fee" unit="bp" value={pool.feeBps} change={edit("feeBps")} hint="Applied to SUI entering the pool."/>
    <StudyField label="Additional pool cost" unit="USDC" value={pool.extraCostUSDC} mode="decimal" change={edit("extraCostUSDC")}/>
    {noBids ? <p>Pool allocation · 100% of this ticket.</p> :
      <StudyField label="Pool allocation" unit="bp" value={pool.shareBps} change={edit("shareBps")}
        hint="1 to 10,000 bp of the ticket, rounded down to the allocation step. The balance goes to the book."/>}
    <StudyField label="Top provider shares" unit="bp" value={pool.providerShares} mode="text" change={edit("providerShares")}
      placeholder="Optional" hint="Up to 10 anonymous shares separated by commas. Their sum replaces the exit assumption for this pool only."/>
    <StudyField label="Reserve time in UTC" value={pool.observedUTC} mode="text" change={edit("observedUTC")}
      placeholder="YYYY-MM-DD HH:mm:ss" hint="Optional. This cannot authenticate a reserve snapshot."/>
    <button type="button" className="desk-link" onClick={()=>update({pool:undefined})}><Trash2 size={15}/>Remove pool inputs</button>
  </div>;
}

function PoolSearch({ label, search, update, share }: {
  label:string; search:NonNullable<SaleRisk["pool"]>["normalSearch"]; update:(value:number)=>void; share:number;
}) {
  return <div className="pool-search">
    <h4>{label}</h4>
    {!search.best ? <p>No eligible full fills with positive pool output.</p> : <>
      <p>{search.passing.toLocaleString("en-US")} of {search.tested.toLocaleString("en-US")} complete splits meet the floor.</p>
      <p>Highest net at {sizeLabel(search.best.sale.poolAmount)} SUI through the pool · <strong>{shortResult(search.best.sale)}</strong>.</p>
      <div className="actions">
        <button className="desk-link" disabled={search.best.shareBps===share}
          onClick={()=>update(search.best!.shareBps)}>Test highest net · {cutLabel(search.best.shareBps)}</button>
        {search.least && search.least.shareBps!==search.best.shareBps && <button className="desk-link" disabled={search.least.shareBps===share}
          onClick={()=>update(search.least!.shareBps)}>Test first pass · {cutLabel(search.least.shareBps)}</button>}
      </div>
    </>}
  </div>;
}

function PoolResults({ study, data, pool, update }: {
  study: SaleRisk; data: DeskCase; pool: PoolDraft; update: Props["update"];
}) {
  const result = study.pool!;
  const { current, stressed, boundary, providerCount, minimumShareBps } = result;
  const setShare = (value:number) => update({pool:{...pool,shareBps:String(value)}});
  return <div className="study-results">
    <Age data={data} study={study} pool/>
    <p>Pool spot before fees · <strong>{px(result.spot)} USDC/SUI</strong> ({percent(result.spotVsReferencePpm)} versus the reference).
      This alternative excludes the negotiated buyer and assumes separate liquidity.</p>
    <div className="study-outcomes">
      {data.source.kind!=="empty" && <Outcome label="Pool only" row={result.full}/>}
      {current && <Outcome label={current.bookAmount ? "Pool + book" : "Selected · pool only"} row={current} selected/>}
      {stressed && <Outcome label={cutLabel(result.exitBps)+" withdrawn"} row={stressed}/>}
    </div>
    {!current ? <p className="study-warning">The pool amount rounds to zero. Increase its share or reduce the allocation step.</p> : <>
      <dl className="stress-facts">
        <Fact label="Pool input">{sizeLabel(current.poolAmount)} SUI</Fact>
        <Fact label="Book request">{sizeLabel(current.bookAmount)} SUI</Fact>
        <Fact label="Pool output">{current.poolOutput === null ? "Unavailable" : cash(current.poolOutput)+" USDC"}</Fact>
        <Fact label="Pool fee effect">{current.feeEffect === null ? "—" : cash(current.feeEffect)+" USDC"}</Fact>
        <Fact label="Pool average">{current.poolAverage === null ? "—" : px(current.poolAverage)+" USDC/SUI"}</Fact>
        <Fact label="Curve impact">{percent(current.curveImpactPpm)}</Fact>
        <Fact label="Book after fee">{current.bookNet === null ? "Incomplete" : cash(current.bookNet)+" USDC"}</Fact>
        <Fact label="Combined costs">{cash(study.fixed+result.extraCost)} USDC</Fact>
      </dl>
      {current.reason === "depth" && <p className="study-warning">The book cannot fill the balance. At least {cutLabel(minimumShareBps)} must go through the pool to meet the size constraint alone.</p>}
      {current.reason === "minimum" && <p className="study-warning">The residual book order is below 1 SUI. Increase it or use the pool alone.</p>}
      {current.reason === "dust" && <p className="study-warning">The quote rounds below one millionth of a USDC. No pool fill counted.</p>}
      {current.reason === "capacity" && <p className="study-warning">A single Sui balance cannot hold this reserve plus the input. No pool fill counted.</p>}
      <p>{providerCount ? providerCount+" entered provider "+(providerCount===1?"share":"shares")+" total "+cutLabel(result.exitBps)+"." :
        "No provider shares supplied. The exit test uses the assumed "+cutLabel(result.exitBps)+" withdrawal."}{" "}
        The same fraction leaves both reserves before the sale. Book bids stay fixed.</p>
      {boundary && <p className="pool-boundary"><strong>{cutLabel(boundary.after.exitBps)} is the first withdrawal that breaks this split.</strong>{" "}
        At {cutLabel(boundary.before.exitBps)} the margin is {signedCash(boundary.before.margin!)} USDC.
        One bp later the result is {shortResult(boundary.after)}.</p>}
      {!current.passes && <p>The selected route already misses the floor without a withdrawal.</p>}
      {result.shifts && <details className="desk-method pool-price-test">
        <summary>Inspect price drop and exit
          {result.shifts.initial.firstFailure && " · first price failure at "+result.shifts.initial.firstFailure.dropBps+" bp"}
        </summary>
        <PoolStressView study={study}/>
      </details>}
    </>}
    {study.book.concentration.visible ? <>
      <PoolProfile result={result} choose={setShare}/>
      <PoolSearch label="Before withdrawal" search={result.normalSearch} update={setShare} share={Number(pool.shareBps)}/>
      <PoolSearch label="After withdrawal" search={result.stressedSearch} update={setShare} share={Number(pool.shareBps)}/>
    </> : <p>With no available bids, the only eligible pool allocation is 100%.
      {Number(pool.shareBps)!==10000 && <button className="desk-link" onClick={()=>setShare(10000)}>Use the whole pool route</button>}</p>}
    <details className="desk-method"><summary>Pool formula and limits</summary>
      <ol>
        <li>Effective input equals SUI sent times one minus the pool fee. Output equals the USDC reserve times effective input, divided by the SUI reserve plus effective input.</li>
        <li>Curve impact is the price loss against the initial spot before fees. Fee effect is the difference in output with and without the pool fee. Each venue rounds output down separately before fixed costs.</li>
        <li>Search 1 to 10,000 whole bp, counting each distinct positive stepped pool amount once. A nonzero book order must reach 1 SUI. Ties use the smaller pool amount.</li>
        <li>The model assumes exact proportional exits, no overlapping bids, no routing tax and no intervening trades. Both reserves must reach one base unit. The gross input plus the SUI reserve must fit a single Move balance. Check the actual venue and reserves independently.</li>
        <li>For a lower spot at the same reserve product, multiply USDC by the square root of the remaining price fraction and divide SUI by the same factor. The separate price test also reprices book bids. No fee accumulation is assumed during this hypothetical change.</li>
      </ol>
    </details>
  </div>;
}

export function PoolStudy({ study, draft, update, data }: Props & { data: DeskCase }) {
  const {pool} = draft;
  if (!pool) return <div className="pool-blank">
    <div><h3>Compare a constant-product pool</h3>
      <p>No AMM reserves are available in the order book. Enter a separate pool’s reserves and fee to model price impact, withdrawals and a split across the two venues. The desk sends no data to a pool.</p>
      <small>Use only SUI/USDC pools with a constant-product curve. No reserve or ownership data is assumed.</small>
    </div>
    <button className="btn btn-primary btn-sm" onClick={()=>update({pool:emptyPool()})}><Plus size={15}/>Add pool inputs</button>
  </div>;
  return <div className="study-alternative">
    <PoolFields pool={pool} update={update} noBids={data.source.kind==="empty"}/>
    {study?.pool ? <PoolResults study={study} data={data} pool={pool} update={update}/> :
      <p>Complete both reserves, the fee and the allocation to see estimates. Close this comparison with <b>Remove pool inputs</b> to use the book alone.</p>}
  </div>;
}
