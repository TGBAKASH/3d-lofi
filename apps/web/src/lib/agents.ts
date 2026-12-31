import {
  detectMismatches, formatAmount, isValidSuiAddress, parseAmount, shortAddress, type AgentId, type PolicyDecision, type Proposal,
} from "../../../../packages/policy/src/index.ts";
import { sampleAddress } from "./addresses.ts";
import { singleSuiTransfer } from "./review.ts";

export interface AgentFinding {
  agentId: AgentId;
  title: string;
  summary: string;
  advisory: true;
}

export const guardianRoles = {
  GLACIER: "Proposal lead", SENTINEL: "Policy inspector", ROUTER: "Route analyst",
  RIPPLE: "Independent reviewer", ARCHIVIST: "Evidence keeper",
} as const;

/** Report the declared request, even when the proposed command differs.
 * Never infer a missing amount, address or authorization from a command. */
export function requestedPayment({ declared }: Proposal) {
  const { amount, asset, recipient, action } = declared;
  if (!amount || (parseAmount(amount) ?? 0n) <= 0n || !asset || !recipient || !isValidSuiAddress(recipient)) {
    return null;
  }
  const payment = formatAmount(amount, asset) + " " + asset + " to " + shortAddress(recipient);
  if (action === "transfer") return payment + ".";
  if (action === "swap") return "Illustrative swap with an input of up to " + payment + ". No quote or route was checked.";
  return null;
}

export function runAdvisory(proposal: Proposal, decision: PolicyDecision, evidenceId: string): AgentFinding[] {
  const legs = proposal.intent.commands.filter(c => c.kind === "transfer");
  const differences = detectMismatches(proposal).map(m => m.field).join(", ");
  const request = requestedPayment(proposal);
  const single = singleSuiTransfer(proposal);
  const hardStop = decision.failures.find(f => f.status === "fail");
  const claims = proposal.advisoryClaims?.length ? " Text claiming approval was ignored." : "";
  const extra = decision.requiresHumanApproval;
  const recipientCheck = decision.ruleResults.find(r => r.id === "RECIPIENT_ALLOWLIST")?.status;
  const comparison = !legs.length ? "There is no complete transfer to compare." : differences
    ? "The proposed command differs from the request. Check the " + differences + "."
    : !request || decision.failedRuleIds.includes("INFO_COMPLETENESS")
      ? "Complete the requested amount, asset and recipient before comparing."
      : recipientCheck === "fail" ? "The recipient is outside your approved list."
        : recipientCheck === "pass" ? "The amount and recipient match the request and the recipient is on your local list."
          : "No recipient check is available.";
  const route = !single ? "Only single matching SUI transfers can be simulated and sent here."
    : hardStop ? "Resolve the local checks before requesting a network simulation."
      : sampleAddress(single.to) ? "This example can be simulated. Wallet signing is disabled for sample addresses."
        : "No Testnet result yet. A simulation needs the connected account, exact amount and recipient.";
  const attention = hardStop?.detail ?? (!single
    ? "This is a local review only. It cannot proceed to wallet signing."
    : extra ? "This amount reaches your extra approval threshold. Check the exact amount and recipient."
      : "Within the local limits. A separate Testnet simulation is still required.");
  return [
    { agentId: "GLACIER", title: "What was requested", advisory: true, summary: request ?? "No complete payment was declared." },
    { agentId: "SENTINEL", title: "Recipient and amount", advisory: true, summary: comparison + claims },
    { agentId: "ROUTER", title: "Network readiness", advisory: true, summary: route },
    { agentId: "RIPPLE", title: "What needs attention", advisory: true, summary: attention },
    {
      agentId: "ARCHIVIST", title: "Review record", advisory: true,
      summary: "Record " + evidenceId.slice(-8) + " · " + decision.passedRuleIds.length +
        " checks passed. The Archive keeps this result separate from a confirmed transfer.",
    },
  ];
}
