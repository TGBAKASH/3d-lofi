import { create } from "zustand";
import {
  createDefaultPolicy, DAY, formatAmount, normalizeSuiAddress,
  type AgentId, type DecisionKind, type PolicyDecision, type Proposal, type VaultPolicy,
} from "../../../../packages/policy/src/index.ts";
import {
  LEDGER_KEY, evidenceProposal, ledgerSnapshot, recordSpend, retainEvidence,
  type AttackResult, type EvidenceRecord, type Ledger,
} from "./ledger.ts";
import { createLedgerStorage, type RecoveryAction, type RecoveryCopy, type RecoveryStatus } from "./ledgerRecovery.ts";
import { historyAhead, localReview, reviewContextKey } from "./review.ts";
import { applyWalletReport, reconcileReceipt } from "./receiptHistory.ts";
import type { NodeReceipt, WalletReport } from "./transferReceipt.ts";
import type { ExampleResult } from "./examples.ts";
import { SAMPLE_RECIPIENT } from "./addresses.ts";
import { DEMO_VAULT_ID } from "./sui";
import { offline, type ApiStatus } from "./api.ts";

export type WorldMode = "citadel" | "ops";
export const districts = ["gate", "treasury", "tribunal", "redteam", "archive", "execution"] as const;
export type District = typeof districts[number];
export type ReviewSource = "instruction" | "lab" | "example" | "archive";
/** Read-only visual projection. No evidence or wallet authority flows back from the scene. */
export interface WorldReview {
  phase: "DRAFT" | "ANALYSING" | "POLICY_CHECK" | "SIMULATING" | "AWAITING_APPROVAL" |
    "APPROVED" | "SIGNED" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "EXPIRED" | "CANCELLED";
  findings: Partial<Record<AgentId, "active" | "clear" | "attention" | "blocked" | "unknown">>;
  label: string;
  id?:string; version?:number; source?:"team"|"local"; observedAt?:number; refreshBy?:number; stale?:boolean;
  reason?:string; amount?:string; exposure?:string; available?:string; fee?:string; policyVersion?:number;
  availableFraction?:number;
  pause?:boolean; changed?:boolean; declined?:boolean;
  notes?:Partial<Record<AgentId,{title:string;summary:string}>>;
  timeline?:{phase:WorldReview["phase"];message:string;at:number}[];
}
export interface Review {
  proposal: Proposal;
  decision: PolicyDecision;
  notes: string[];
  source: ReviewSource;
  evidenceId: string;
  contextKey: string;
}

export function openDistrict(mode: WorldMode, district: District) {
  window.location.hash = `${mode}/${district}`;
}

function route() {
  const [mode, district] = window.location.hash.slice(1).split("/");
  return {
    home: !["ops","citadel","risk","control","verify","glacier"].includes(mode ?? ""),
    glacier: mode === "glacier" ? window.location.hash.slice(1) : null,
    verify: mode === "verify",
    desk: mode === "risk",
    control: mode === "control",
    mode: (mode === "citadel" ? "citadel" : "ops") as WorldMode,
    district: districts.find(id => id === district) ?? "gate",
  };
}

type Entry = Omit<EvidenceRecord, "id" | "createdAt">;
interface CitadelState extends Ledger {
  glacier: string | null;
  home: boolean;
  desk: boolean;
  control: boolean;
  verify: boolean;
  mode: WorldMode;
  district: District;
  walletAddress: string | null;
  walletPending: boolean;
  apiStatus: ApiStatus;
  storageError: string | null;
  worldReview: WorldReview | null;
  recovery: RecoveryStatus | null;
  review: Review | null;
  selectedEvidence: string | null;
  archiveEvents: boolean;
  selectedExample: string | null;
  guardian: AgentId | null;
  motion: boolean;
  setMotion(enabled: boolean): void;
  setGuardian(id: AgentId | null): void;
  setMode(mode: WorldMode): void;
  setDistrict(district: District): void;
  setWallet(addr: string | null): void;
  setVaultId(id: string): void;
  setApiStatus(status: CitadelState["apiStatus"]): void;
  updatePolicy(patch: Partial<VaultPolicy>): void;
  togglePaused(): void;
  inspect(proposal: Proposal, notes: string[], source: ReviewSource): void;
  selectEvidence(id: string | null): void;
  showEvents(value: boolean): void;
  selectExample(id: string | null): void;
  recordExamples(examples: ExampleResult[]): void;
  recordEvidence(entry: Entry): EvidenceRecord;
  recordExecution(proposal: Proposal, decision: PolicyDecision, digest: string): boolean;
  finishHandoff(request: EvidenceRecord, result: WalletReport): boolean;
  saveReceipt(record: EvidenceRecord, read: NodeReceipt): boolean;
  attachWalrus(record: EvidenceRecord, blobId: string, aggregatorUrl: string): boolean;
}

