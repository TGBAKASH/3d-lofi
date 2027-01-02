import type { AgentId } from "../../../../packages/policy/src/index.ts";
import { REVIEW_LIFETIME_MS } from "../lib/review.ts";
import type { EvidenceRecord } from "../lib/ledger.ts";
import type { WorldReview } from "../lib/store.ts";
import type { WalletReport } from "../lib/transferReceipt.ts";
import { NETWORK_SHORT } from "../lib/networkConfig.ts";

// A presentation of the current panel only. A step never grants permission
// to run a simulation, acknowledge an amount, or open a wallet.
export type Stage = "empty" | "unsupported" | "history" | "stale" | "blocked" | "offline" |
  "local" | "waiting" | "simulating" | "failed" | "simulated" | "acknowledge" | "ready" |
  "wallet" | "confirmed" | "walletFailed" | "unresolved" | "nodeSuccess" | "nodeFailed" | "expired";
export type StepTone = "idle" | "pending" | "notice" | "failed" | "passed";
export const stepNames = ["Request", "Dry run", "Wallet"] as const;
export const stepIndices = [0, 1, 2] as const;
export type StepIndex = typeof stepIndices[number];
export type TransferStep = { tone: StepTone; label: string; detail: string };
export type TransferReading = {
  summary: string;
  initial: StepIndex;
  destination: "gate" | "tribunal" | "execution-status" | "execution-review";
  steps: [TransferStep, TransferStep, TransferStep];
};

export const reviewDuration = REVIEW_LIFETIME_MS / 1_000;
export function reviewSeconds(stage:Stage, at:number|undefined, now:number) {
  if (stage !== "ready" && stage !== "simulated" && stage !== "acknowledge") return;
  if (at === undefined || at < 0 || !Number.isSafeInteger(at) || !Number.isSafeInteger(now)) return;
  const elapsed = now-at;
  if (elapsed < 0 || elapsed >= REVIEW_LIFETIME_MS) return;
  return Math.ceil((REVIEW_LIFETIME_MS-elapsed)/1000);
}

export function outcomeStage({recordId,result}: {recordId:string; result:WalletReport},
  evidence: readonly EvidenceRecord[]): Stage {
  const digest = result.status === "unresolved" ? result.expectedDigest : result.digest;
  const matches = evidence.filter(record => record.id === recordId);
  const saved = matches.length === 1 && matches[0];
  if (saved && saved.nodeRead) {
    if (saved.kind === "execution" && saved.nodeRead.status === "success" && saved.txDigest === digest) return "nodeSuccess";
    if (saved.kind === "handoff" && saved.nodeRead.status === "failed" && saved.expectedDigest === digest) return "nodeFailed";
  }
  return result.status === "success" ? "confirmed" : result.status === "failed" ? "walletFailed" : "unresolved";
}

const idleRun: TransferStep = {
  tone:"idle", label:"On hold", detail:"A single SUI payment must first pass local review. A dry run only estimates effects on " + NETWORK_SHORT + ".",
};
const locked: TransferStep = {
  tone:"idle", label:"Locked", detail:"Only a fresh, matching " + NETWORK_SHORT + " simulation can open the way to wallet review.",
};
const sampleOnly: TransferStep = {
  tone:"idle", label:"Restricted", detail:"Signing is disabled for reserved test addresses.",
};
const passedRun: TransferStep = {
  tone:"passed", label:"Passed", detail:"The dry run matched this payment. The estimated balance changes include gas. No payment was sent by the simulation.",
};

/** The same three readouts drive the physical keys and their keyboard
 * equivalents. Report an outcome even after the resulting spend has changed
 * local limits, without turning its earlier checks into a new approval. */
