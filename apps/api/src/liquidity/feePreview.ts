import { bcs } from "@mysten/sui/bcs";
import type { SuiClientTypes } from "@mysten/sui/client";
import { buildFeeCall, validatePlan, type FeeReview, type FeeTerms } from "@citadel/liquidity/feeCall";
import { deriveDynamicFieldID, MOCKED_GAS_OBJECT_ID, normalizeStructTag } from "@mysten/sui/utils";
import type { FeePreview } from "@citadel/liquidity/feePreview";
import { source, stale } from "@citadel/liquidity/model";
import { address, coinType, holding, integer, SUI, uint } from "@citadel/liquidity/money";
import { ApiError } from "../http.ts";
import { type Chain, typeArgs } from "./chain.ts";
import {
  FEE_GAS_CAP, FEE_INCLUDE, TESTNET_CETUS_FEES as pins, feeCoinType, feeFieldType,
  type ObjectRef, type SharedRef, validDigest, verifyFeeSimulation,
} from "./feeEvidence.ts";
import { flag, label, record, unavailable } from "./shared.ts";

type PreviewRequest={owner:string;position:string;pool:string};
const MAX_AGE=45_000;
const PREVIEW_LIFETIME=30_000;
const invalidObject=()=>unavailable("The Cetus position, pool or configuration could not be verified.");
const changedOwner=()=>new ApiError(422,"This position is no longer held by the requested account.");
function objectRef<T extends ObjectRef>(value:T|Error|undefined,id:string):T {
  if(!value || value instanceof Error || value.objectId!==id || uint(value.version)==="0" || !validDigest(value.digest))
    throw invalidObject();
  return value;
}
function shared<T extends ObjectRef>(obj:T):T & SharedRef {
  if(obj.owner.$kind!=="Shared" || uint(obj.owner.Shared.initialSharedVersion)==="0" ||
    BigInt(obj.owner.Shared.initialSharedVersion)>BigInt(obj.version))throw invalidObject();
  return obj as T & SharedRef;
}
function fields(obj:SuiClientTypes.Object<{json:true}>) {
  const f=record(obj.json);
  if(address(f.id)!==obj.objectId)throw invalidObject();
  return f;
}
function checkpoint(at:number,height:number,now:number) {
  return Number.isSafeInteger(at) && Number.isSafeInteger(height) && height>0 &&
    at>0 && now-at<MAX_AGE && at<=now+15_000;
}

export async function previewCetusFees(chain:Chain,req:PreviewRequest):Promise<FeePreview> {
  return (await prepareCetusFees(chain,req)).preview;
}