export const SAFE_ADDRESS = SAMPLE_RECIPIENT;
export const SAFE_PACKAGE_ID = normalizeSuiAddress("0x" + "11".repeat(32));
export const DEFAULT_POLICY = createDefaultPolicy({
  vaultId: "vault-demo", owner: normalizeSuiAddress("0x0"),
  allowedRecipients: [SAFE_ADDRESS], allowedPackages: [SAFE_PACKAGE_ID],
});

const initial: Ledger = {
  vaultId: DEMO_VAULT_ID, policy: DEFAULT_POLICY,
  spendHistory: [], replayLog: [], evidence: [], attackResults: [],
};
const storageMessage = "Saved history is unavailable. Wallet review and saving are paused.";
const storage = createLedgerStorage(initial);
const ledger = storage.load() ?? initial;
function storageStatus() {
  const recovery = storage.status;
  const storageError = recovery?.copies.includes("tab")
    ? "Saved history is unavailable. Keep this tab open to recover unsaved changes. Wallet review is paused."
    : recovery ? storageMessage : null;
  return { storageError, recovery };
}

const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
function makeEvidence(entry: Entry): EvidenceRecord {
  return { ...entry, proposal: evidenceProposal(entry.proposal), id: "ev-" + crypto.randomUUID(), createdAt: Date.now() };
}

export const useCitadel = create<CitadelState>()((set, get) => ({
  ...ledger, ...route(), ...storageStatus(),
  worldReview: null,
  review: null, selectedEvidence: null, archiveEvents: false, selectedExample: null, guardian: null, walletAddress: null, walletPending: false,
  motion: !motionQuery.matches,
  apiStatus: offline,
  setMotion: motion => set({ motion }),
  setGuardian: guardian => set({ guardian }),
  setMode: mode => openDistrict(mode, get().district),
  setDistrict: district => openDistrict(get().mode, district),
  setWallet: walletAddress => set({ walletAddress }),
  setVaultId: vaultId => { if (ledgerCurrent()) set({ vaultId }); },
  // A successful health check usually returns an identical status. Do not
  // repaint the avatar or a paused scene just because a minute has elapsed.
  setApiStatus: apiStatus => {
    if (JSON.stringify(apiStatus) !== JSON.stringify(get().apiStatus)) set({ apiStatus });
  },
  updatePolicy: patch => {
    if (!ledgerCurrent()) return;
    set(s => ({
      policy: { ...s.policy, ...patch, updatedAt: Math.min(8.64e15, Math.max(Date.now(), s.policy.updatedAt + 1)) },
      attackResults: [],
    }));
  },
  togglePaused: () => get().updatePolicy({ paused: !get().policy.paused }),
  selectEvidence: selectedEvidence => set({ selectedEvidence, archiveEvents: false }),
  showEvents: archiveEvents => set({ archiveEvents }),
  selectExample: selectedExample => set({ selectedExample }),

  inspect: (input, notes, source) => {
    if (historyAhead(get(),Date.now())) return;
    const proposal = { ...input, simulation: undefined };
    const decision = localReview(get(), proposal, Date.now());
    const leg = proposal.intent.commands.find(c => c.kind === "transfer");
    const title = proposal.intent.action === "swap" ? "Swap example" : leg
      ? `Transfer · ${formatAmount(leg.amount, leg.asset)} ${leg.asset}` : "Incomplete request";
    const record = get().recordEvidence({
      kind: "tribunal", title, proposal, decision,
      summary: decision.failures[0]?.detail ?? "Within the local policy. No network simulation.",
    });
    set({
      review: { proposal, decision, notes, source, evidenceId: record.id, contextKey: reviewContextKey(get()) },
      worldReview: null,
      guardian: null,
      selectedEvidence: null, archiveEvents: false,
    });
  },
  recordEvidence: entry => {
    const record = makeEvidence(entry);
    // A temporary rehearsal must not displace an archived transfer or become
    // a saved review when an unrelated, interrupted save is retried.
    if (ledgerCurrent()) set(s => ({ evidence: retainEvidence([record, ...s.evidence]) }));
    return record;
  },
  recordExamples: examples => {
    if (!examples.length || !ledgerCurrent()) return;
    const evidence = examples.map(({ result, proposal, decision }) => makeEvidence({
      kind: "attack", title: `Policy example · ${result.name}`,
      summary: result.detected ? "The expected local rule blocked this example." : "This example differed from the default expectation.",
      proposal, decision,
    }));
    const results = examples.map(({ result }, i) => ({ ...result, evidenceId: evidence[i]!.id }));
    const updated = new Set(results.map(result => result.scenarioId));
    set(s => ({
      attackResults: [...results, ...s.attackResults.filter(a => !updated.has(a.scenarioId))],
      evidence: retainEvidence([...evidence, ...s.evidence]),
    }));
  },
  recordExecution: (proposal, decision, digest) => {
    const record = makeEvidence({
      kind: "execution", title: "Wallet transfer · Sui Testnet",
      summary: "The connected wallet returned successful Testnet effects.", proposal, decision, txDigest: digest,
    });
    set(s => recordSpend(s, record));
    const state = get();
    return !state.storageError && (state.replayLog.some(row => row.txDigest === digest) ||
      state.evidence.some(e => e.kind === "execution" && e.txDigest === digest));
  },
  finishHandoff: (request, result) => {
    set(s => applyWalletReport(s, request, result, Date.now()));
    const state = get();
    const digest = result.status === "unresolved" ? result.expectedDigest : result.digest;
    if (state.storageError) return false;
    if (result.status === "success") return state.replayLog.some(r => r.txDigest === digest);
    return state.evidence.some(e => e.id === request.id && e.kind === "handoff" && e.expectedDigest === digest);
  },
  saveReceipt: (record, read) => {
    if (get().walletPending || !ledgerCurrent()) return false;
    const next = reconcileReceipt(get(), record, read, Date.now());
    if (next === get()) return false;
    set(ledgerSnapshot(next));
    return evidenceSaved(get(), record.id);
  },
  attachWalrus: (record, walrusBlobId, walrusUrl) => {
    const state = get();
    if (record.walrusBlobId || !state.evidence.includes(record) || !evidenceSaved(state,record.id) || !ledgerCurrent()) return false;
    set(s => ({
      evidence: s.evidence.map(e => e === record ? { ...e, walrusBlobId, walrusUrl } : e),
    }));
    return evidenceSaved(get(),record.id) && get().evidence.some(e => e.id === record.id && e.walrusBlobId === walrusBlobId);
  },
}));

