import { bcs, compareBcsBytes } from "@mysten/sui/bcs";
import type { SuiClientTypes } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { MOCKED_GAS_OBJECT_ID, normalizeStructTag, toBase58 } from "@mysten/sui/utils";
import { FEE_GAS_CAP, TESTNET_CETUS_FEES, validDigest } from "@citadel/liquidity/feeCall";
import { blake2b } from "@noble/hashes/blake2.js";
import { address, coinType, SUI, uint } from "@citadel/liquidity/money";
import { decodeEffectWire } from "../../../../packages/policy/src/ptbWire.ts";
import { unavailable } from "./shared.ts";

export { FEE_GAS_CAP, TESTNET_CETUS_FEES, validDigest };
const pins=TESTNET_CETUS_FEES;
export const FEE_INCLUDE={bcs:true,effects:true,balanceChanges:true,events:true,objectTypes:true} as const;
export type FeeSimulation=SuiClientTypes.SimulateTransactionResult<typeof FEE_INCLUDE>;
export type ObjectRef=Pick<SuiClientTypes.Object,"objectId"|"version"|"digest"|"owner"|"type">;
export type SharedRef=ObjectRef & {owner:SuiClientTypes.SharedOwner};
const idKey="0x2::object::ID";
export const feeFieldType=normalizeStructTag("0x2::dynamic_field::Field<"+idKey+","+pins.linkedTable+
  "::linked_table::Node<"+idKey+","+pins.core+"::position::PositionInfo>>");
export const feeCoinType=(coin:string)=>normalizeStructTag("0x2::coin::Coin<"+coin+">");

const FeeEvent=bcs.struct("CollectFeeEvent", {position:bcs.Address,pool:bcs.Address,a:bcs.U64,b:bcs.U64});
const Events=bcs.vector(bcs.struct("Event",{
  packageId:bcs.Address,module:bcs.String,sender:bcs.Address,eventType:bcs.StructTag,contents:bcs.byteVector(),
}));
type Owner=SuiClientTypes.ObjectOwner;
type WireOwner=typeof bcs.Owner.$inferType;
export type FeeInputs={
  owner:string; position:ObjectRef; pool:SharedRef; config:SharedRef; field?:ObjectRef; gas:ObjectRef;
  types:readonly [string,string]; epoch:string;
};
function requireEvidence(valid:unknown):asserts valid {
  if(!valid)throw unavailable("The Cetus fee simulation returned incomplete or inconsistent evidence.");
}
// The SDK and BCS use equivalent owner variants for this transaction. Compare
// the variant and its payload explicitly. Unknown or upgraded variants fail closed.
function matchesOwner(owner:Owner|WireOwner|null|undefined,expected:Owner) {
  if(expected.$kind==="AddressOwner")return owner?.$kind==="AddressOwner" && owner.AddressOwner===expected.AddressOwner;
  if(expected.$kind==="ObjectOwner")return owner?.$kind==="ObjectOwner" && owner.ObjectOwner===expected.ObjectOwner;
  return expected.$kind==="Shared" && owner?.$kind==="Shared" &&
    owner.Shared.initialSharedVersion===expected.Shared.initialSharedVersion;
}
function decodeBalance(x:unknown) {
  requireEvidence(typeof x==="string" && /^(0|-?[1-9]\d{0,19})$/.test(x));
  const n=BigInt(x);
  uint(n<0n?-n:n);
  return n;
}

export function verifyFeeSimulation(result:FeeSimulation,bytes:Uint8Array,input:FeeInputs) {
  const row=result.Transaction;
  requireEvidence(result.$kind==="Transaction" && !result.gasPaymentMocked && row?.signatures.length===0 && input.field);
  return verifyFeeEffects(row,bytes,input);
}

