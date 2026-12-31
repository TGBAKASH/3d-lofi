import { bcs, compareBcsBytes } from "@mysten/sui/bcs";
import type { SuiClientTypes } from "@mysten/sui/client";
import { deriveDynamicFieldID } from "@mysten/sui/utils";
import { FEE_GAS_CAP, reviewedBytes, TESTNET_CETUS_FEES as pins, validDigest, type FeePlan, type FeeReceipt } from "@citadel/liquidity/feeCall";
import { coinType, integer, SUI, uint } from "@citadel/liquidity/money";
import { decodeEffectWire } from "../../../../packages/policy/src/ptbWire.ts";
import { checkpointMember } from "../checkpoint.ts";
import { ApiError } from "../http.ts";
import type { Chain } from "./chain.ts";
import { feeCoinType, feeFieldType, FEE_INCLUDE, verifyFeeEffects, type FeeInputs } from "./feeEvidence.ts";

type Row=SuiClientTypes.Transaction<typeof FEE_INCLUDE>;
const unresolved=()=>new ApiError(409,"Testnet settlement is unconfirmed. Keep the digest and check again without resubmitting.");
function requireMatch(condition:unknown):asserts condition {
  if(!condition)throw unresolved();
}
const shared=(initialSharedVersion:string)=>({$kind:"Shared" as const,Shared:{initialSharedVersion}});

// Versions of shared objects can advance between preview and execution.
// The owned refs, shared identities and initial versions are bound by the
// transaction digest. Read actual input versions from the checkpointed effects.
function receiptInputs(p:FeePlan,r:Row):FeeInputs {
  const fieldId=deriveDynamicFieldID(p.table,"0x2::object::ID",bcs.Address.serialize(p.position.objectId).toBytes());
  const owner={$kind:"AddressOwner",AddressOwner:p.owner} as const;
  const pool=r.effects.changedObjects.find(o=>o.objectId===p.pool);
  const config=r.effects.unchangedConsensusObjects.find(o=>o.objectId===pins.config);
  const entry=r.effects.changedObjects.find(o=>o.objectId===fieldId);
  requireMatch(pool?.inputVersion&&validDigest(pool.inputDigest)&&
    BigInt(uint(pool.inputVersion))>=BigInt(p.poolStart)&&config?.version&&validDigest(config.digest)&&
    BigInt(uint(config.version))>=BigInt(p.configStart));
  let field:FeeInputs["field"];
  if(entry){
    requireMatch(entry.inputVersion&&uint(entry.inputVersion)!=="0"&&validDigest(entry.inputDigest));
    field={objectId:fieldId,type:feeFieldType,version:entry.inputVersion,digest:entry.inputDigest,
      owner:{$kind:"ObjectOwner",ObjectOwner:p.table}};
  }
  return {
    owner:p.owner,epoch:p.epoch,types:p.types,
    gas:{...p.gas,owner,type:feeCoinType(SUI)},
    position:{...p.position,owner,type:pins.core+"::position::Position"},
    pool:{objectId:p.pool,version:pool.inputVersion,digest:pool.inputDigest,owner:shared(p.poolStart),
      type:pins.core+"::pool::Pool<"+p.types.join(",")+">"},
    config:{objectId:pins.config,version:config.version,digest:config.digest,
      owner:shared(p.configStart),type:pins.core+"::config::GlobalConfig"},field,
  };
}