export function transferReading({ stage, approval, sample, blockedBy }: {
  stage: Stage; approval?: boolean; sample?: boolean; blockedBy?: AgentId;
}): TransferReading {
  const request = (summary: string, step: TransferStep): TransferReading => ({
    summary, initial:0, destination:stage === "empty" ? "gate" : "tribunal",
    steps:[step, idleRun, locked],
  });
  const local: TransferStep = approval
    ? { tone:"notice", label:"Threshold", detail:"This amount reaches the local approval threshold. A real payment needs a separate acknowledgment after simulation." }
    : { tone:"passed", label:"Checked", detail:"The Tribunal found this request within the local rules. Network effects and fees are checked separately." };
  const run = (summary: string, step: TransferStep): TransferReading => ({
    summary, initial:1, destination:stage === "offline" ? "execution-review" : "execution-status",
    steps:[local, step, sample ? sampleOnly : locked],
  });
  const wallet = (summary: string, step: TransferStep): TransferReading => ({
    summary, initial:2, destination:"execution-status", steps:[local, passedRun, step],
  });
  const reported = (summary: string, step: TransferStep): TransferReading => ({
    summary, initial:2, destination:"execution-status",
    steps:[
      { tone:"idle", label:"Earlier", detail:"The original check applied to the request reviewed at that time. Inspect the wallet result before any further action." },
      { tone:"idle", label:"Earlier", detail:"An earlier estimate cannot establish whether a payment went through. Check the wallet result and transaction digest." },
      step,
    ],
  });

  switch (stage) {
    case "empty": return request("Choose a transfer", {
      tone:"idle", label:"Choose", detail:"Start in the transfer lab or have Tribunal check one SUI payment.",
    });
    case "unsupported": return request("Review only", {
      tone:"notice", label:"Review only", detail:"Only one SUI payment matching the declared amount and recipient can continue here.",
    });
    case "history": return request("History unavailable", {
      tone:"notice", label:"Paused", detail:"Restore saved activity before relying on a local spending check.",
    });
    case "stale": return request("Recheck in Tribunal", {
      tone:"notice", label:"Outdated", detail:"The rules, activity or timing changed. Return to Tribunal to reassess this request.",
    });
    case "blocked": return request("Review only", {
      tone:"failed", label:"Blocked", detail:blockedBy
        ? "Local review stopped this payment. " + blockedBy + " shows a failed check in Tribunal."
        : "Local review stopped this payment. Inspect the failed checks in Tribunal.",
    });
    case "offline": return run("Wallet disconnected", {
      tone:"idle", label:"Waiting", detail:"A " + NETWORK_SHORT + " account supplies the sender and gas for a dry run. Connecting does not submit a payment.",
    });
    case "local": return run("Review recipient", {
      tone:"notice", label:"On hold", detail:"Check the sender and recipient below. A dry run needs two distinct, valid accounts.",
    });
    case "waiting": return run("Simulation required", {
      tone:"pending", label:"Required", detail:"Use the " + NETWORK_SHORT + " simulation below to estimate the recipient amount, wallet balance change and fee.",
    });
    case "simulating": return run("Simulating", {
      tone:"pending", label:"Running", detail:"Waiting for " + NETWORK_SHORT + " to return the effects of this exact payment. No signature is required.",
    });
    case "failed": return run("Check simulation", {
      tone:"failed", label:"Check", detail:"Citadel could not verify a successful dry run for this payment. Check the " + NETWORK_SHORT + " response below.",
    });
    case "expired": return run("Simulate again", {
      tone:"notice", label:"Expired", detail:"The earlier estimate is out of date. A fresh dry run is required for wallet review.",
    });
    case "simulated": return wallet("Simulation only", sample ? sampleOnly : locked);
    case "acknowledge": return wallet("Check the amount", {
      tone:"notice", label:"Check", detail:"Check the amount, recipient and estimated cost below. Acknowledgment is local and leaves signing to you.",
    });
    case "ready": return wallet("Verified review available", {
      tone:"notice", label:"Review", detail:"The rehearsal is complete. Continue to Verified transfers for fresh policy and network checks before signing.",
    });
    case "wallet": return reported("Wallet pending", {
      tone:"pending", label:"Pending", detail:"A wallet request is outstanding. Wait for its result before taking further action.",
    });
    case "confirmed": return reported("Wallet reported success", {
      tone:"passed", label:"Success", detail:"The wallet returned matching success effects on " + NETWORK_SHORT + ". Use the reported digest below to verify the transaction.",
    });
    case "walletFailed": return reported("Wallet reported failure", {
      tone:"failed", label:"Failed", detail:"The wallet reported failed effects on " + NETWORK_SHORT + ". Gas may still have been charged.",
    });
    case "nodeSuccess": return reported("Saved " + NETWORK_SHORT + " success", {
      tone:"passed", label:NETWORK_SHORT + " OK", detail:"The saved " + NETWORK_SHORT + " lookup matched this payment. Open the receipt to inspect the recorded time and checkpoint.",
    });
    case "nodeFailed": return reported("Saved " + NETWORK_SHORT + " failure", {
      tone:"failed", label:"Failed", detail:"The saved " + NETWORK_SHORT + " lookup found a failed transaction. Only gas changed. Open the receipt for details.",
    });
    case "unresolved": return reported("Outcome unknown", {
      tone:"notice", label:"Unknown", detail:"The payment may have gone through. Check wallet activity before making another attempt.",
    });
  }
}

export function transferSnapshot(c:WorldReview):TransferReading {
  const stages=new Set(c.timeline?.map(r=>r.phase));
  const dry=stages.has("AWAITING_APPROVAL");
  const simulated=stages.has("SIMULATING");
  const changed=!!c.changed;
  const state=c.phase;
  const step:StepIndex=dry?2:simulated?1:0;
  const request:TransferStep=simulated?{tone:"passed",label:"Checked",detail:"The original bytes and policy qualified for a simulation."}:
    {tone:state==="FAILED"?"failed":state==="DRAFT"?"idle":"notice",label:state==="FAILED"?"Blocked":"Review",detail:c.reason??"Check the journal."};
  const run:TransferStep=dry?{tone:"passed",label:"Matched",detail:"The dry run matched this request."+(c.fee?" Net fee estimate · "+c.fee:"")}:
    !simulated?{tone:"idle",label:"None",detail:"This review did not reach simulation."}:
    {tone:state==="SIMULATING"?"pending":"failed",label:state==="SIMULATING"?"Running":"Stopped",detail:c.reason??"Check the simulation."};
  const tone:StepTone=state==="FAILED"||changed?"failed":state==="CONFIRMED"?"passed":c.stale||c.declined?"notice":
    state==="SIGNED"||state==="SUBMITTED"?"pending":state==="APPROVED"||state==="AWAITING_APPROVAL"?"notice":"idle";
  const labels:Partial<Record<WorldReview["phase"],string>>={AWAITING_APPROVAL:"Review",APPROVED:"Approved",SIGNED:"Signed",SUBMITTED:"Pending",
    CONFIRMED:"Final",FAILED:"Failed",CANCELLED:"Closed",EXPIRED:"Expired"};
  const stopped=state==="FAILED" && !stages.has("SIGNED") && !stages.has("SUBMITTED");
  const label=changed?"Changed":c.stale?"Stale":c.declined?"Declined":stopped?"Locked":labels[state]??"Locked";
  return {initial:step,destination:"execution-status",summary:c.stale?"Refresh needed":c.declined?"Wallet declined":stopped?"Stopped":label,
    steps:[request,run,{tone:stopped?"idle":tone,label,detail:stopped?"No signature or submission was requested.":c.reason??"Check the journal."}]};
}
