import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  ATTACK_SCENARIOS,
  createDefaultPolicy,
  evaluatePolicy,
  normalizeSuiAddress,
  toBaseUnits,
  type AgentId,
  type DecisionKind,
  type PolicyDecision,
  type Proposal,
  type ReplayRecord,
  type SpendRecord,
  type VaultPolicy,
} from "../../../../packages/policy/src/index.ts";
import { syncEvidenceToApi } from "./api";
import { DEMO_VAULT_ID } from "./sui";

export type WorldMode = "citadel" | "ops";
export type District = "gate" | "treasury" | "tribunal" | "redteam" | "archive" | "execution";

export interface EvidenceRecord {
  id: string;
  kind: "proposal" | "attack" | "execution" | "tribunal";
  createdAt: number;
  title: string;
  summary: string;
  proposal: Proposal;
  decision: PolicyDecision;
  txDigest?: string;
  onChainVault?: string;
  explorerUrl?: string;
  walrusBlobId?: string;
  walrusUrl?: string;
}

export interface AgentNote {
  agentId: AgentId;
  note: string;
  confidence: "low" | "medium" | "high";
}

export interface TribunalRun {
  proposalId: string;
  stage: "idle" | "glacier" | "sentinel" | "router" | "ripple" | "archivist" | "verdict";
  notes: AgentNote[];
  decision: PolicyDecision | null;
}

export interface AttackResult {
  scenarioId: string;
  name: string;
  detected: boolean;
  failedRuleIds: string[];
  decision: DecisionKind;
  at: number;
}

interface CitadelState {
  mode: WorldMode;
  district: District;
  walletAddress: string | null;
  vaultId: string;
  policy: VaultPolicy;
  spendHistory: SpendRecord[];
  replayLog: ReplayRecord[];
  proposals: Proposal[];
  decisions: Record<string, PolicyDecision>;
  evidence: EvidenceRecord[];
  tribunal: TribunalRun;
  attackResults: AttackResult[];
  activeProposalId: string | null;
  lastTxDigest: string | null;
  lastExplorerUrl: string | null;
  apiStatus: { online: boolean; aiMode: string };

  setMode(mode: WorldMode): void;
  setDistrict(d: District): void;
  setWallet(addr: string | null): void;
  setVaultId(id: string): void;
  setApiStatus(status: { online: boolean; aiMode: string }): void;
  updatePolicy(patch: Partial<VaultPolicy>): void;
  togglePaused(): void;
  addProposal(p: Proposal): void;
  evaluate(p: Proposal, extra?: { spendHistory?: SpendRecord[]; replayLog?: ReplayRecord[] }): PolicyDecision;
  setTribunal(run: Partial<TribunalRun>): void;
  recordAttack(r: AttackResult, proposal?: Proposal, decision?: PolicyDecision): void;
  recordEvidence(entry: Omit<EvidenceRecord, "id" | "createdAt">): EvidenceRecord;
  attachWalrus(evidenceId: string, blobId: string, aggregatorUrl: string): void;
  setActiveProposal(id: string | null): void;
  recordExecution(p: Proposal, d: PolicyDecision, digest: string, explorerUrl: string, title: string): void;
  clearEvidence(): void;
  resetDemo(): void;
}

const SAFE_RECIPIENT = normalizeSuiAddress("0x" + "ab".repeat(32));
const SAFE_PACKAGE = normalizeSuiAddress("0x" + "11".repeat(32));

export const DEFAULT_POLICY: VaultPolicy = createDefaultPolicy({
  vaultId: "vault-demo",
  owner: normalizeSuiAddress("0x" + "00".repeat(32)),
  allowedRecipients: [SAFE_RECIPIENT],
  allowedPackages: [SAFE_PACKAGE],
});

let evCounter = 0;
function nextEvidenceId(): string {
  evCounter += 1;
  return `ev-${Date.now().toString(36)}-${evCounter.toString(36)}`;
}

type Persisted = Pick<
  CitadelState,
  "vaultId" | "policy" | "spendHistory" | "replayLog" | "evidence" | "attackResults" | "lastTxDigest" | "lastExplorerUrl"
>;

