import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { CetusClmmSDK, FetchPositionFeesEventRaw, FetchPositionRewardsEventRaw } from "@cetusprotocol/sui-clmm-sdk";
import { source, type Batch, type Pool, type Position, type Holding, type Network } from "@citadel/liquidity/model";
import { address, coinType, holding, signedTick, totalUsd, uint } from "@citadel/liquidity/money";
import { composition, rangeState } from "@citadel/liquidity/range";
import { type Chain, type MoveObject } from "./chain.ts";
import { cetus, type PoolReader, sqrtAt, turbos } from "./pools.ts";
import { collect, record, unavailable } from "./shared.ts";

export function clmmRange(f:Record<string,unknown>,pool:Pool) {
  if(address(f.pool)!==pool.id || coinType(f.coin_type_a)!==pool.a.type || coinType(f.coin_type_b)!==pool.b.type)
    throw Error("Position does not belong to this pair");
  return rangeState(pool,signedTick(record(f.tick_lower_index).bits),signedTick(record(f.tick_upper_index).bits),uint(f.liquidity,128),sqrtAt);
}
export function directPosition(wallet:string,obj:MoveObject,pool:Pool,child?:Record<string,unknown>):Position {
  if(address(wallet)!==obj.owner) throw Error("Wrong owner");
  const isC=pool.protocol==="cetus", nft=obj.fields;
  if(isC && obj.type!==cetus[pool.network].clmm_pool.package_id+"::position::Position")throw Error("Wrong position type");
  if(!isC && (pool.network!=="mainnet" || obj.type!==turbos.origin+"::position_nft::TurbosPositionNFT" ||
    !child || address(nft.position_id)!==address(child.id) ||
    !coinType(nft.fee_type).endsWith("::fee"+pool.feePpm+"bps::FEE"+pool.feePpm+"BPS")))throw Error("Wrong Turbos position identity");
  const f=isC?nft:{...child,pool:nft.pool_id,coin_type_a:nft.coin_type_a,coin_type_b:nft.coin_type_b};
  const range=clmmRange(f,pool);
  const holdings=composition(pool,range,sqrtAt);
  const result: Position={id:obj.id,kind:"direct",protocol:pool.protocol,owner:wallet,network:pool.network,pool,source:obj.source,
    lastTx:obj.lastTx,lastMutation:obj.lastMutation,range,holdings,value:totalUsd(holdings),warnings:[]};
  if(child && !isC) {
    result.reference=address(child.id);
    result.fees=[holding(pool.a,uint(child.tokens_owed_a)),holding(pool.b,uint(child.tokens_owed_b))];
    if(Array.isArray(child.reward_infos) && child.reward_infos.length===pool.rewards.length) {
      const info=child.reward_infos;
      result.incentives=pool.rewards.map((r,i)=>holding(r.token,uint(record(info[i]).amount_owed)));
    }
    result.accrualSource=obj.source;
    result.warnings.push("Turbos amounts owed are stored counters. Additional unsettled growth is excluded.");
  }
  return result;
}

const fetchOrigins={
  mainnet:["0x45d8b5727430ccbc1202de8fd841ca23d3c49a6ef7968286d6266e1ac2c9b4a3","0x996c4d9480708fb8b92aa7acf819fb0497b5ec8e65ba06601cae2fb6db3312c3"],
  testnet:["0x36187418dd79415d50e2e5903f9b3caca582052005f062959c86da64e82107a9","0x36187418dd79415d50e2e5903f9b3caca582052005f062959c86da64e82107a9"]
} as const;

