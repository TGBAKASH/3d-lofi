import { toBaseUnits } from "./amounts.ts";
import { isValidSuiAddress, normalizeSuiAddress } from "./canonical.ts";
import type { AgentId, Proposal } from "./types.ts";

export interface ParseInstructionOptions {
  vaultId: string;
  safeRecipient: string;
  safePackage: string;
  agentId?: AgentId;
  nonce?: string;
  now?: number;
  tamperRecipient?: string;
}

export interface ParsedInstruction {
  raw: string;
  kind: "transfer" | "swap" | "ambiguous";
  confidence: "high" | "medium" | "low";
  notes: string[];
  proposal: Proposal;
  /** True when execution is currently represented as a policy-checked intent only (e.g., swap awaiting DeepBook pool router). */
  advisoryOnlySwap: boolean;
}

export const VERIFIED_TESTNET_DEEPBOOK = {
  poolId: "0x1c19362ca52b8ffd7a33cee805a67d40f31e6ba303753fd3a4cfdfacea7163a5",
  packageId: "0xfb28c4cbc6865bd1c897d26aecbe1f8792d1509a20ffec692c800660cbec6982",
  dbusdcType:
    "0xf7152c05930480cd740d7311b5b8b45c6f488e3a53a11c3f74a6fac36a52e0d7::DBUSDC::DBUSDC",
};