// Persist only ledger changes. Never serialize an active request, acknowledgement,
// transaction bytes, connected account or wallet state.
let restoring = false;
const unsubscribe = useCitadel.subscribe((next, previous) => {
  if (restoring) return;
  const snapshot = ledgerSnapshot(next);
  if (!(Object.keys(snapshot) as (keyof Ledger)[]).some(k => previous[k] !== snapshot[k])) return;
  if (storage.save(snapshot)) return;
  // Reject malformed edits immediately. Valid unsaved changes stay available
  // as a private snapshot, including an already confirmed transfer.
  const rollback = storage.status?.reason === "invalid" ? ledgerSnapshot(previous) : undefined;
  restore(rollback);
});

export function ledgerCurrent() {
  if (useCitadel.getState().storageError) return false;
  if (storage.current()) return true;
  useCitadel.setState(storageStatus());
  return false;
}

/** For rendering a verified, unique Archive link. Before sending anything
 * externally, also use ledgerCurrent() to catch missed cross-tab updates. */
export function evidenceSaved(state: Pick<CitadelState, "evidence" | "storageError">, id: string) {
  return !state.storageError && state.evidence.filter(item => item.id === id).length === 1;
}

function restore(data?: Ledger, endReview = false) {
  restoring = true;
  try {
    useCitadel.setState({ ...data, ...storageStatus(), ...(endReview ? { review: null } : {}) });
  } finally { restoring = false; }
}

export function recoveryCopy(issue: RecoveryStatus, which: RecoveryCopy) {
  return storage.recoveryCopy(issue, which);
}

/** Never retry a save while a wallet request is outstanding. A response can
 * change the data we need to preserve before the request finishes. */
export function retryRecovery(issue: RecoveryStatus, action: RecoveryAction) {
  const state = useCitadel.getState();
  if (state.walletPending || !issue || issue !== state.recovery) return false;
  const data = storage.retry(issue, action);
  restore(data ?? undefined, !!data);
  return !!data;
}

function syncStorage(event: StorageEvent) {
  if (event.key !== LEDGER_KEY && event.key !== null) return;
  if (useCitadel.getState().storageError) return;
  restore(storage.load() ?? undefined);
}
function syncRoute() {
  const next = route();
  // Return to browser records when leaving Archive. Public Testnet event
  // queries require an explicit choice on each visit.
  useCitadel.setState(next.home || next.district !== "archive" ? { ...next, archiveEvents: false } : next);
}
function syncMotion() { useCitadel.setState({ motion: !motionQuery.matches }); }
window.addEventListener("hashchange", syncRoute);
window.addEventListener("storage", syncStorage);
motionQuery.addEventListener("change", syncMotion);
if (import.meta.hot) import.meta.hot.dispose(() => {
  unsubscribe();
  window.removeEventListener("hashchange", syncRoute);
  window.removeEventListener("storage", syncStorage);
  motionQuery.removeEventListener("change", syncMotion);
});

export function activeSpend(spends: Ledger["spendHistory"], now: number) {
  return spends.filter(s => s.at <= now && s.at > now - DAY && s.asset === "SUI")
    .reduce((total, s) => total + BigInt(s.amount), 0n);
}

export type { AgentId, AttackResult, EvidenceRecord, DecisionKind, PolicyDecision, Proposal, VaultPolicy };
