import {
  AGENT_IDS, ASSETS, formatAmount, instructionAmount, isValidSuiAddress, normalizeSuiAddress,
  parseInstruction, type AgentId, type Proposal,
} from "../../../../packages/policy/src/index.ts";

export interface InstructionFields {
  agent: AgentId;
  amount: string;
  asset: string;
  recipient: string;
}

/** Only a single, matching typed transfer may be revised in place. Do not
 * extract a plausible-looking leg from a swap, example or altered request. */
export function editableInstruction({ source, proposal }: { source: string; proposal: Proposal }): InstructionFields | null {
  const { declared, intent, agentId } = proposal;
  const [leg] = intent.commands;
  if (source !== "instruction" || proposal.advisoryClaims?.length || proposal.simulation ||
      declared.action !== "transfer" || intent.action !== "transfer" ||
      intent.commands.length !== 1 || leg?.kind !== "transfer" ||
      !AGENT_IDS.includes(agentId) || !Object.hasOwn(ASSETS, leg.asset) ||
      declared.asset !== leg.asset || declared.amount !== leg.amount ||
      !declared.recipient || !isValidSuiAddress(declared.recipient) || !isValidSuiAddress(leg.to) ||
      normalizeSuiAddress(declared.recipient) !== normalizeSuiAddress(leg.to)) return null;
  const amount = formatAmount(leg.amount, leg.asset);
  if (instructionAmount(amount, leg.asset).amount !== leg.amount) return null;
  return { agent: agentId, amount, asset: leg.asset, recipient: normalizeSuiAddress(leg.to) };
}

export interface InstructionChange {
  label: "Payment" | "Recipient" | "Guardian";
  before: string;
  after: string;
}

/** Previewing a field change does not create a proposal or resolve an alias.
 * Keep the full address from the checked instruction, even when treasury moves. */
export function previewEdit(original: InstructionFields, fields: InstructionFields) {
  const { asset, agent } = fields;
  const changes: InstructionChange[] = [];
  const { amount, error } = instructionAmount(fields.amount, asset);
  const recipient = isValidSuiAddress(fields.recipient) ? normalizeSuiAddress(fields.recipient) : null;
  const payment = amount && formatAmount(amount, asset);
  if (payment && (asset !== original.asset || payment !== original.amount)) {
    changes.push({ label: "Payment", before: original.amount + " " + original.asset, after: payment + " " + asset });
  }
  if (recipient && recipient !== original.recipient) {
    changes.push({ label: "Recipient", before: original.recipient, after: recipient });
  }
  if (agent !== original.agent) changes.push({ label: "Guardian", before: original.agent, after: agent });
  return {
    changes, recipient, amountError: error,
    valid: !!payment && !!recipient && AGENT_IDS.includes(agent) && changes.length > 0,
  };
}

/** Create a new ID and nonce on explicit submission only. Resolve neither a
 * treasury alias nor a package from any previous or newly supplied policy. */
export function revisedInstruction(original: InstructionFields, fields: InstructionFields, vaultId: string) {
  const { valid, recipient } = previewEdit(original, fields);
  if (!valid || !recipient) return null;
  const next = parseInstruction(`Send ${fields.amount.trim()} ${fields.asset} to ${recipient}`, {
    vaultId, safeRecipient: "", safePackage: "", agentId: fields.agent,
  });
  return next.kind === "transfer" ? next : null;
}
