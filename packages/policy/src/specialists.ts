import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";
import { formatAmount } from "./amounts.ts";
import { inspectPtb } from "./ptbInspect.ts";
import { understand, budgetAt, CHAIN_GENESIS, mist, type RuleInput } from "./rulebook.ts";
import { transferExposure, type TransferExposure } from "./saleExposure.ts";
import type { PtbEffects } from "./ptbTypes.ts";
import type { AgentId } from "./types.ts";

export const specialists = {
  GLACIER:"Intent planner", ROUTER:"Transaction inspector", SENTINEL:"Policy analyst",
  RIPPLE:"Financial risk", ARCHIVIST:"Independent verifier",
} as const;
export const specialistIds=Object.keys(specialists) as AgentId[];
export type Signal="clear" | "attention" | "blocked" | "unknown";
export interface Finding {
  role:AgentId; signal:Signal; title:string; summary:string; evidence:string[]; advisory:true;
}
export type CouncilInput=RuleInput & { instruction:string; bytes?:Uint8Array; effects?:PtbEffects | null };
export type CouncilResult = {
  findings:Finding[]; exposure:TransferExposure | null; unresolved:AgentId[]; disagreements:string[];
  complete:boolean; advisory:true;
};
const finding=(role:AgentId,signal:Signal,summary:string,...evidence:string[]):Finding=>({
  role,signal,summary,evidence,title:specialists[role],advisory:true,
});
function planner({instruction,policy,intent:i,ptb}:CouncilInput){
  const parsed=understand(instruction,i.sender,i.reference,policy);
  if ("clarification" in parsed) return finding("GLACIER","unknown",parsed.clarification,"instruction");
  const plan=parsed.intent;
  if (Object.keys(plan).some(k=>plan[k as keyof typeof plan]!==i[k as keyof typeof plan]) ||
      (ptb?.decoded && (ptb.amount!==plan.amount || ptb.recipient!==plan.recipient || ptb.asset!==plan.asset)))
    return finding("GLACIER","blocked","The instruction, plan and constructed payment differ. Compare the recipient and amount.",plan.recipient,plan.amount);
  return finding("GLACIER","clear","Send "+formatAmount(i.amount,i.asset)+" "+i.asset+" to "+(i.alias??"the specified address")+" on "+i.network+".",
    i.recipient,i.amount,String(i.decimals),i.network);
}
function inspector({ptb:t,effects}:CouncilInput){
  if(!t?.decoded)return finding("ROUTER","unknown","Resolved transaction bytes are missing or unreadable.",t?.issues[0]?.code??"BCS");
  const codes=[...t.issues,...(effects?.issues??[])].map(e=>e.code);
  if(!t.ok || codes.length || effects && (!effects.ok || !effects.verified || effects.phase!=="simulation" || effects.digest!==t.digest))return finding("ROUTER","blocked",t.issues[0]?.message??effects?.issues[0]?.message??"The transaction could not be reconciled.",
    ...codes.slice(0,12));
  return finding("ROUTER","clear",effects?"The payment, gas and object ownership match the dry run evidence.":
    "One gas split feeds one transfer. The transaction includes no Move calls.",t.digest!,...t.commands.map(c=>c.kind),
    String(t.gasPayments.length)+" gas inputs",String(effects?.objects.length??0)+" observed changes");
}
function compliance({intent:i,policy:p,version,now,rows,ownId}:CouncilInput){
  // Compute findings directly from the directory and ledger, without the evaluator's verdict.
  const concerns:string[]=[];
  const authorized=p.recipients.find(e=>e.address===i.recipient);
  if(!authorized || authorized.from>now || authorized.until<=now)concerns.push("No active recipient permission.");
  if(p.denied.includes(i.sender)||p.denied.includes(i.recipient))concerns.push("An address is restricted.");
  if(p.paused || p.version!==version || now<p.validFrom || now>=p.expiresAt)concerns.push("The rulebook is paused, stale or outside its validity.");
  if(!p.assets.includes(i.asset) || !p.networks.includes(i.network) || !p.operations.includes(i.operation))concerns.push("The asset, operation or network is restricted.");
  if(i.asset!=="SUI" || i.decimals!==9 || i.operation!=="transfer" || (i.network!=="mainnet" && i.network!=="testnet"))
    return finding("SENTINEL","blocked","The instruction falls outside native SUI transfers on Sui.",i.asset,i.network);
  const b=budgetAt(p,rows,now,i.amount,ownId);
  if(BigInt(i.amount)>BigInt(p.perTransfer)||BigInt(i.amount)>BigInt(b.available)) concerns.push("The request is above a spending limit.");
  if(b.frequency.available==="0")concerns.push("No frequency slots remain.");
  if(rows.some(r=>r.id!==ownId && (r.status==="pending" || r.status==="held"&&r.expiresAt>now || r.status==="settled") &&
    (r.reference===i.reference || (i.recipient===r.recipient && r.amount===i.amount && (r.status!=="settled"||r.at>now-p.duplicateMs)))))concerns.push("Possible duplicate payment.");
  return finding("SENTINEL",concerns.length?"blocked":"clear",concerns.join(" ")||"Active recipient permission and available spending capacity.",
    "v"+p.version,i.recipient,b.available+" MIST before reservation",b.frequency.available+" slots",String(authorized?.until??"missing"));
}
function financial(x:CouncilInput){
  if(x.intent.asset!=="SUI"||x.intent.decimals!==9||x.intent.operation!=="transfer")
    return {exposure:null,result:finding("RIPPLE","unknown","This asset or operation requires separate pricing and fee evidence.",x.intent.asset,x.intent.operation)};
  const b=budgetAt(x.policy,x.rows,x.now,x.intent.amount,x.ownId);
  const e=transferExposure({amount:x.intent.amount,gasBudget:x.ptb?.gasBudget??undefined,estimatedGas:x.effects?.fee??undefined,
    balance:x.observation?.balance,observedAt:x.observation?.observedAt,now:x.now,largeAt:x.policy.approvalAt,remaining:b.available});
  const risk:Signal=e.exceedsRemaining || x.effects?.fee && x.ptb?.gasBudget && BigInt(x.effects.fee)>BigInt(x.ptb.gasBudget) || e.balanceAfterMax!==null && BigInt(e.balanceAfterMax)<0n?"blocked":
    e.balanceFreshness!=="current" || !e.maximumDebit?"unknown":e.large || (e.shareBps??0)>=5000?"attention":"clear";
  return { exposure:e, result:finding("RIPPLE",risk,e.findings.join(" ")+" No exchange leg or sale proceeds.",
    e.balanceFreshness,e.maximumDebit??"No fee cap",String(e.shareBps??"Unknown share")) };
}
/** Separate SDK reader, not a vote on a proposal or a copy of the inspector's comparison.
 * Read the original amount as little-endian and destination as a 32-byte value. */
