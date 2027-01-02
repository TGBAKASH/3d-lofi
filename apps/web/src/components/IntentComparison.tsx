import { ArrowUpRight, Check, CircleAlert } from "lucide-react";
import {
  detectMismatches, formatAmount, shortAddress, VERIFIED_MAINNET_DEEPBOOK, VERIFIED_TESTNET_DEEPBOOK, type Proposal,
} from "../../../../packages/policy/src/index.ts";
import { requestedPayment } from "../lib/agents";
import { ACTIVE_NETWORK } from "../lib/sui";
import { Address } from "./ui";

const ACTIVE_DEEPBOOK = ACTIVE_NETWORK === "mainnet" ? VERIFIED_MAINNET_DEEPBOOK : VERIFIED_TESTNET_DEEPBOOK;

/** Reuse the same fields for a new review and for a historical record.
 * A matching declaration says nothing about policy or network approval. */
export function IntentComparison({ proposal, full = false }: { proposal: Proposal; full?: boolean }) {
  const { declared, intent } = proposal;
  const differences = detectMismatches(proposal);
  const multiple = intent.commands.length > 1;
  const payment = requestedPayment(proposal);
  if (intent.commands.length === 0) return <p className="notice">No proposed commands to compare.</p>;
  const amount = declared.amount && declared.asset ? formatAmount(declared.amount,declared.asset) : null;
  const complete = payment && intent.commands.some(c => c.kind === "transfer");
  return <section className="intent-comparison" aria-label="Declared and proposed details">
    <div className="micro">Requested by {proposal.agentId}{intent.action === "swap" && " · Swap request · Input ceiling"}</div>
    {amount && <div className="payment-amount">{amount} <small>{declared.asset}</small></div>}
    {declared.recipient && <div className="address-block"><span className="micro">Requested recipient</span>
      <Address address={declared.recipient} full/>
    </div>}
    <div className="command-list" data-mismatch={differences.length > 0} data-incomplete={!complete}>
      {differences.length ? <strong><CircleAlert size={16}/> Details differ · {differences.map(m => m.field).join(", ")}</strong>
        : complete ? <strong><Check size={16}/> Declared transfer details match</strong>
          : <strong><CircleAlert size={16}/> No complete payment to compare</strong>}
      {intent.commands.map((c,i) => c.kind === "transfer" ? <div key={i}>
        <small>Proposed command{multiple && " " + (i+1)} · {formatAmount(c.amount, c.asset)} {c.asset} to</small>
        <Address address={c.to} full={full || !!differences.length}/>
      </div> : <div key={i}>
        <small>Proposed call{multiple && " " + (i+1)}</small>
        <p className="mono">{full ? c.packageId : shortAddress(c.packageId)}::{c.module}::{c.function}</p>
      </div>)}
      {intent.action === "swap" && <p>This illustration has no exchange quote or executable route. <a href={`https://suiscan.xyz/${ACTIVE_NETWORK}/object/${ACTIVE_DEEPBOOK.poolId}`} target="_blank" rel="noreferrer">View the reference pool <ArrowUpRight size={13}/></a></p>}
      {!!proposal.advisoryClaims?.length && <p>Ignored untrusted approval text. An instruction cannot change your rules.</p>}
    </div>
  </section>;
}
