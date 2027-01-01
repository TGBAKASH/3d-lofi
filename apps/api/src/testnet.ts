import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { isValidTransactionSignature } from "@mysten/sui/verify";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { checkPtbFinality, checkPtbSimulation, inspectPtb, PTB_INCLUDE, type PtbEffects, type PtbReport } from "../../../packages/policy/src/ptb.ts";
import { fullAddress, mist, CHAIN_GENESIS, validTime, type Intent, type Observation } from "../../../packages/policy/src/rulebook.ts";
import { ApiError } from "./http.ts";
import { checkpointMember } from "./checkpoint.ts";

export type SuiNetwork = "mainnet" | "testnet";
export const MAINNET_URL = "https://fullnode.mainnet.sui.io:443";
export const TESTNET_URL = "https://fullnode.testnet.sui.io:443";
export function suiClient(network: SuiNetwork = "mainnet", fetcher: typeof fetch = fetch) {
  const baseUrl = network === "mainnet" ? MAINNET_URL : TESTNET_URL;
  return new SuiGrpcClient({ network, baseUrl, fetch: (input, init) => fetcher(input, { ...init, redirect: "error" }) });
}
export function testnetClient(fetcher: typeof fetch = fetch) {
  return suiClient("testnet", fetcher);
}
export interface SuiEvidence {
  bytes:Uint8Array;
  observation:Observation;
  inspection:PtbReport;
}
export interface Network {
  build(intent:Intent,gasCap:string,signal:AbortSignal,occupied?:readonly string[]):Promise<SuiEvidence>;
  recheck(intent:Intent,bytes:Uint8Array,signal:AbortSignal):Promise<SuiEvidence>;
  simulate(intent:Intent,tx:SuiEvidence,signal:AbortSignal):Promise<PtbEffects>;
  signature(bytes:Uint8Array,signature:string,sender:string):Promise<boolean>;
  /** Only the explicit, single-use human submission branch calls this method. */
  deliver(bytes:Uint8Array,signature:string,signal:AbortSignal):Promise<string>;
  receipt(intent:Intent,bytes:Uint8Array,observation:Observation,sim:PtbEffects,signal:AbortSignal):Promise<ReceiptLookup>;
}
export type ReceiptLookup={kind:"record";effects:PtbEffects}|{kind:"expired"|"unknown"};
const unavailable=(message:string)=>new ApiError(422,message);
export function createNetwork(client: SuiGrpcClient = testnetClient(), clock: () => number = Date.now, network: SuiNetwork = "testnet"): Network {
  const expectedGenesis = CHAIN_GENESIS[network];
  async function anchor(signal: AbortSignal) {
    const { response: r } = await client.ledgerService.getServiceInfo({}, { abort: signal });
    const checkpointAt = Number(r.timestamp?.seconds) * 1000 + Math.floor(Number(r.timestamp?.nanos) / 1e6);
    const now = clock();
    if (r.chain !== network || r.chainId !== expectedGenesis || !mist(String(r.epoch), true) || !mist(String(r.checkpointHeight)) ||
        !validTime(checkpointAt) || !validTime(now) || now - checkpointAt > 90_000 || checkpointAt > now + 15_000)
      throw unavailable("The provider could not establish a current checkpoint on the pinned Sui " + network + ".");
    return { network: r.chain, chainId: r.chainId, epoch: String(r.epoch), checkpoint: String(r.checkpointHeight), checkpointAt };
  }
  async function funds(sender:string,signal:AbortSignal):Promise<Observation> {
    const base=await anchor(signal);
    const [{balance:b},{referenceGasPrice}]=await Promise.all([
      client.getBalance({owner:sender,coinType:"0x2::sui::SUI",signal}),client.getReferenceGasPrice({signal}),
    ]);
    if(!/^0x0*2::sui::SUI$/.test(b.coinType) || !mist(b.balance,true) || !mist(b.coinBalance,true) || !mist(b.addressBalance,true) ||
        BigInt(b.balance)!==BigInt(b.coinBalance)+BigInt(b.addressBalance) || !mist(String(referenceGasPrice)))
      throw unavailable("The native SUI coin balance or reference gas price is incomplete.");
    return {...base,balance:b.coinBalance,referenceGasPrice:String(referenceGasPrice),observedAt:clock()};
  }
  async function coins(sender:string,required:bigint,signal:AbortSignal,exclude?:Set<string>) {
    const selected:{objectId:string;digest:string;version:string}[]=[];
    const seen=new Set<string>();
    let available=0n;
    let cursor:string|undefined;
    for(let page=0;page<5;page++){
      const result=await client.listCoins({owner:sender,coinType:"0x2::sui::SUI",limit:50,cursor,signal});
      const sorted=result.objects.slice().sort((a,b)=>BigInt(a.balance)>BigInt(b.balance)?-1:BigInt(a.balance)<BigInt(b.balance)?1:a.objectId.localeCompare(b.objectId));
      for(const coin of sorted){
        if(!fullAddress(coin.objectId) || !mist(coin.version) || !isValidTransactionDigest(coin.digest) ||
            !/^0x0*2::coin::Coin<0x0*2::sui::SUI>$/.test(coin.type) || !mist(coin.balance,true) ||
            coin.owner.$kind!=="AddressOwner" || coin.owner.AddressOwner!==sender || seen.has(coin.objectId))
          throw unavailable("Could not verify unique sender-owned SUI gas coins.");
        seen.add(coin.objectId);
        if(exclude?.has(coin.objectId)||coin.balance==="0")continue;
        selected.push({objectId:coin.objectId,digest:coin.digest,version:coin.version});
        available+=BigInt(coin.balance);
        if(available>=required)return selected;
      }
      if(!result.hasNextPage||!result.cursor||result.cursor===cursor)break;
      cursor=result.cursor;
    }
    throw unavailable("Available SUI coins cannot cover payment and gas within the first 250 checked. Reserved coins and address-balance gas are excluded.");
  }
  async function sameCoins(inspection:PtbReport,signal:AbortSignal) {
    const refs=inspection.gasPayments;
    if(!refs.length || refs.length>250)return false;
    for(let i=0;i<refs.length;i+=50){
      const chunk=refs.slice(i,i+50);
      const {objects}=await client.getObjects({objectIds:chunk.map(r=>r.objectId),signal});
      if(objects.length!==chunk.length || objects.some((c,index)=>{
        const ref=chunk[index]!;
        return c instanceof Error || c.objectId!==ref.objectId || c.version!==ref.version || c.digest!==ref.digest ||
          c.owner.$kind!=="AddressOwner" || c.owner.AddressOwner!==inspection.sender ||
          !/^0x0*2::coin::Coin<0x0*2::sui::SUI>$/.test(c.type);
      }))return false;
    }
    return true;
  }
  function inspect(intent:Intent,bytes:Uint8Array,observation:Observation) {
    const inspection=inspectPtb(bytes,{...intent,epoch:observation.epoch});
    return {bytes,observation,inspection};
  }
  return {
    async build(intent,gasCap,signal,occupied) {
      const observation=await funds(intent.sender,signal);
      if(!mist(gasCap)||!mist(intent.amount)||!fullAddress(intent.recipient)||intent.asset!=="SUI"||intent.network!==network)
        throw unavailable("A direct SUI "+network+" instruction is required.");
      // Fixed upper bound, with no provider-inserted commands, sponsor or substituted gas.
      const budget=BigInt(gasCap)<10_000_000n?BigInt(gasCap):10_000_000n;
      const maximum=BigInt(intent.amount)+budget;
      if(BigInt(observation.balance)<maximum)throw unavailable("The observed sender-owned SUI coins cannot cover this payment and its maximum gas. No hold was taken.");
      const refs=await coins(intent.sender,maximum,signal,new Set(occupied));
      const tx=new Transaction();
      tx.setSender(intent.sender);
      tx.setGasPayment(refs);
      tx.setGasPrice(observation.referenceGasPrice);
      tx.setGasBudget(String(budget));
      tx.setExpiration({Epoch:observation.epoch});
      const [part]=tx.splitCoins(tx.gas,[intent.amount]);
      tx.transferObjects([part!],intent.recipient);
      const bytes=await tx.build();
      signal.throwIfAborted();
      return inspect(intent,bytes,observation);
    },
    async recheck(intent,bytes,signal){
      const observation=await funds(intent.sender,signal);
      const tx=inspect(intent,bytes,observation);
      if(!tx.inspection.ok || !(await sameCoins(tx.inspection,signal)))throw unavailable("The transaction epoch, coins or ownership changed. Start a new review.");
      return tx;
    },
    async simulate(intent,tx,signal) {
      const result=await client.simulateTransaction({transaction:tx.bytes,include:PTB_INCLUDE,checksEnabled:true,doGasSelection:false,signal});
      return checkPtbSimulation({...intent,epoch:tx.observation.epoch},tx.bytes,result);
    },
    async signature(bytes,signature,sender){
      try {return await isValidTransactionSignature(bytes,signature,{offline:true,address:sender});}
      catch {return false;}
    },
    async deliver(bytes,signature,signal) {
      const response=await client.executeTransaction({transaction:bytes,signatures:[signature],signal});
      return (response.$kind==="Transaction"?response.Transaction:response.FailedTransaction).digest;
    },
    async receipt(intent,bytes,observation,sim,signal) {
      const expected={...intent,epoch:observation.epoch};
      const report=inspectPtb(bytes,expected);
      if(!report.ok || !report.digest)return {kind:"unknown"};
      const fresh=await anchor(signal);
      if(BigInt(fresh.checkpoint)<BigInt(observation.checkpoint) || BigInt(fresh.epoch)<BigInt(observation.epoch))return {kind:"unknown"};
      let result;
      try {
        result=await client.getTransaction({digest:report.digest,include:PTB_INCLUDE,signal});
      } catch(e){
        if(e instanceof Error && "reason" in e && e.reason==="notFound" && BigInt(fresh.epoch)>BigInt(observation.epoch) &&
            await sameCoins(report,signal)) return {kind:"expired"};
        return {kind:"unknown"};
      }
      const effects=checkPtbFinality(expected,bytes,result,sim);
      if(!effects.timestampMs || !effects.checkpoint || !mist(effects.checkpoint) ||
          effects.timestampMs<observation.checkpointAt-15_000 || effects.timestampMs>clock()+15_000 ||
          BigInt(effects.checkpoint)<BigInt(observation.checkpoint) ||
          BigInt(effects.checkpoint)>BigInt(fresh.checkpoint))return {kind:"unknown"};
      if(!effects.verified)return {kind:"record",effects};
      const raw=result.$kind==="Transaction"?result.Transaction.effects.bcs:result.FailedTransaction.effects.bcs;
      if(!raw)return {kind:"unknown"};
      // A missing checkpoint is never evidence of an unexecuted transaction.
      const membership=await checkpointMember(client,{transaction:report.digest,effects:raw,
        sequence:BigInt(effects.checkpoint),epoch:BigInt(observation.epoch),timestampMs:effects.timestampMs},signal);
      if(!membership)return {kind:"unknown"};
      return {kind:"record",effects:{...effects,membership}};
    },
  };
}