function challenge({bytes,intent:i,observation:o,now,rows,ownId,effects,ptb}:CouncilInput) {
  if(!bytes || !o) return finding("ARCHIVIST","unknown","Independent verification needs bytes and a current checkpoint.","missing input");
  try {
    const data=TransactionDataBuilder.fromBytes(bytes);
    const digest=TransactionDataBuilder.getDigestFromBytes(bytes);
    const amount=fromBase64(data.inputs[0]!.Pure!.bytes), target=fromBase64(data.inputs[1]!.Pure!.bytes);
    const destination="0x"+Array.from(target,b=>b.toString(16).padStart(2,"0")).join("");
    const flags:string[]=[];
    const amountRef=data.commands[0]?.SplitCoins?.amounts[0];
    const addressRef=data.commands[1]?.TransferObjects?.address;
    const splitRef=data.commands[1]?.TransferObjects?.objects[0];
    if(data.inputs.length!==2 || data.commands.length!==2 || !data.commands[0]?.SplitCoins ||
      !data.commands[1]?.TransferObjects || data.commands.some(c=>c.MoveCall) ||
      data.commands[1].TransferObjects.objects.length!==1 || data.commands[0].SplitCoins.amounts.length!==1 ||
      data.commands[0].SplitCoins.coin.$kind!=="GasCoin" || amountRef?.$kind!=="Input" || amountRef.Input!==0 ||
      addressRef?.$kind!=="Input" || addressRef.Input!==1 || splitRef?.$kind!=="NestedResult" ||
      splitRef.NestedResult[0]!==0 || splitRef.NestedResult[1]!==0)
      flags.push("Unexpected inputs or commands.");
    if(amount.length!==8 || new DataView(amount.buffer,amount.byteOffset).getBigUint64(0,true)!==BigInt(i.amount) ||
      destination!==i.recipient || i.sender!==data.sender || i.sender!==data.gasData.owner || digest!==ptb?.digest ||
      i.asset!=="SUI" || i.decimals!==9)flags.push("Independent amount, recipient, sender, asset or digest comparison failed.");
    const expectedGenesis = (o.network==="mainnet" || o.network==="testnet") ? CHAIN_GENESIS[o.network] : "";
    if(!expectedGenesis || o.chainId!==expectedGenesis || o.network!==i.network || now-o.checkpointAt>90000 ||
      o.checkpointAt>now+15000 || String(data.expiration?.Epoch)!==o.epoch)flags.push("Network, checkpoint or epoch does not match.");
    if(rows.some(r=>r.id!==ownId && r.digest===digest && r.status!=="released" && (r.status!=="held"||r.expiresAt>now))) flags.push("A previous request has this digest.");
    if(effects && (!effects.verified || !effects.ok || effects.digest!==digest || effects.phase!=="simulation" ||
        effects.status!=="success" || effects.epoch!==o.epoch || effects.issues.length || effects.fee===null ||
        effects.balances.length!==2 || !effects.balances.every(b=>/^0x0*2::sui::SUI$/.test(b.coinType)) ||
        !effects.balances.some(b=>b.address===i.sender&&BigInt(b.amount)===-BigInt(i.amount)-BigInt(effects.fee!)) ||
        !effects.balances.some(b=>b.address===destination&&b.amount===i.amount) ||
        !effects.objects.some(obj=>obj.role==="payment" && obj.outputOwner===destination)))flags.push("The dry run cannot establish the intended recipient credit and ownership.");
    return finding("ARCHIVIST",flags.length?"blocked":effects?"clear":"attention",
      flags.join(" ")||(effects?"Independently matched the transaction, checkpoint and recipient effects.":"Transaction matched. Dry run evidence is still outstanding."),
      digest,destination,o.checkpoint,o.epoch);
  } catch { return finding("ARCHIVIST","blocked","Could not independently decode the payment arguments.","unreadable transaction"); }
}
function validated(f:unknown):f is Finding {
  if(!f || typeof f!=="object" || Array.isArray(f))return false;
  const a=f as Finding;
  return Object.keys(f).length===6 && Object.keys(f).every(k=>["role","title","signal","summary","evidence","advisory"].includes(k)) &&
    specialistIds.includes(a.role) && a.title===specialists[a.role] && a.advisory===true &&
    ["clear","attention","blocked","unknown"].includes(a.signal) && typeof a.summary==="string" && a.summary.length>0 && a.summary.length<=960 &&
    Array.isArray(a.evidence) && a.evidence.length>0 && a.evidence.length<=16 &&
    [a.summary,...a.evidence].every(s=>typeof s==="string" && s.length>0 && s.length<=960 && !/[\p{Cc}\p{Cf}]/u.test(s));
}
/** Only the trusted in-process analyzers supply findings. Advisory imports
 * must agree with the findings and their evidence, and cannot supply authority. */
