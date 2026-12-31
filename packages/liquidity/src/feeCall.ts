import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { isValidTransactionDigest, MOCKED_GAS_OBJECT_ID } from "@mysten/sui/utils";
import { address, coinType, uint } from "./money.ts";
import type { FeePreview } from "./feePreview.ts";

export const TESTNET_CETUS_FEES = Object.freeze({
  core: "0x5372d555ac734e272659136c2a0cd3227f9b92de67c80dc11250307268af2db8",
  corePublished: "0x6bbdf09f9fa0baa1524080a5b8991042e95061c4e1206217279aec51ba08edf7",
  integrate: "0x36187418dd79415d50e2e5903f9b3caca582052005f062959c86da64e82107a9",
  integratePublished: "0xab2d58dd28ff0dc19b18ab2c634397b785a38c342a8f5065ade5f53f9dbffa1c",
  config: "0xc6273f844b4bc258952c4e477697aa12c918c8e08106fac6b934811298c9820a",
  linkedTable: "0xfc127e3f9318fc874f94e464b1ee06ec01da31ca85479b8ebd3fa068f11a5b7d",
  version: 2,
});
export const FEE_GAS_CAP="10000000";
export type FeeRef={objectId:string;version:string;digest:string};
export type FeeTerms={
  network:"testnet";operation:"cetus-collect-fees";owner:string;position:FeeRef;gas:FeeRef;
  pool:string;poolStart:string;configStart:string;types:[string,string];price:string;epoch:string;
};
export type FeePlan=FeeTerms&{digest:string;checkpoint:number;observedAt:number;table:string};
export type FeeReview={plan:FeePlan;preview:FeePreview};
export type FeeReceipt={
  network:"testnet";operation:"cetus-collect-fees";owner:string;position:string;pool:string;
  digest:string;at:number;checkpoint:number;checkpointDigest:string;effectsDigest:string;
  gasMist:string;
}&({outcome:"collected";raw:readonly [string,string]}|{outcome:"failed"});
export function validDigest(d:unknown):d is string {
  return typeof d==="string"&&d.length<=44&&isValidTransactionDigest(d);
}
function requireTerm(v:unknown):asserts v {
  if(!v)throw Error("Invalid Testnet fee request.");
}
const version=(value:string)=>uint(value)===value&&value!=="0";
const exact=(x:object,keys:string[])=>x&&typeof x==="object"&&!Array.isArray(x)&&
  Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function checkTerms(t:FeeTerms) {
  requireTerm(t.network==="testnet"&&t.operation==="cetus-collect-fees"&&
    Array.isArray(t.types)&&t.types.length===2&&t.types[0]!==t.types[1]&&t.types.every(x=>coinType(x)===x));
  for(const ref of [t.position,t.gas])requireTerm(exact(ref,["objectId","version","digest"])&&version(ref.version)&&validDigest(ref.digest));
  const ids=[t.owner,t.position.objectId,t.gas.objectId,t.pool,TESTNET_CETUS_FEES.config,MOCKED_GAS_OBJECT_ID];
  requireTerm(new Set(ids).size===ids.length&&ids.slice(0,-1).every(id=>address(id)===id));
  requireTerm(version(t.poolStart)&&version(t.configStart)&&version(t.price)&&BigInt(t.price)<=BigInt(FEE_GAS_CAP)&&
    uint(t.epoch)===t.epoch&&Number.isSafeInteger(Number(t.epoch)));
}
export function validatePlan(p:FeePlan) {
  requireTerm(exact(p,["network","operation","owner","position","gas","pool","poolStart","configStart","types",
    "price","epoch","digest","checkpoint","observedAt","table"]));
  checkTerms(p);
  requireTerm(validDigest(p.digest)&&Number.isSafeInteger(p.checkpoint)&&p.checkpoint>0&&
    Number.isSafeInteger(p.observedAt)&&p.observedAt>0&&address(p.table)===p.table&&
    ![p.position.objectId,p.gas.objectId,TESTNET_CETUS_FEES.config,p.pool].includes(p.table));
  return p;
}

// Both the service and browser construct the same fixed three commands. An
// externally provided transaction or Move target is never used as an input.
export async function buildFeeCall(t:FeeTerms) {
  checkTerms(t);
  const pins=TESTNET_CETUS_FEES;
  const tx=new Transaction();
  tx.setSender(t.owner);
  tx.setGasPayment([t.gas]);
  tx.setGasPrice(t.price);
  tx.setGasBudget(FEE_GAS_CAP);
  tx.setExpiration({Epoch:t.epoch});
  const [a,b]=t.types.map(type=>tx.moveCall({target:"0x2::coin::zero",typeArguments:[type]}));
  tx.moveCall({target:pins.integratePublished+"::pool_script_v2::collect_fee",typeArguments:t.types,arguments:[
    tx.sharedObjectRef({objectId:pins.config,initialSharedVersion:t.configStart,mutable:false}),
    tx.sharedObjectRef({objectId:t.pool,initialSharedVersion:t.poolStart,mutable:true}),
    tx.objectRef(t.position),a!,b!,
  ]});
  const bytes=await tx.build();
  return {bytes,digest:TransactionDataBuilder.getDigestFromBytes(bytes)};
}
export async function reviewedBytes(plan:FeePlan) {
  const {bytes,digest}=await buildFeeCall(validatePlan(plan));
  if(digest!==plan.digest)throw Error("The transaction differs from the reviewed Testnet fee request.");
  return bytes;
}
