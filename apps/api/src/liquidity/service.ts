import { fileURLToPath } from "node:url";
import type { IncomingMessage } from "node:http";
import type { Batch, Details, Network, Pool, Position, Venue } from "@citadel/liquidity/model";
import { poolRisk } from "@citadel/liquidity/risk";
import { lendingPriceMarkets } from "@citadel/liquidity/lendingPrices";
import { readLendingPrices } from "./lendingPrices.ts";
import { address, decimal, integer, rawAmount } from "@citadel/liquidity/money";
import { snapshotRates } from "@citadel/liquidity/yield";
import { ApiError, readBody } from "../http.ts";
import type { ProviderOptions } from "../providers.ts";
import { Chain } from "./chain.ts";
import { PoolReader, poolKey } from "./pools.ts";
import { poolDetails, readTransactions } from "./details.ts";
import { readDirectPosition, readPositions } from "./positions.ts";
import { prepareCetusFees, previewCetusFees } from "./feePreview.ts";
import { readFeeReceipt } from "./feeReceipt.ts";
import { validatePlan, type FeePlan } from "@citadel/liquidity/feeCall";
import { margin, readMarginPools, readMarginSupply } from "./margin.ts";
import { SupplierReader } from "./concentration.ts";
import { readBorrower } from "./borrower.ts";
import { readReserves } from "./suilend.ts";
import { readShares, readVaults } from "./vaults.ts";
import { aftermath } from "./aftermath.ts";
import { openHistory, type PublicSample, type History } from "./history.ts";
import { Transport, WindowLimit } from "./transport.ts";
import { publicError, unavailable, type ProtocolAdapter } from "./shared.ts";

const bad = (msg="Invalid liquidity request.") => new ApiError(400,msg);
function parse<T>(fn:()=>T):T { try {return fn();} catch {throw bad();} }
function venue(s:unknown):Venue { if(s==="cetus"||s==="turbos")return s;throw bad("Unsupported venue."); }
function net(s:unknown):Network { if(s==="mainnet"||s==="testnet")return s;throw bad("Specify Mainnet or Testnet."); }
function exact(data:Record<string,unknown>,keys:string[]) {
  if(Object.keys(data).some(key=>!keys.includes(key)))throw bad();
}
function id(input:unknown) {return parse(()=>address(input));}

export function sample(p:Pool):PublicSample {
  const values:PublicSample["values"]={price:p.price,tick:p.tick,liquidity:p.liquidity,feePpm:p.feePpm,
    reserveA:p.reserveA,reserveB:p.reserveB,paused:p.paused,a:p.a.type,b:p.b.type};
  if(p.deployment)values.package=p.deployment.published;
  if(p.lastTx)values.tx=p.lastTx;
  if(p.a.usd)values.usdA=p.a.usd;
  if(p.b.usd)values.usdB=p.b.usd;
  if(p.a.mark||p.b.mark)values.markAt=(p.a.mark??p.b.mark)!.fetchedAt;
  if(p.protocolSharePpm!==undefined)values.cutPpm=p.protocolSharePpm;
  if(p.tvl!==undefined)values.tvl=p.tvl;
  if(p.volume24!==undefined)values.volume=p.volume24;
  if(p.grossFees24!==undefined)values.gross=p.grossFees24;
  if(p.market){values.market=p.market.label; values.marketAt=p.market.fetchedAt;}
  Object.assign(values,snapshotRates(p));
  return {key:poolKey(p),source:p.source,values};
}