export async function prepareCetusFees(chain:Chain,req:PreviewRequest):Promise<FeeReview> {
  if(chain.net!=="testnet")throw new ApiError(400,"Cetus fee previews require Sui Testnet.");
  const owner=address(req.owner),positionId=address(req.position),poolId=address(req.pool);
  if(new Set([positionId,poolId,pins.config]).size!==3)throw new ApiError(400,"The position and pool must be distinct.");
  const signal=AbortSignal.timeout(chain.http.options.timeoutMs??18_000);
  const [anchor,core,integrate]=await Promise.all([
    chain.grpc(signal),
    chain.deployment(pins.core,pins.corePublished,true),
    chain.deployment(pins.integrate,pins.integratePublished,true),
  ]);
  const {client,epoch,at,checkpoint:height}=anchor;
  if(!checkpoint(at,height,chain.http.now()) || !/^(0|[1-9]\d{0,19})$/.test(epoch))
    throw unavailable("The Testnet checkpoint could not be verified.");
  uint(epoch);
  if(core.published!==pins.corePublished || integrate.published!==pins.integratePublished ||
    core.version!==pins.version || integrate.version!==pins.version)
    throw unavailable("The tracked Cetus packages changed. Fee previews are paused pending review.");

  const {objects}=await client.getObjects({objectIds:[positionId,poolId,pins.config],include:{json:true},signal});
  if(objects.length!==3)throw invalidObject();
  const position=objectRef(objects[0],positionId), pool=shared(objectRef(objects[1],poolId)),config=shared(objectRef(objects[2],pins.config));
  if(position.type!==pins.core+"::position::Position" || config.type!==pins.core+"::config::GlobalConfig")throw invalidObject();
  if(position.owner.$kind!=="AddressOwner" || position.owner.AddressOwner!==owner)throw changedOwner();
  const p=fields(position),f=fields(pool);
  const [a,b]=typeArgs(pool.type,pins.core+"::pool::Pool",2) as [string,string];
  if(a===b || address(p.pool)!==poolId || coinType(p.coin_type_a)!==a || coinType(p.coin_type_b)!==b)throw invalidObject();
  if(flag(f.is_pause))throw new ApiError(422,"This Cetus pool is paused.");
  const table=address(record(record(f.position_manager).positions).id);
  const fieldId=deriveDynamicFieldID(table,"0x2::object::ID",bcs.Address.serialize(positionId).toBytes());

  const [child,{referenceGasPrice},coins,metadataA,metadataB]=await Promise.all([
    client.getObject({objectId:fieldId,signal}),client.getReferenceGasPrice({signal}),
    client.listCoins({owner,coinType:SUI,limit:50,signal}),client.getCoinMetadata({coinType:a,signal}),client.getCoinMetadata({coinType:b,signal}),
  ]);
  const field=objectRef(child.object,fieldId);
  if(field.owner.$kind!=="ObjectOwner" || field.owner.ObjectOwner!==table || normalizeStructTag(field.type)!==feeFieldType)
    throw invalidObject();
  const price=uint(referenceGasPrice);
  if(price==="0" || BigInt(price)>BigInt(FEE_GAS_CAP))throw unavailable("Could not verify the Testnet gas price.");
  const checked=new Set([positionId,poolId,pins.config,fieldId,MOCKED_GAS_OBJECT_ID]);
  const cursors=new Set<string>();
  let gas:SuiClientTypes.Coin|undefined;
  let coinPage:SuiClientTypes.ListCoinsResponse=coins;
  for(let pageIndex=0;;pageIndex++){
    if(coinPage.objects.length>50)throw unavailable("The Testnet gas coin response exceeded its limit.");
    for(const coin of coinPage.objects){
      const id=address(coin.objectId);
      if(id!==coin.objectId || checked.has(id) || uint(coin.version)==="0" || !validDigest(coin.digest) ||
        coin.owner.$kind!=="AddressOwner" || coin.owner.AddressOwner!==owner || normalizeStructTag(coin.type)!==feeCoinType(SUI))
        throw unavailable("The sender-owned Testnet gas coin could not be verified.");
      checked.add(id);
      const balance=BigInt(uint(coin.balance));
      if(balance>=BigInt(FEE_GAS_CAP) && (!gas || balance>BigInt(gas.balance)))gas=coin;
    }
    if(gas || !coinPage.hasNextPage)break;
    if(pageIndex>=4)throw new ApiError(422,"No sender-owned Testnet SUI coin within the first 250 checked covers the 0.01 SUI simulation budget. No gas was charged.");
    if(typeof coinPage.cursor!=="string" || !coinPage.cursor || coinPage.cursor.length>2048 || cursors.has(coinPage.cursor))
      throw unavailable("The Testnet gas coin pagination could not be verified.");
    cursors.add(coinPage.cursor);
    coinPage=await client.listCoins({owner,coinType:SUI,limit:50,cursor:coinPage.cursor,signal});
  }
  if(!gas)throw new ApiError(422,"A sender-owned Testnet SUI coin must cover the 0.01 SUI simulation budget. No gas was charged.");
  const tokens=[metadataA,metadataB].map(({coinMetadata},i)=>{
    const type=i===0?a:b;
    if(!coinMetadata)throw unavailable("Testnet token metadata could not be verified.");
    return {type,symbol:label(coinMetadata.symbol),decimals:integer(coinMetadata.decimals,0,38)};
  });

  // Construct the only permitted call locally, using resolved object references
  // and no provider build step. Nothing on this route can sign or submit it.
  const ref=({objectId,version,digest}:ObjectRef)=>({objectId,version,digest});
  const terms:FeeTerms={network:"testnet",operation:"cetus-collect-fees",owner,position:ref(position),gas:ref(gas),
    pool:poolId,poolStart:pool.owner.Shared.initialSharedVersion,configStart:config.owner.Shared.initialSharedVersion,
    types:[a,b],price,epoch};
  const {bytes,digest}=await buildFeeCall(terms);
  signal.throwIfAborted();
  const effects=await client.simulateTransaction({transaction:bytes,include:FEE_INCLUDE,checksEnabled:true,doGasSelection:false,signal});
  const {raw,gasMist}=verifyFeeSimulation(effects,bytes,{owner,position,pool,config,field,gas,types:[a,b],epoch});
  const now=chain.http.now();
  const evidence=source("Cetus Testnet · unsigned simulation","estimated",now,MAX_AGE,at,height);
  evidence.expiresAt=Math.min(evidence.expiresAt,now+PREVIEW_LIFETIME);
  if(!checkpoint(at,height,now) || stale(evidence,now))throw unavailable("The Testnet checkpoint became stale. Run a new preview.");
  const preview:FeePreview={operation:"cetus-collect-fees",network:"testnet",owner,position:positionId,pool:poolId,
    fees:[holding(tokens[0]!,raw[0]),holding(tokens[1]!,raw[1])],gasMist,maximumGasMist:FEE_GAS_CAP,
    source:evidence,expiresAt:evidence.expiresAt};
  return {preview,plan:validatePlan({...terms,digest,checkpoint:height,observedAt:at,table})};
}