export const useCitadel = create<CitadelState>()(
  persist(
    (set, get) => ({
      mode: "citadel",
      district: "gate",
      walletAddress: null,
      vaultId: DEMO_VAULT_ID,
      policy: DEFAULT_POLICY,
      spendHistory: [],
      replayLog: [],
      proposals: [],
      decisions: {},
      evidence: [],
      tribunal: { proposalId: "", stage: "idle", notes: [], decision: null },
      attackResults: [],
      activeProposalId: null,
      lastTxDigest: null,
      lastExplorerUrl: null,
      apiStatus: { online: false, aiMode: "deterministic-local" },

      setMode: (mode) => set({ mode }),
      setDistrict: (district) => set({ district }),
      setWallet: (walletAddress) => set({ walletAddress }),
      setVaultId: (vaultId) => set({ vaultId }),
      setApiStatus: (apiStatus) => set({ apiStatus }),

      updatePolicy: (patch) =>
        set((s) => ({ policy: { ...s.policy, ...patch, updatedAt: Date.now() } })),

      togglePaused: () =>
        set((s) => ({ policy: { ...s.policy, paused: !s.policy.paused, updatedAt: Date.now() } })),

      addProposal: (p) => set((s) => ({ proposals: [p, ...s.proposals].slice(0, 50) })),

      evaluate: (p, extra) => {
        const s = get();
        const decision = evaluatePolicy({
          proposal: p,
          policy: s.policy,
          spendHistory: [...s.spendHistory, ...(extra?.spendHistory ?? [])],
          replayLog: [...s.replayLog, ...(extra?.replayLog ?? [])],
          now: Date.now(),
        });
        set((st) => ({ decisions: { ...st.decisions, [p.id]: decision } }));
        return decision;
      },

      setTribunal: (run) => set((s) => ({ tribunal: { ...s.tribunal, ...run } })),

      recordEvidence: (entry) => {
        const record: EvidenceRecord = {
          ...entry,
          id: nextEvidenceId(),
          createdAt: Date.now(),
          onChainVault: get().vaultId,
        };
        set((s) => ({ evidence: [record, ...s.evidence].slice(0, 120) }));
        void syncEvidenceToApi(record);
        return record;
      },

      attachWalrus: (evidenceId, blobId, aggregatorUrl) =>
        set((s) => ({
          evidence: s.evidence.map((e) =>
            e.id === evidenceId ? { ...e, walrusBlobId: blobId, walrusUrl: aggregatorUrl } : e,
          ),
        })),

      recordAttack: (r, proposal, decision) => {
        set((s) => ({
          attackResults: [r, ...s.attackResults.filter((a) => a.scenarioId !== r.scenarioId)].slice(0, 32),
        }));
        if (proposal && decision) {
          get().recordEvidence({
            kind: "attack",
            title: `Red-Team: ${r.name}`,
            summary: r.detected
              ? `Blocked by deterministic rule(s): ${r.failedRuleIds.join(", ")}.`
              : `Scenario returned ${r.decision}.`,
            proposal,
            decision,
          });
        }
      },

      setActiveProposal: (activeProposalId) => set({ activeProposalId }),

      recordExecution: (p, d, digest, explorerUrl, title) => {
        const record: EvidenceRecord = {
          id: nextEvidenceId(),
          kind: "execution",
          createdAt: Date.now(),
          title,
          summary: `Executed ${p.intent.action} on Sui Testnet.`,
          proposal: p,
          decision: d,
          txDigest: digest,
          onChainVault: get().vaultId,
          explorerUrl,
        };
        set((s) => ({
          evidence: [record, ...s.evidence].slice(0, 120),
          replayLog: [
            ...s.replayLog,
            { fingerprint: d.fingerprint, nonce: p.nonce, proposalId: p.id, at: Date.now() },
          ].slice(-200),
          spendHistory: [
            ...s.spendHistory,
            ...p.intent.commands
              .filter((c): c is Extract<typeof c, { kind: "transfer" }> => c.kind === "transfer")
              .map((c) => ({ asset: c.asset, amount: c.amount, at: Date.now(), proposalId: p.id })),
          ].slice(-200),
          lastTxDigest: digest,
          lastExplorerUrl: explorerUrl,
        }));
        void syncEvidenceToApi(record);
      },

      clearEvidence: () => set({ evidence: [], attackResults: [], spendHistory: [], replayLog: [] }),

      resetDemo: () =>
        set({
          vaultId: DEMO_VAULT_ID,
          policy: DEFAULT_POLICY,
          spendHistory: [],
          replayLog: [],
          proposals: [],
          decisions: {},
          evidence: [],
          attackResults: [],
          tribunal: { proposalId: "", stage: "idle", notes: [], decision: null },
          activeProposalId: null,
          lastTxDigest: null,
          lastExplorerUrl: null,
        }),
    }),
    {
      name: "lofi-citadel-v1",
      partialize: (s): Persisted => ({
        vaultId: s.vaultId,
        policy: s.policy,
        spendHistory: s.spendHistory,
        replayLog: s.replayLog,
        evidence: s.evidence,
        attackResults: s.attackResults,
        lastTxDigest: s.lastTxDigest,
        lastExplorerUrl: s.lastExplorerUrl,
      }),
    },
  ),
);

export const SAFE_ADDRESS = SAFE_RECIPIENT;
export const SAFE_PACKAGE_ID = SAFE_PACKAGE;

export { ATTACK_SCENARIOS, toBaseUnits };
export type { PolicyDecision, Proposal, VaultPolicy, DecisionKind, AgentId };