export function createLiquidity(options:ProviderOptions, file?:string, clock=Date.now) {
  const http=new Transport(options,clock);
  const main=new Chain("mainnet",http), test=new Chain("testnet",http);
  const readers={cetus:new PoolReader(main,"cetus"),turbos:new PoolReader(main,"turbos")};
  const testReader=new PoolReader(test,"cetus");
  const quotes=aftermath(http);
  const limit=new WindowLimit();
  const feeLimit=new WindowLimit();
  const marginLimit=new WindowLimit();
  const supplierLimit=new WindowLimit();
  const markets=()=>http.cache.read("mainnet:margin-pools",30_000,()=>readMarginPools(main));
  const suppliers=new SupplierReader(main,markets);
  let history: History|undefined;
  let closed=false;
  const stats={reads:0,ms:0,walletReads:0,walletMs:0,storageErrors:0};
  function storage() {
    if(closed)throw new Error("Closed");
    return history??=openHistory(file??fileURLToPath(new URL("../../data/liquidity.sqlite",import.meta.url)),clock);
  }
  function write(entries:PublicSample[],warnings:string[]) {
    try{storage().append(entries);}
    catch{stats.storageErrors++;warnings.push("Market history could not be saved.");}
  }
  function assess(d:Details) {
    const key=poolKey(d.pool);
    let past:PublicSample[]=[];
    try{past=storage().read(key,2,600);}catch{stats.storageErrors++;}
    const report=poolRisk(d,past,clock());
    const values:PublicSample["values"]={version:report.version,coverage:report.coverage,status:report.status,
      interval:d.interval,price:d.pool.price,liquidity:d.pool.liquidity,triggered:report.checks.filter(c=>c.state==="triggered").map(c=>c.id).join(","),
      unknown:report.checks.filter(c=>c.state==="unknown").map(c=>c.id).join(",")};
    if(report.score!==undefined)values.score=report.score;
    if(report.vol)values.volatility=report.vol.daily;
    if(report.metrics?.central)values.central=report.metrics.central;
    if(report.delta)values.volumeChange=report.delta;
    if(report.tvlChange)values.tvlChange=report.tvlChange;
    if(report.change)values.liquidityChange=report.change;
    if(d.pool.lastTx)values.tx=d.pool.lastTx;
    if(d.pool.deployment)values.package=d.pool.deployment.published;
    for(const dimension of report.scores)if(dimension.points!==undefined)values[dimension.id]=dimension.points;
    const snapshot:PublicSample={key:key+":risk",source:{...d.source,label:"Guardian · "+d.source.label,quality:"estimated"},values};
    return {report,snapshot};
  }
  function adapter(protocol:Venue) {
    const reader=readers[protocol];
    const isC=protocol==="cetus";
    return {
      capability:{protocol,networks:isC?["mainnet","testnet"]:["mainnet"],
        reads:["pools","depth","position","positions","activity","fees","rewards","history",...(isC?["vaults","fee-preview","fee-receipt"]:[])],operations:{}},
      async pools(page:number) {
        const b=await reader.pools(page);
        const warnings=[...b.warnings];
        write(b.items.map(sample),warnings);
        return {...b,warnings};
      },
      details:async(id:string,interval:"hour"|"day")=>{
        const result=await http.cache.read("detail:"+protocol+":"+id+":"+interval,40_000,()=>poolDetails(reader,id,interval));
        const warnings=[...result.warnings];
        const depth=result.depth;
        const entries=[sample(result.pool)];
        if(interval==="hour")entries.push(assess(result).snapshot);
        if(depth.length)entries.push({key:poolKey(result.pool)+":depth",source:result.source,
          values:Object.fromEntries(depth.map(b=>[String(b.tick),b.liquidity]))});
        write(entries,warnings);
        return {...result,warnings};
      },
      positions:(wallet:string,network:Network)=>{
        if(network==="testnet"&&!isC)throw bad("Turbos is Mainnet only.");
        return readPositions(network==="testnet"?testReader:reader,wallet);
      },
      vaults:isC?()=>http.cache.read("vaults",45_000,()=>readVaults(reader)):undefined,
    } satisfies ProtocolAdapter;
  }
  const adapters={cetus:adapter("cetus"),turbos:adapter("turbos")};
  async function positions(owner:string,network:Network,section:unknown):Promise<Batch<Position>> {
    if(section==="vaults") {
      if(network!=="mainnet")throw bad("Vaults require Mainnet.");
      return readShares(readers.cetus,owner,await adapters.cetus.vaults!());
    }
    return adapters[venue(section)].positions(owner,network);
  }
  async function route(req:IncomingMessage,url:URL) {
    const action=url.pathname.slice("/api/liquidity/".length);
    const peer=req.socket.remoteAddress??"unknown";
    const post=req.method==="POST";
    if(!limit.allow(peer+(post?":post":":get"),clock(),post?36:100,60_000))throw new ApiError(429,"Too many reads. Retry in one minute.");
    if(!post){
      if(req.headers["transfer-encoding"]||Number(req.headers["content-length"])>0)throw bad();
      const used=new Set<string>();
      const params:Record<string,string>={};
      for(const [k,v] of url.searchParams) {
        if(used.has(k)||!/^[a-z]+$/.test(k)||v.length>90)throw bad();
        used.add(k);params[k]=v;
      }
      if(action==="status") {
        exact(params,[]);
        const cetus={...adapters.cetus.capability,reads:[...adapters.cetus.capability.reads,
          ...(options.env.GLACIER_TESTNET_FEE_REVIEW==="enabled"?["fee-prepare"]:[])]};
        return {sources:[cetus,adapters.turbos.capability,quotes.capability,
          {protocol:"deepbook",networks:["mainnet"],reads:["margin-pools","margin-history","margin-supply","margin-accounts","margin-concentration","margin-prices"],operations:{}},
          {protocol:"suilend",networks:["mainnet"],reads:["suilend-reserves"],operations:{}}],
          stats:{...stats,...http.stats,history:history?.stats()}};
      }
      if(action==="suilend-reserves"){
        exact(params,[]);
        return http.cache.read("mainnet:suilend-reserves",30_000,()=>readReserves(main));
      }
      if(action==="margin-pools"){
        exact(params,[]);
        const batch=await markets();
        const warnings=[...batch.warnings];
        write(batch.items.map(pool=>({key:"mainnet:deepbook:"+pool.id,source:pool.source,values:{
          supply:pool.supply,borrow:pool.borrow,cash:pool.cash,utilization:pool.metrics.utilization,
          supplyApr:pool.metrics.supplyApr,borrowApr:pool.metrics.borrowApr,
          room:pool.metrics.withdrawalRoom,asset:pool.asset.type,
        }})),warnings);
        return {...batch,warnings};
      }
      if(action==="margin-prices"){
        exact(params,["id"]);
        const pool=id(params.id);
        const pin=lendingPriceMarkets.find(p=>p.pool===pool);
        if(!pin)throw bad("Unknown lending price market.");
        return readLendingPrices(http,pin);
      }
      if(action==="margin-concentration"){
        exact(params,["id","checkpoint"]);
        const pool=id(params.id);
        if(!margin.pools.some(([key])=>key===pool))throw bad("Unknown DeepBook Margin pool.");
        const checkpoint=params.checkpoint===undefined?undefined:parse(()=>integer(params.checkpoint,1,Number.MAX_SAFE_INTEGER));
        if(!supplierLimit.allow(peer,clock(),18,30_000))throw new ApiError(429,"Pause supplier scans for 30 seconds and retry.");
        return suppliers.read(pool,checkpoint);
      }
      if(action==="margin-history"){
        exact(params,["id"]);
        const pool=id(params.id);
        if(!margin.pools.some(([key])=>key===pool))throw bad("Unknown DeepBook Margin pool.");
        return {samples:storage().read("mainnet:deepbook:"+pool,7,2016)};
      }
      if(action==="pools"){
        exact(params,["protocol","page"]);
        return adapters[venue(params.protocol)].pools(parse(()=>integer(params.page??"0",0,2000)));
      }
      if(action==="vaults"){exact(params,[]);return adapters.cetus.vaults!();}
      if(action==="risk"){
        exact(params,["protocol","id"]);
        const data=await adapters[venue(params.protocol)].details(id(params.id),"hour");
        return {report:assess(data).report,source:data.source,warnings:data.warnings};
      }
      if(action==="pool"){
        exact(params,["protocol","id","interval"]);
        const interval=params.interval??"hour";
        if(interval!=="hour"&&interval!=="day")throw bad();
        return adapters[venue(params.protocol)].details(id(params.id),interval);
      }
      if(action==="history"){
        exact(params,["protocol","id","days","kind"]);
        const kind=params.kind??"pool";
        if(kind!=="depth"&&kind!=="pool"&&kind!=="risk")throw bad();
        const key="mainnet:"+venue(params.protocol)+":"+id(params.id)+(kind==="pool"?"":":"+kind);
        return {samples:storage().read(key,parse(()=>integer(params.days??90,1,120)),kind==="depth"?100:5000)};
      }
    } else {
      if(url.search || Number(req.headers["content-length"])>4096)throw bad();
      const body=await readBody(req);
      if(JSON.stringify(body).length>4096)throw bad();
      if(action==="margin-supply"||action==="margin-accounts"){
        const borrower=action==="margin-accounts";
        exact(body,borrower?["owner","network","manager"]:["owner","network"]);
        if(body.network!=="mainnet")throw bad("DeepBook Margin reads require Mainnet.");
        const owner=id(body.owner);
        const manager=body.manager===undefined?undefined:id(body.manager);
        if(borrower&&!marginLimit.allow(peer,clock(),12,60_000))throw new ApiError(429,"Too many margin checks. Retry in one minute.");
        const start=performance.now();
        try {
          if(borrower)return await http.cache.read("private:borrower:"+owner+":"+(manager??"list"),0,()=>readBorrower(main,owner,manager));
          return await http.cache.read("private:margin:"+owner,0,()=>readMarginSupply(main,owner));
        } finally {stats.walletReads++;stats.walletMs+=Math.round(performance.now()-start);}
      }
      if(action==="position"){
        exact(body,["owner","network","id"]);
        const owner=id(body.owner),network=net(body.network),position=id(body.id);
        const start=performance.now();
        try {
          return await http.cache.read("private:position:"+network+":"+owner+":"+position,0,()=>
            readDirectPosition(network==="testnet"?{cetus:testReader}:readers,owner,position));
        }finally{stats.walletReads++;stats.walletMs+=Math.round(performance.now()-start);}
      }
      if(action==="positions"){
        exact(body,["owner","network","protocol"]);
        const owner=id(body.owner),network=net(body.network);
        const start=performance.now();
        try {
          return await http.cache.read("private:"+owner+":"+network+":"+String(body.protocol),0,()=>positions(owner,network,body.protocol));
        } finally {stats.walletReads++;stats.walletMs+=Math.round(performance.now()-start);}
      }
      if(action==="activity"){
        exact(body,["network","id","protocol","position"]);
        const network=net(body.network),protocol=venue(body.protocol);
        if(network==="testnet"&&protocol!=="cetus")throw bad();
        const poolId=id(body.id),positionId=id(body.position);
        const reader=network==="testnet"?testReader:readers[protocol];
        const [pool]=(await reader.resolve([poolId])).items;
        if(!pool||pool.id!==poolId||pool.protocol!==protocol||pool.network!==network)throw unavailable("Pool is unavailable.");
        return readTransactions(reader.chain,pool,positionId);
      }
      if(action==="fee-receipt"){
        exact(body,["plan"]);
        const plan=parse(()=>validatePlan(body.plan as FeePlan));
        if(!feeLimit.allow(peer+":receipt",clock(),12,60_000))throw new ApiError(429,"Too many receipt checks. Retry in one minute.");
        try{return await readFeeReceipt(test,plan);}
        catch(e){
          if(e instanceof ApiError&&e.status===409)return {outcome:"unconfirmed",digest:plan.digest,network:"testnet"};
          throw e;
        }
      }
      if(action==="fee-preview"||action==="fee-prepare"){
        exact(body,["owner","network","protocol","position","pool"]);
        if(body.network!=="testnet"||body.protocol!=="cetus")throw bad("Fee previews require Cetus on Testnet.");
        const owner=id(body.owner),position=id(body.position),pool=id(body.pool);
        if(!feeLimit.allow(peer,clock(),8,60_000))throw new ApiError(429,"Too many fee previews. Retry in one minute.");
        if(action==="fee-prepare"){
          if(options.env.GLACIER_TESTNET_FEE_REVIEW!=="enabled")throw new ApiError(403,"Testnet wallet review is disabled.");
          return http.cache.read("fee-prepare:"+owner+":"+position+":"+pool,0,()=>prepareCetusFees(test,{owner,position,pool}));
        }
        return http.cache.read("fee-preview:"+owner+":"+position+":"+pool,0,()=>previewCetusFees(test,{owner,position,pool}));
      }
      if(action==="quote"){
        exact(body,["id","protocol","side","units","bps"]);
        const protocol=venue(body.protocol);
        if((body.side!=="a"&&body.side!=="b") || typeof body.units!=="string")throw bad();
        const quantity=body.units,poolId=id(body.id);
        if(!/^\d+(?:\.\d+)?$/.test(quantity))throw bad();
        if(parse(()=>decimal(quantity)).isZero())throw bad("Enter a positive amount.");
        const bps=parse(()=>integer(body.bps,0,300));
        const [pool]=(await readers[protocol].resolve([poolId])).items;
        if(!pool||pool.id!==poolId||pool.protocol!==protocol||pool.network!=="mainnet")throw unavailable("Pool is unavailable.");
        const [a,b]=body.side==="a"?[pool.a,pool.b]:[pool.b,pool.a];
        const amount=parse(()=>rawAmount(quantity,a.decimals));
        if(amount==="0")throw bad("Enter a positive amount.");
        return quotes.quote(a,b,amount,bps);
      }
    }
    throw new ApiError(404,"Unknown liquidity resource.");
  }
  return {
    adapters,main,test,positions,
    async handle(req:IncomingMessage,url:URL) {
      const start=performance.now();
      try{return await route(req,url);}
      catch(e){if(e instanceof ApiError)throw e;throw new ApiError(502,publicError(e));}
      finally{stats.reads++;stats.ms+=Math.round(performance.now()-start);}
    },
    close(){closed=true;suppliers.close();history?.close();}
  };
}