export function reconcileFindings(raw:unknown, expected:Finding[]) {
  const reasons:string[]=[];
  if(!Array.isArray(raw)||raw.length!==5||!raw.every(validated)||new Set(raw.map(f=>f.role)).size!==5 ||
    expected.length!==5 || !expected.every(validated)) return {complete:false,disagreements:["Incomplete or malformed specialist evidence."]};
  for(const role of specialistIds){
    const a=raw.find(r=>r.role===role),b=expected.find(r=>r.role===role);
    if(!a||!b || a.signal!==b.signal || a.summary!==b.summary || JSON.stringify(a.evidence)!==JSON.stringify(b.evidence))
      reasons.push(role+" did not reproduce the independent findings.");
  }
  return {complete:!reasons.length,disagreements:reasons};
}
function runCouncil(x:CouncilInput){
  const risk=financial(x);
  return {findings:[planner(x),inspector(x),compliance(x),risk.result,challenge(x)],exposure:risk.exposure};
}

/** The controller re-derives transaction evidence from bytes. Neither a
 * caller-supplied report nor imported findings are accepted on their own.
 * Clear findings never cancel an unresolved finding. */
export function analyzeSpecialists(x:CouncilInput, imported?:unknown):CouncilResult {
  const {findings,exposure}=runCouncil(x);
  const disagreements:string[]=[];
  const unresolved=findings.filter(f=>f.signal==="blocked"||f.signal==="unknown").map(f=>f.role);
  if(findings.length!==5 || !findings.every(validated) || new Set(findings.map(f=>f.role)).size!==5)
    disagreements.push("Incomplete or malformed specialist evidence.");
  if(imported!==undefined)disagreements.push(...reconcileFindings(imported,findings).disagreements);
  const expected=x.bytes?inspectPtb(x.bytes,{...x.intent,epoch:x.observation?.epoch}):undefined;
  if((x.ptb||expected) && (!x.ptb || !expected || JSON.stringify(expected)!==JSON.stringify(x.ptb)))
    disagreements.push("The inspection does not reproduce from the original bytes.");
  if(x.ptb?.ok && (!expected?.ok || !x.observation || !mist(expected.gasBudget) || !exposure ||
     exposure.maximumDebit!==String(BigInt(x.intent.amount)+BigInt(expected.gasBudget))))
    disagreements.push("The inspected payment and maximum financial exposure cannot be reconciled.");
  if(findings.some(f=>f.signal==="clear")&&findings.some(f=>f.signal==="blocked"))
    disagreements.push("Some checks passed but other evidence conflicts. A positive finding cannot lift a block.");
  return {findings,exposure,unresolved,disagreements,complete:!disagreements.length&&!unresolved.length,advisory:true};
}
