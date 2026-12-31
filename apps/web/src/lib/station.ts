import { useMemo } from "react";
import { create } from "zustand";
import { archiveCommand, ledgerPosition, searchRecords, type PageTurn, type RecordFilter } from "./archiveView";
import { useCitadel } from "./store";
import { policyExamples } from "./examples";
import { useReviewStale } from "./rehearsal";
import type { StepIndex, TransferReading } from "../world/transferPath";

/** Do not leave reassuring marks on the map if the saved ledger has gone
 * away, the rules changed, or a time-dependent check has expired. */
export function useCouncilReview() {
  const review = useCitadel(s => s.review);
  const policy = useCitadel(s => s.policy);
  const unavailable = useCitadel(s => !!s.storageError);
  const stale = useReviewStale();
  return { review: stale || unavailable ? null : review, stale, unavailable, paused:policy.paused };
}

export const vaultSections = [
  { id:"local-limits", label:"Local SUI limits", short:"Limits" },
  { id:"local-recipients", label:"Approved recipients", short:"Recipients" },
  { id:"local-guardians", label:"Guardian permissions", short:"Guardians" },
  { id:"testnet-vault", label:"Testnet vault", short:"Testnet" },
] as const;

/** View-only scene state, deliberately separate from a wallet review.
 * Carries no bytes, approval, account or authority to submit. */
type StationState = {
  vaultSection: number;
  stage?: { id:string | null; reading:TransferReading; selected:StepIndex; seconds?: number };
  filter: RecordFilter;
  query: string;
};
const unfiltered = { filter:"all" as const, query:"" };
export const useStation = create<StationState>(() => ({ vaultSection:0, ...unfiltered }));
// Preserve list filters across view changes and record details, but discard
// the search text when leaving Archive. It can contain private addresses.
const stop = useCitadel.subscribe((state,previous) => {
  if (previous.district === "archive" && (state.district !== "archive" || state.home)) {
    useStation.setState(unfiltered);
  }
});
if (import.meta.hot) import.meta.hot.dispose(stop);

export function clearSearch() {
  useStation.setState(unfiltered);
}

export function focusSection(id: string, block:ScrollLogicalPosition = "start") {
  const district = useCitadel.getState().district;
  let frames = 0;
  const focus = () => {
    if (useCitadel.getState().district !== district) return;
    const el = document.getElementById(id);
    // A district panel can still be loading after its scene is visible.
    if (!el) {
      if (++frames < 12 && document.querySelector(".district-panel .pending")) requestAnimationFrame(focus);
      return;
    }
    el.focus({ preventScroll:true });
    el.scrollIntoView({block});
  };
  requestAnimationFrame(focus);
}

export function showVaultSection(index:number) {
  const section = vaultSections[index];
  if (!section) return;
  useStation.setState({ vaultSection:index });
  focusSection(section.id);
}

export function useTransferStage() {
  const id = useCitadel(s => (s.mode==="citadel"?s.worldReview?.id:undefined) ?? s.review?.evidenceId ?? null);
  return useStation(s => s.stage?.id === id ? s.stage : undefined);
}

/** Inspection can only select an explanation in the current Execution panel. */
export function showTransferStep(index: StepIndex, focus = false) {
  const { district, review, worldReview, mode } = useCitadel.getState();
  const { stage } = useStation.getState();
  if (district !== "execution" || !stage || stage.id !== ((mode==="citadel"?worldReview?.id:undefined) ?? review?.evidenceId ?? null)) return;
  if (stage.selected !== index) useStation.setState({stage:{...stage, selected:index}});
  if (focus) focusSection("transfer-step-"+index,"center");
}

export function showExample(index: number) {
  const {selectExample, selectedExample} = useCitadel.getState();
  const previous = policyExamples.findIndex(ex => ex.scenario.id === selectedExample);
  const example = policyExamples[index];
  selectExample(example?.scenario.id ?? null);
  focusSection(example ? "example-heading" : "policy-example-"+Math.max(0, previous),"nearest");
}

export function useArchiveResults() {
  const evidence = useCitadel(s => s.evidence);
  const query = useStation(s => s.query);
  const filter = useStation(s => s.filter);
  const records = useMemo(() => searchRecords(evidence,filter,query),[evidence,filter,query]);
  return { records, filter, query, filtered: records !== evidence };
}

export function useBook() {
  const { records,filtered } = useArchiveResults();
  const id = useCitadel(s => s.selectedEvidence);
  const events = useCitadel(s => s.archiveEvents);
  const unavailable = useCitadel(s => !!s.storageError);
  return ledgerPosition(records,id,events,filtered,unavailable);
}

export function turnPage(turn:PageTurn) {
  const { evidence, selectedEvidence, archiveEvents, setDistrict, selectEvidence } = useCitadel.getState();
  const { query, filter } = useStation.getState();
  const records = searchRecords(evidence,filter,query);
  const position = ledgerPosition(records,selectedEvidence,archiveEvents,records!==evidence,!!useCitadel.getState().storageError);
  const command = archiveCommand(position,turn);
  switch (command.kind) {
    case "review": setDistrict("tribunal"); return;
    case "recovery": document.querySelector<HTMLButtonElement>(".ledger-notice button[aria-haspopup=dialog]")?.focus(); return;
    case "clear": clearSearch(); selectEvidence(null); break;
    case "list": selectEvidence(null); break;
    case "record": selectEvidence(command.id); break;
    case "none": return;
  }
  focusSection("archive-heading");
}