export function verifyFeeEffects(row:SuiClientTypes.Transaction<typeof FEE_INCLUDE>,bytes:Uint8Array,input:FeeInputs) {
  requireEvidence(row.status.success && row.sender===input.owner && row.epoch===input.epoch &&
    row.bcs instanceof Uint8Array && compareBcsBytes(row.bcs,bytes)===0);
  const effects=row.effects;
  const digest=TransactionDataBuilder.getDigestFromBytes(bytes);
  requireEvidence((row.digest===undefined || row.digest===digest) && effects.version===2 &&
    effects.status.success && effects.bcs && effects.transactionDigest===digest);
  const wire=decodeEffectWire(effects.bcs);
  requireEvidence(wire.status.$kind==="Success" && wire.transactionDigest===digest &&
    wire.executedEpoch===input.epoch && wire.auxDataDigest===null && effects.auxiliaryDataDigest===null &&
    effects.lamportVersion===wire.lamportVersion &&
    wire.changedObjects.length===effects.changedObjects.length &&
    effects.dependencies.length===wire.dependencies.length &&
    wire.dependencies.every((d,i)=>validDigest(d) && effects.dependencies[i]===d));
  const {computationCost,storageCost,storageRebate,nonRefundableStorageFee}=wire.gasUsed;
  requireEvidence(Object.entries(wire.gasUsed).every(([k,v])=>v===effects.gasUsed[k as keyof typeof wire.gasUsed]));
  const gas=BigInt(uint(computationCost))+BigInt(uint(storageCost))-BigInt(uint(storageRebate));
  uint(nonRefundableStorageFee);
  requireEvidence(BigInt(computationCost)>0n && BigInt(computationCost)<=BigInt(FEE_GAS_CAP) && gas>=0n && gas<=BigInt(FEE_GAS_CAP));

  requireEvidence(row.events.length===1);
  const event=row.events[0]!;
  requireEvidence(event.sender===input.owner && event.packageId===pins.integratePublished && event.module==="pool_script_v2" &&
    event.eventType===pins.core+"::pool::CollectFeeEvent" && event.bcs instanceof Uint8Array && event.bcs.length===80);
  const eventBytes=Events.serialize([{packageId:event.packageId,module:event.module,sender:event.sender,
    eventType:{address:pins.core,module:"pool",name:"CollectFeeEvent",typeParams:[]},contents:event.bcs}]).toBytes();
  const eventDigest=toBase58(blake2b(Buffer.concat([Buffer.from("TransactionEvents::"),eventBytes]),{dkLen:32}));
  requireEvidence(eventDigest===effects.eventsDigest && eventDigest===wire.eventsDigest);
  const fee=FeeEvent.parse(event.bcs);
  requireEvidence(fee.position===input.position.objectId && fee.pool===input.pool.objectId);
  const raw=[uint(fee.a),uint(fee.b)] as const;

  const fees=new Map(input.types.map((type,i)=>[feeCoinType(type),BigInt(raw[i]!)>0n]));
  const writes=new Map([input.position,input.pool,input.gas,...input.field?[input.field]:[]].map(ref=>[ref.objectId,ref]));
  const mandatory=new Set([input.position.objectId,input.pool.objectId,input.gas.objectId]);
  if(raw.some(n=>n!=="0")){
    requireEvidence(input.field);
    mandatory.add(input.field.objectId);
  }
  const payoutOwner={$kind:"AddressOwner",AddressOwner:input.owner} as const;
  const seen=new Set<string>();
  let highest=0n;
  requireEvidence(wire.changedObjects.length>=mandatory.size && wire.changedObjects.length<=6 &&
    wire.gasObjectIndex!==null && wire.changedObjects[wire.gasObjectIndex]?.objectId===input.gas.objectId);
  for(const [i,c] of wire.changedObjects.entries()){
    const id=address(c.objectId), decoded=effects.changedObjects[i]!;
    requireEvidence(id===c.objectId && id!==MOCKED_GAS_OBJECT_ID && !seen.has(id) && Object.hasOwn(row.objectTypes,id));
    seen.add(id);
    const type=normalizeStructTag(row.objectTypes[id]!);
    const out=c.outputState.ObjectWrite, prior=c.inputState.Exist, ref=writes.get(id);
    requireEvidence(out && validDigest(out.digest) && decoded.objectId===id && decoded.outputState==="ObjectWrite" &&
      decoded.outputDigest===out.digest && decoded.outputVersion===wire.lamportVersion &&
      decoded.idOperation===c.idOperation.$kind);
    if(ref){
      requireEvidence(c.idOperation.$kind==="None" && prior && type===normalizeStructTag(ref.type) &&
        prior.version===ref.version && prior.digest===ref.digest && matchesOwner(prior.owner,ref.owner) &&
        decoded.inputState==="Exists" && decoded.inputVersion===ref.version && decoded.inputDigest===ref.digest &&
        matchesOwner(decoded.inputOwner,ref.owner) && matchesOwner(out.owner,ref.owner) && matchesOwner(decoded.outputOwner,ref.owner));
      const version=BigInt(uint(ref.version));
      if(version>highest)highest=version;
      if(id===input.gas.objectId){
        const g=effects.gasObject;
        requireEvidence(g && g.objectId===id && g.idOperation==="None" && g.inputState==="Exists" && g.outputState==="ObjectWrite" &&
          g.inputVersion===ref.version && g.inputDigest===ref.digest && g.outputVersion===wire.lamportVersion &&
          g.outputDigest===out.digest && matchesOwner(g.inputOwner,ref.owner) && matchesOwner(g.outputOwner,ref.owner));
      }
    }else{
      requireEvidence(c.idOperation.$kind==="Created" && c.inputState.$kind==="NotExist" && fees.get(type)===true &&
        decoded.inputState==="DoesNotExist" && decoded.inputOwner===null && decoded.inputVersion===null &&
        decoded.inputDigest===null && matchesOwner(out.owner,payoutOwner) && matchesOwner(decoded.outputOwner,payoutOwner));
      fees.set(type,false);
    }
  }
  requireEvidence(BigInt(uint(wire.lamportVersion))>highest &&
    [...mandatory].every(id=>seen.has(id)) && ![...fees.values()].some(Boolean) &&
    Object.keys(row.objectTypes).length===seen.size && Object.keys(row.objectTypes).every(id=>seen.has(id)));
  const readonlyConfig=wire.unchangedConsensusObjects.filter(o=>o.objectId===input.config.objectId);
  requireEvidence(readonlyConfig.length===1 && readonlyConfig[0]?.kind.ReadOnlyRoot?.version===input.config.version &&
    readonlyConfig[0].kind.ReadOnlyRoot.digest===input.config.digest &&
    wire.unchangedConsensusObjects.every(o=>!seen.has(o.objectId) &&
      (o.kind.$kind==="PerEpochConfig" || o.kind.$kind==="ReadOnlyRoot")) &&
    wire.unchangedConsensusObjects.length===effects.unchangedConsensusObjects.length &&
    wire.unchangedConsensusObjects.every((o,i)=>{
      const v=effects.unchangedConsensusObjects[i];
      return v?.objectId===o.objectId && v.kind===o.kind.$kind &&
        v.version===(o.kind.ReadOnlyRoot?.version??null) && v.digest===(o.kind.ReadOnlyRoot?.digest??null);
    }));

  const deltas=new Map<string,bigint>([[SUI,-gas]]);
  input.types.forEach((type,i)=>deltas.set(type,(deltas.get(type)??0n)+BigInt(raw[i]!)));
  const present=new Set<string>();
  requireEvidence(row.balanceChanges.length<=deltas.size);
  for(const change of row.balanceChanges){
    const type=coinType(change.coinType);
    requireEvidence(change.address===input.owner && !present.has(type) && deltas.has(type) &&
      decodeBalance(change.amount)===deltas.get(type));
    present.add(type);
  }
  requireEvidence([...deltas].every(([type,v])=>v===0n || present.has(type)));
  return {raw,gasMist:gas.toString()};
}
