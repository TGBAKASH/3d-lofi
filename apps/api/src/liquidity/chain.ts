import { SuiGrpcClient } from "@mysten/sui/grpc";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { genesis, source, stale, type Deployment, type Network, type Source, type Token } from "@citadel/liquidity/model";
import { address, coinType, integer } from "@citadel/liquidity/money";
import { flag, label, list, pages, record, timestamp, unavailable } from "./shared.ts";
import type { Transport } from "./transport.ts";

export interface MoveObject {
  id: string;
  version: string;
  type: string;
  owner?: string;
  shared: boolean;
  fields: Record<string,unknown>;
  lastTx?: string;
  lastMutation?: number;
  source: Source;
}
export interface ChainRead { data: Record<string,unknown>; source: Source }

const objectInfo = "address version owner{__typename ...on AddressOwner{address{address}}} previousTransaction{digest effects{timestamp}} ";
const contentsFields="contents{type{repr} json}";
const selection=objectInfo+"asMoveObject{"+contentsFields+"}";
export function objectRow(item: unknown, source: Source): MoveObject {
  const obj = record(item), id = address(obj.address);
  const contents = record(record(obj.asMoveObject ?? obj).contents);
  const fields = record(contents.json);
  if (address(fields.id) !== id) throw unavailable("Move object ID differs from its contents.");
  const owner = record(obj.owner);
  const prev = obj.previousTransaction ? record(obj.previousTransaction) : undefined;
  const digest = prev?.digest;
  return { id, version:String(integer(obj.version,1,Number.MAX_SAFE_INTEGER)), type:label(record(contents.type).repr,2048),
    owner: owner.__typename === "AddressOwner" ? address(record(owner.address).address) : undefined,
    shared: owner.__typename === "Shared", fields, source,
    lastTx: typeof digest === "string" && isValidTransactionDigest(digest) ? digest : undefined,
    lastMutation:prev?.effects ? timestamp(record(prev.effects).timestamp) : undefined };
}

export function typeArgs(type: string, base: string, expected: number) {
  if (!type.startsWith(base+"<") || !type.endsWith(">")) throw Error("Unsupported object type");
  const args = type.slice(base.length+1,-1).split(",").map(t=>coinType(t.trim()));
  if (args.length !== expected) throw Error("Unexpected type arguments");
  return args;
}

export class Chain {
  readonly net: Network;
  readonly http: Transport;
  private metadata = new Map<string, Token>();
  constructor(net: Network, http: Transport) { this.net = net; this.http = http; }