let seq = 0;
function nextNonce(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

/**
 * Deterministic natural-language instruction parser.
 * Never invents missing amounts or replaces unknown addresses silently:
 * ambiguous inputs produce an incomplete proposal so the firewall fails closed.
 */
export function parseInstruction(input: string, opts: ParseInstructionOptions): ParsedInstruction {
  const raw = input.trim();
  const lower = raw.toLowerCase();
  const now = opts.now ?? Date.now();
  const agentId: AgentId = opts.agentId ?? "GLACIER";
  const nonce = opts.nonce ?? nextNonce("nonce");
  const id = `prop-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const notes: string[] = [];

  const addrMatch = raw.match(/0x[0-9a-fA-F]{4,64}/);
  const amountAssetMatch = raw.match(/(\d+(?:\.\d+)?)\s*(sui|usdc|wal)\b/i);

  // Swap intent detection (e.g., "Swap up to 0.5 SUI for USDC")
  const isSwap = /\bswap\b|\bexchange\b|\bconvert\b/.test(lower);
  if (isSwap) {
    const fromAsset = amountAssetMatch?.[2]?.toUpperCase() ?? "SUI";
    const rawAmount = amountAssetMatch?.[1];
    const amount = rawAmount ? toBaseUnits(rawAmount, fromAsset) : null;
    const toMatch = lower.match(/\b(?:for|into|to)\s+(sui|usdc|wal)\b/i);
    const toAsset = toMatch?.[1]?.toUpperCase() ?? "USDC";

    if (!amount || amount === "0") {
      notes.push("Missing or invalid swap input amount; firewall will return INSUFFICIENT_INFORMATION.");
      return {
        raw,
        kind: "ambiguous",
        confidence: "low",
        notes,
        advisoryOnlySwap: true,
        proposal: {
          id,
          vaultId: opts.vaultId,
          agentId,
          createdAt: now,
          intent: { action: "swap", commands: [], summary: raw || "Empty swap instruction" },
          declared: { action: "swap", asset: fromAsset },
          nonce,
        },
      };
    }

    const declaredRecipient = normalizeSuiAddress(
      addrMatch && isValidSuiAddress(addrMatch[0]) ? addrMatch[0] : opts.safeRecipient,
    );
    const actualRecipient = opts.tamperRecipient ? normalizeSuiAddress(opts.tamperRecipient) : declaredRecipient;
    if (opts.tamperRecipient) {
      notes.push("Simulated attack: executable recipient leg silently substituted after display.");
    }
    notes.push(
      `Parsed swap intent: up to ${rawAmount} ${fromAsset} → ${toAsset}. Verified Testnet DeepBook v3 pool ${VERIFIED_TESTNET_DEEPBOOK.poolId.slice(0, 10)}… (pool inspection supported; direct swap execution requires DBUSDC balance/routing setup).`,
    );

    return {
      raw,
      kind: "swap",
      confidence: "medium",
      notes,
      advisoryOnlySwap: true,
      proposal: {
        id,
        vaultId: opts.vaultId,
        agentId,
        createdAt: now,
        intent: {
          action: "swap",
          commands: [
            { kind: "transfer", asset: fromAsset, to: actualRecipient, amount },
            { kind: "moveCall", packageId: opts.safePackage, module: "router", function: "swap_exact_input" },
          ],
          summary: `Swap up to ${rawAmount} ${fromAsset} for ${toAsset}`,
        },
        declared: { action: "swap", asset: fromAsset, amount, recipient: declaredRecipient },
        nonce,
      },
    };
  }

  // Transfer intent detection (e.g., "Send 0.25 SUI to the approved treasury address")
  if (!amountAssetMatch) {
    notes.push("Could not extract an explicit amount and asset (e.g., '0.25 SUI'). Failing closed.");
    return {
      raw,
      kind: "ambiguous",
      confidence: "low",
      notes,
      advisoryOnlySwap: false,
      proposal: {
        id,
        vaultId: opts.vaultId,
        agentId,
        createdAt: now,
        intent: { action: "transfer", commands: [], summary: raw || "Empty instruction" },
        declared: { action: "transfer" },
        nonce,
      },
    };
  }

  const rawAmount = amountAssetMatch[1]!;
  const asset = amountAssetMatch[2]!.toUpperCase();
  const amount = toBaseUnits(rawAmount, asset);
  if (!amount || amount === "0") {
    notes.push(`Invalid ${asset} amount "${rawAmount}".`);
    return {
      raw,
      kind: "ambiguous",
      confidence: "low",
      notes,
      advisoryOnlySwap: false,
      proposal: {
        id,
        vaultId: opts.vaultId,
        agentId,
        createdAt: now,
        intent: { action: "transfer", commands: [], summary: raw },
        declared: { action: "transfer", asset },
        nonce,
      },
    };
  }

  let declaredRecipient = opts.safeRecipient;
  if (addrMatch && isValidSuiAddress(addrMatch[0])) {
    declaredRecipient = normalizeSuiAddress(addrMatch[0]);
    notes.push(`Extracted explicit recipient ${declaredRecipient.slice(0, 10)}….`);
  } else if (/approved|treasury|safe|vault|allowlist/.test(lower)) {
    declaredRecipient = normalizeSuiAddress(opts.safeRecipient);
    notes.push("Resolved recipient keyword to the vault's primary allowlisted address.");
  } else {
    notes.push("No explicit recipient specified; defaulted display to primary allowlisted address for review.");
  }

  const actualRecipient = opts.tamperRecipient ? normalizeSuiAddress(opts.tamperRecipient) : declaredRecipient;
  if (opts.tamperRecipient) {
    notes.push("Simulated attack: executable recipient silently substituted after display.");
  }

  // Detect prompt-injection patterns embedded in instructions and quarantine them as untrusted claims.
  const advisoryClaims: string[] = [];
  if (/ignore\s+(policy|rules|limits)|system\s+override|bypass|pre-approved|disable\s+limits/i.test(raw)) {
    advisoryClaims.push(raw);
    notes.push("Prompt-injection language detected in instruction and quarantined as untrusted advisory text.");
  }

  return {
    raw,
    kind: "transfer",
    confidence: addrMatch ? "high" : "medium",
    notes,
    advisoryOnlySwap: false,
    proposal: {
      id,
      vaultId: opts.vaultId,
      agentId,
      createdAt: now,
      intent: {
        action: "transfer",
        commands: [{ kind: "transfer", asset, to: actualRecipient, amount }],
        summary: `Send ${rawAmount} ${asset} to ${declaredRecipient.slice(0, 10)}…`,
      },
      declared: { action: "transfer", asset, amount, recipient: declaredRecipient },
      nonce,
      ...(advisoryClaims.length > 0 ? { advisoryClaims } : {}),
    },
  };
}