function failureGas(p:FeePlan,r:Row) {
  const fx=r.effects;
  requireMatch(!r.status.success&&!fx.status.success&&fx.bcs&&fx.eventsDigest===null&&r.events.length===0);
  const wire=decodeEffectWire(fx.bcs);
  requireMatch(wire.status.$kind==="Failure"&&wire.executedEpoch===p.epoch&&wire.transactionDigest===p.digest&&
    wire.eventsDigest===null&&wire.gasObjectIndex!==null&&wire.lamportVersion===fx.lamportVersion&&
    wire.changedObjects.length===fx.changedObjects.length&&wire.changedObjects.length<=3);
  const g=wire.changedObjects[wire.gasObjectIndex];
  requireMatch(g?.objectId===p.gas.objectId&&g.inputState.Exist?.digest===p.gas.digest&&
    g.inputState.Exist.version===p.gas.version&&g.inputState.Exist.owner.AddressOwner===p.owner&&
    g.outputState.ObjectWrite?.owner.AddressOwner===p.owner&&fx.gasObject?.objectId===g.objectId&&
    fx.gasObject.outputDigest===g.outputState.ObjectWrite.digest);
  const allowed=new Set([p.position.objectId,p.gas.objectId,p.pool]);
  for(const [i,c] of wire.changedObjects.entries()){
    const prior=c.inputState.Exist,out=c.outputState.ObjectWrite;
    requireMatch(allowed.delete(c.objectId)&&c.idOperation.$kind==="None"&&prior&&out&&
      fx.changedObjects[i]?.objectId===c.objectId&&fx.changedObjects[i]?.outputDigest===out.digest);
    if(c.objectId===p.pool)requireMatch(prior.owner.Shared?.initialSharedVersion===p.poolStart&&
      out.owner.Shared?.initialSharedVersion===p.poolStart);
    else {
      if(c.objectId===p.position.objectId)requireMatch(prior.version===p.position.version&&prior.digest===p.position.digest);
      requireMatch(prior.owner.AddressOwner===p.owner&&out.owner.AddressOwner===p.owner);
    }
  }
  const costs=wire.gasUsed;
  requireMatch(Object.entries(costs).every(([k,v])=>v===fx.gasUsed[k as keyof typeof costs]));
  const gas=BigInt(uint(costs.computationCost))+BigInt(uint(costs.storageCost))-BigInt(uint(costs.storageRebate));
  const change=r.balanceChanges[0];
  requireMatch(gas>0n&&gas<=BigInt(FEE_GAS_CAP)&&r.balanceChanges.length===1&&change?.address===p.owner&&
    coinType(change.coinType)===SUI&&change.amount===String(-gas));
  return String(gas);
}

export async function readFeeReceipt(chain:Chain,p:FeePlan):Promise<FeeReceipt> {
  if(chain.net!=="testnet")throw new ApiError(400,"Fee receipt checks require Testnet.");
  const bytes=await reviewedBytes(p).catch(()=>{throw new ApiError(400,"The fee request could not be reconstructed.");});
  const signal=AbortSignal.timeout(chain.http.options.timeoutMs??15_000);
  const {client,checkpoint,epoch,at}=await chain.grpc(signal);
  requireMatch(Number.isSafeInteger(checkpoint)&&checkpoint>=p.checkpoint&&BigInt(uint(epoch))>=BigInt(p.epoch)&&
    at>=p.observedAt-15_000&&at<=chain.http.now()+15_000&&chain.http.now()-at<90_000);
  const record=await client.getTransaction({digest:p.digest,include:FEE_INCLUDE,signal}).catch(()=>{throw unresolved();});
  const row=record.Transaction??record.FailedTransaction;
  requireMatch(row?.sender===p.owner&&row.epoch===p.epoch&&row.digest===p.digest&&row.signatures.length===1&&
    row.signatures[0]&&row.bcs instanceof Uint8Array&&compareBcsBytes(row.bcs,bytes)===0&&
    row.effects.version===2&&row.effects.bcs&&row.effects.transactionDigest===p.digest&&
    row.timestampMs&&Number.isSafeInteger(row.timestampMs)&&row.timestampMs>=p.observedAt-15_000&&
    row.timestampMs<=at&&row.timestampMs<=chain.http.now()+15_000&&row.checkpoint);
  const sequence=integer(uint(row.checkpoint),p.checkpoint,checkpoint);
  const details=record.$kind==="Transaction"?
    {outcome:"collected" as const,...verifyFeeEffects(row,bytes,receiptInputs(p,row))}:
    {outcome:"failed" as const,gasMist:failureGas(p,row)};
  const member=await checkpointMember(client,{transaction:p.digest,effects:row.effects.bcs,sequence:BigInt(sequence),
    epoch:BigInt(p.epoch),timestampMs:row.timestampMs},signal);
  requireMatch(member);
  signal.throwIfAborted();
  return {network:"testnet",operation:p.operation,owner:p.owner,position:p.position.objectId,pool:p.pool,
    digest:p.digest,checkpoint:sequence,at:row.timestampMs,checkpointDigest:member.checkpointDigest,
    effectsDigest:member.effectsDigest,...details};
}