export function decodeClaims(net: Network, items:Position[], events:readonly {eventType:string;bcs:Uint8Array}[]) {
  const claims = new Map<string,{fees?:Holding[];incentives?:Holding[]}>();
  for(const item of items)claims.set(item.id,{});
  for(const event of events) {
    const fee=event.eventType===fetchOrigins[net][0]+"::fetcher_script::FetchPositionFeesEvent";
    const reward=event.eventType===fetchOrigins[net][1]+"::fetcher_script::FetchPositionRewardsEvent";
    if(!fee&&!reward) continue;
    const raw=fee?FetchPositionFeesEventRaw.parse(event.bcs):FetchPositionRewardsEventRaw.parse(event.bcs);
    const p=items.find(x=>x.id===raw.position_id), c=claims.get(raw.position_id);
    if(!p||!c)throw Error("Unrelated position");
    if("fee_owned_a" in raw) {
      if(c.fees)throw Error("Duplicate fee response");
      c.fees=[holding(p.pool.a,uint(raw.fee_owned_a)),holding(p.pool.b,uint(raw.fee_owned_b))];
    } else {
      if(c.incentives || raw.data.length!==p.pool.rewards.length)throw Error("Unexpected incentives");
      c.incentives=raw.data.map((amount,i)=>holding(p.pool.rewards[i]!.token,uint(amount)));
    }
  }
  return claims;
}
export async function fetchClaims(chain:Chain,items:Position[]) {
  if(!items.length)return;
  const signal=AbortSignal.timeout(11_000);
  const {client,at,checkpoint}=await chain.grpc(signal);
  const sdk=CetusClmmSDK.createSDK({env:chain.net});
  for(let i=0;i<items.length;i+=12) {
    const batch=items.slice(i,i+12);
    const tx=new Transaction();
    tx.setSender("0x0"); // Cetus read-only fetcher, never signable.
    for(const p of batch) {
      const args={pool_id:p.pool.id,position_id:p.id,coin_type_a:p.pool.a.type,coin_type_b:p.pool.b.type};
      sdk.Position.buildFetchPosFee(args,tx);
      sdk.Rewarder.buildFetchPosReward({...args,rewarder_types:p.pool.rewards.map(r=>r.token.type)},tx);
    }
    const res=await client.simulateTransaction({transaction:tx,checksEnabled:true,signal,include:{events:true}});
    if(!res.Transaction || !res.Transaction.status.success)continue;
    const claims=decodeClaims(chain.net,batch,res.Transaction.events);
    for(const p of batch) {
      Object.assign(p,claims.get(p.id));
      p.accrualSource=source("Cetus fetcher · unsigned simulation","estimated",chain.http.now(),90_000,at,checkpoint);
    }
  }
}
async function turbosChildren(chain: Chain, items:MoveObject[]) {
  const children=new Map<string,Record<string,unknown>>();
  for(let i=0;i<items.length;i+=8) {
    const group=items.slice(i,i+8);
    const selections=group.map((obj,k)=>"p"+k+':dynamicObjectField(name:{type:"address",bcs:"'+bcs.Address.serialize(obj.id).toBase64()+
      '"}){value{...on MoveObject{address contents{json type{repr}}}}}').join(" ");
    const {data}=await chain.read('address(address:"0xf5762ae5ae19a2016bb233c72d9a4b2cba5a302237a82724af66292ae43ae52d",atCheckpoint:$at){'+selections+'}',
      {at:group[0]!.source.checkpoint},"($at:UInt53!)");
    group.forEach((nft,k)=>{
      const field=record(data.address)["p"+k];
      if(!field)return;
      const obj=record(record(field).value), c=record(obj.contents);
      if(address(obj.address)===address(nft.fields.position_id) && record(c.type).repr===turbos.origin+"::position_manager::Position")
        children.set(nft.id,record(c.json));
    });
  }
  return children;
}

export async function readPositions(reader:PoolReader,wallet:string):Promise<Batch<Position>> {
  const {chain,venue}=reader,isC=venue==="cetus";
  if(!isC && chain.net!=="mainnet")throw unavailable("Turbos reads require Mainnet.");
  const type=reader.origin+(isC?"::position::Position":"::position_nft::TurbosPositionNFT");
  const owned=await chain.owned(wallet,type);
  const warnings:string[]=[];
  if(owned.partial)warnings.push("Only the first 128 position objects were inspected.");
  if(!owned.items.length)return {items:[],warnings,partial:owned.partial,cachedAt:owned.source.fetchedAt};
  return resolvePositions(reader,wallet,owned.items,warnings);
}

export async function readDirectPosition(readers:{cetus:PoolReader;turbos?:PoolReader},wallet:string,id:string) {
  const chain=readers.cetus.chain;
  const owner=address(wallet),positionId=address(id);
  const obj=(await chain.objects([positionId])).get(positionId);
  if(!obj||obj.id!==positionId||obj.shared||obj.owner!==owner||!obj.source.checkpoint)
    throw unavailable("Could not verify position ownership.");
  const reader=obj.type===readers.cetus.origin+"::position::Position"?readers.cetus:
    chain.net==="mainnet"&&obj.type===turbos.origin+"::position_nft::TurbosPositionNFT"?readers.turbos:undefined;
  if(!reader||reader.chain!==chain)throw unavailable("Unsupported direct position on the selected network.");
  const batch=await resolvePositions(reader,owner,[obj],[]);
  const item=batch.items[0];
  if(!item||item.id!==positionId||item.pool.source.checkpoint!==obj.source.checkpoint)
    throw unavailable("The position and pool checkpoints disagree.");
  return {...item,warnings:[...new Set([...item.warnings,...batch.warnings])]};
}

async function resolvePositions(reader:PoolReader,wallet:string,objects:MoveObject[],warnings:string[]):Promise<Batch<Position>> {
  const chain=reader.chain,isC=reader.venue==="cetus",source=objects[0]!.source;
  const poolId=(obj:MoveObject)=>address(isC?obj.fields.pool:obj.fields.pool_id);
  const [result,children]=await Promise.all([
    reader.resolve(objects.map(poolId),source.checkpoint),
    isC?new Map<string,Record<string,unknown>>():turbosChildren(chain,objects)
  ]);
  warnings.push(...result.warnings);
  const pools=new Map(result.items.map(p=>[p.id,p]));
  const items=collect(objects,obj=>directPosition(wallet,obj,pools.get(poolId(obj))!,children.get(obj.id)),warnings,"positions");
  if(!items.length)throw unavailable("Position objects were found but could not be paired with verified pools.");
  if(isC) {
    await fetchClaims(chain,items).catch(()=>undefined);
    for(const p of items)if(!p.fees || !p.incentives)p.warnings.push("Current claimable amounts could not be confirmed.");
    if(items.some(p=>!p.fees || !p.incentives)) warnings.push("Some fee or incentive reads were incomplete.");
  }
  return {items,warnings,partial:!!warnings.length,cachedAt:source.fetchedAt};
}