  async read(fields: string, vars: Record<string,unknown> = {}, declaration = ""): Promise<ChainRead> {
    const query = "query Glacier"+declaration+" {chainIdentifier checkpoint{sequenceNumber timestamp} "+fields+"}";
    const json = record(await this.http.json("Sui "+this.net+" GraphQL",this.http.rpc(this.net,"GRAPHQL"),
      {body:{query, variables:vars}, backup:this.http.rpc(this.net,"GRAPHQL",true),max:2_000_000}));
    if (json.errors) throw unavailable("Sui could not return the requested records.");
    const data = record(json.data);
    if (data.chainIdentifier !== genesis[this.net]) throw unavailable("Wrong Sui network. Results excluded.");
    const cp=record(data.checkpoint);
    const at=timestamp(cp.timestamp), now=this.http.now();
    const evidence=source("Sui GraphQL · "+this.net,"chain",now,120_000,at,integer(cp.sequenceNumber,1,Number.MAX_SAFE_INTEGER));
    if (!at || stale(evidence,now)) throw unavailable("The Sui checkpoint is stale. Results excluded.");
    return {data,source:evidence};
  }
  async objects(ids: string[], checkpoint?: number) {
    const keys = [...new Set(ids.map(id => address(id)))];
    const result = new Map<string,MoveObject>();
    if (keys.length > 160) throw Error("Too many objects");
    for (let i=0;i<keys.length;i+=40) {
      const batch=keys.slice(i,i+40);
      const {data,source}=await this.read("multiGetObjects(keys:$keys){"+selection+"}",
        {keys:batch.map(address=>({address,atCheckpoint:checkpoint}))},"($keys:[ObjectKey!]!)");
      const rows=list(data.multiGetObjects,40);
      if (rows.length !== batch.length) throw unavailable("Incomplete Sui object response.");
      for (let j=0;j<rows.length;j++) {
        if (!rows[j]) continue;
        const row=objectRow(rows[j],checkpoint===undefined?source:{...source,checkpoint});
        if (row.id !== batch[j]) throw unavailable("Sui object identity changed.");
        result.set(row.id,row);
      }
    }
    return result;
  }
  async owned(wallet: string, type: string, maxPages=4) {
    const owner = address(wallet);
    let observed: Source | undefined;
    const result = await pages(async cursor => {
      const {data,source}=await this.read("address(address:$owner,atCheckpoint:$at){objects(first:32,after:$after,filter:{type:$type}){nodes{"+objectInfo+contentsFields+"} pageInfo{endCursor hasNextPage}}}",
        {owner,type,after:cursor,at:observed?.checkpoint},"($owner:SuiAddress!,$type:String!,$after:String,$at:UInt53)");
      observed??=source;
      const connection=record(record(data.address).objects), info=record(connection.pageInfo);
      const items=list(connection.nodes,32).map(row=>{
        const obj=objectRow(row,observed!);
        if (obj.owner !== owner || obj.type !== type) throw unavailable("Could not verify address ownership and object type.");
        return obj;
      });
      return {items,cursor:typeof info.endCursor==="string" ? info.endCursor:undefined,more:flag(info.hasNextPage)};
    }, row=>row.id,maxPages);
    return { ...result, source:observed! };
  }
  async tokens(types: string[]) {
    const keys=[...new Set(types.map(coinType))];
    const uncached=keys.filter(k=>!this.metadata.has(k));
    if (uncached.length>160) throw Error("Metadata request exceeds limit");
    // Leave room for the checkpoint and network selections under GraphQL's
    // per-query backing store limit.
    const batches:string[][]=[];
    for(let i=0;i<uncached.length;i+=6) batches.push(uncached.slice(i,i+6));
    const fill=async(batch:string[])=>{
      // coinType restricts all identifiers to validated Move identifiers.
      const query=batch.map((key,j)=>"m"+j+":coinMetadata(coinType:"+JSON.stringify(key)+"){symbol decimals}").join(" ");
      const {data}=await this.read(query);
      batch.forEach((type,j)=>{
        if(!data["m"+j]) return;
        const value=record(data["m"+j]);
        let symbol=type.split("::")[2]!;
        try { symbol=label(value.symbol,32); } catch { /* the type is still unambiguous */ }
        if (this.metadata.size>=1500) this.metadata.delete(this.metadata.keys().next().value!);
        this.metadata.set(type,{type,symbol,decimals:integer(value.decimals,0,38)});
      });
    };
    for(let i=0;i<batches.length;i+=3) await Promise.all(batches.slice(i,i+3).map(fill));
    const result = new Map<string,Token>();
    for (const key of keys) {
      const meta=this.metadata.get(key);
      if(meta) result.set(key,{...meta});
    }
    return result;
  }
  async deployment(origin: string, expected: string, force=false): Promise<Deployment> {
    const load=async()=>{
      const {data}=await this.read("packageVersions(last:1,address:$address){nodes{address version previousTransaction{effects{timestamp}}}}",
        {address:address(origin)},"($address:SuiAddress!)");
      const v=record(list(record(data.packageVersions).nodes,1)[0]);
      return {origin,expected,published:address(v.address),version:integer(v.version,1,Number.MAX_SAFE_INTEGER),
        at:v.previousTransaction ? timestamp(record(record(v.previousTransaction).effects).timestamp) : undefined};
    };
    return force ? load() : this.http.cache.read(this.net+":deployment:"+origin+":"+expected,60_000,load);
  }
  async grpc(signal: AbortSignal) {
    const net = this.net, http=this.http;
    for (const backup of [false,true]) {
      const baseUrl=http.rpc(net,"GRPC",backup);
      if (!baseUrl) break;
      const client=new SuiGrpcClient({network:net,baseUrl,fetch:async(input,init)=>{
        http.budget(baseUrl);
        const start=http.now();
        try { return await http.options.fetcher(input,{...init,redirect:"error",signal:init?.signal?AbortSignal.any([signal,init.signal]):signal}); }
        finally {http.stats.upstreamMs+=http.now()-start;}
      }});
      const info=await client.ledgerService.getServiceInfo({},{abort:signal}).response.catch(()=>null);
      if(!info) continue;
      const at=Number(info.timestamp?.seconds)*1000+Math.floor(Number(info.timestamp?.nanos)/1e6);
      if (info.chainId!==genesis[net] || info.chain!==net || !Number.isSafeInteger(at) || http.now()-at>90_000 || at>http.now()+15_000)
        throw unavailable("Sui service identity or checkpoint could not be verified.");
      return {client,at,epoch:String(info.epoch),checkpoint:Number(info.checkpointHeight)};
    }
    throw unavailable("The Sui gRPC service is unavailable.");
  }
}
