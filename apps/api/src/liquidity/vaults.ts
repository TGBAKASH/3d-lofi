import { address, holding, integer, totalUsd, uint } from "@citadel/liquidity/money";
import { type Batch, type Position, type Source, type Vault } from "@citadel/liquidity/model";
import { composition } from "@citadel/liquidity/range";
import { typeArgs } from "./chain.ts";
import { sqrtAt, vaultPackage as pkg, type PoolReader } from "./pools.ts";
import { clmmRange } from "./positions.ts";
import { collect, flag, list, pages, record, unavailable } from "./shared.ts";

export function vaultPosition(owner:string, vault:Vault, rawShares:string, evidence:Source):Position {
  const supply=BigInt(uint(vault.supply)),shares=BigInt(uint(rawShares,128));
  if(shares<=0n || shares>supply)throw Error("Share amount exceeds supply");
  const liquidity=BigInt(vault.range.liquidity)*shares/supply;
  const range={...vault.range,liquidity:String(liquidity),active:vault.range.active&&liquidity>0n};
  const holdings=composition(vault.pool,range,sqrtAt);
  return {id:vault.id,owner:address(owner),kind:"vault",protocol:"cetus",network:"mainnet",
    source:evidence,range,pool:vault.pool,vault,shares:holding(vault.share,shares),holdings,value:totalUsd(holdings),
    warnings:["Pro rata deployed liquidity only. Harvest buffers, reinvestment and withdrawal costs are excluded."]};
}

export async function readVaults(reader: PoolReader):Promise<Batch<Vault>> {
  const {chain}=reader;
  if(chain.net!=="mainnet" || reader.venue!=="cetus")throw unavailable("Only Mainnet Cetus managed vaults are supported.");
  const warnings:string[]=[];
  const entries=await pages(async cursor=>{
    const {data}=await chain.read("address(address:$table){dynamicFields(first:16,after:$cursor){nodes{name{json type{repr}} value{...on MoveValue{json}}} pageInfo{hasNextPage endCursor}}}",
      {table:pkg.table,cursor},"($table:SuiAddress!,$cursor:String)");
    const fields=record(record(data.address).dynamicFields),info=record(fields.pageInfo);
    const items=list(fields.nodes,16).map(item=>{
      const row=record(item),name=record(row.name);
      if(record(name.type).repr!==address("0x2",true)+"::object::ID")throw Error("Unexpected vault key");
      return {id:address(name.json),pool:address(record(row.value).json)};
    });
    return {items,more:flag(info.hasNextPage),cursor:typeof info.endCursor==="string"?info.endCursor:undefined};
  },x=>x.id,2);
  if(entries.partial)warnings.push("Showing the first 32 registry entries.");
  if(!entries.items.length)return {items:[],warnings};
  const [objects,deployment]=await Promise.all([chain.objects(entries.items.map(e=>e.id)),chain.deployment(pkg.origin,pkg.published).catch(()=>undefined)]);
  const rows=collect(entries.items,e=>{
    const o=objects.get(e.id)!;
    if(!o.shared || e.pool!==address(o.fields.pool))throw Error("Unverified vault to pool link");
    const share=typeArgs(o.type,pkg.origin+"::vaults::Vault",1)[0]!;
    return {...e,o,share};
  },warnings,"vault objects");
  if(!rows.length)throw unavailable("No registered Cetus vault could be verified.");
  const at=rows[0]!.o.source.checkpoint!;
  const positions=new Map<string,Record<string,unknown>>();
  async function children() {
    for(let i=0;i<rows.length;i+=5) {
      const group=rows.slice(i,i+5);
      const query=group.map((r,k)=>'v'+k+':address(address:"'+r.id+'",atCheckpoint:$at){dynamicField(name:{type:"'+pkg.key+'",bcs:"AA=="}){value{...on MoveValue{type{repr} json}}}}').join(" ");
      const {data}=await chain.read(query,{at},"($at:UInt53!)");
      group.forEach((r,k)=>{
        const field=record(data["v"+k]).dynamicField;
        const legacy=list(r.o.fields.positions,1)[0];
        let wrapper=legacy;
        if(field) {
          const value=record(record(field).value);
          if(record(value.type).repr!=="0x11ea791d82b5742cc8cab0bf7946035c97d9001d7c3803a93f119753da66f526::pool::WrappedPositionNFT")return;
          wrapper=value.json;
        }
        // The Move field is spelled clmm_postion in the deployed wrapped NFT.
        if(wrapper)positions.set(r.id,record(record(wrapper).clmm_postion));
      });
    }
  }
  const [resolved,tokens]=await Promise.all([reader.resolve(rows.map(r=>r.pool),at),chain.tokens(rows.map(r=>r.share)),children()]);
  warnings.push(...resolved.warnings);
  const items=collect(rows,({o,id,pool:poolId,share:shareType}):Vault=>{
    const pool=resolved.items.find(p=>p.id===poolId)!,share=tokens.get(shareType);
    const f=o.fields,position=positions.get(id)!;
    const range=clmmRange(position,pool);
    if(!share || range.liquidity!==uint(f.liquidity,128))throw Error("Vault accounting mismatch");
    return {id,network:"mainnet",protocol:"cetus",pool,share,range,wrapped:address(position.id),deployment,
      supply:uint(record(record(f.lp_token_treasury).total_supply).value),paused:flag(f.is_pause),
      rebalancing:integer(f.status,0,255)!==1,feeBps:integer(f.protocol_fee_rate,0,10000),
      underlying:composition(pool,range,sqrtAt),source:o.source,
      warnings:deployment?.published===pkg.published?[]:["Vault package requires review."]};
  },warnings,"managed vaults");
  if(!items.length)throw unavailable("Vault share or wrapped position details are unavailable.");
  return {items,warnings,partial:!!warnings.length,cachedAt:chain.http.now()};
}
export async function readShares(reader:PoolReader,wallet:string,vaults:Batch<Vault>):Promise<Batch<Position>> {
  const owner=address(wallet);
  const items:Position[]=[],warnings=[...vaults.warnings];
  for(let i=0;i<vaults.items.length;i+=8) {
    const batch=vaults.items.slice(i,i+8);
    const query=batch.map((v,k)=>'b'+k+':balance(coinType:"'+v.share.type+'"){totalBalance}').join(" ");
    const {data,source}=await reader.chain.read("address(address:$owner){address "+query+"}",{owner},"($owner:SuiAddress!)");
    const account=record(data.address);
    if(address(account.address)!==owner)throw unavailable("Wrong vault share owner.");
    batch.forEach((v,k)=>{
      const amount=uint(record(account["b"+k]).totalBalance,128);
      if(amount!=="0")items.push(vaultPosition(owner,v,amount,source));
    });
  }
  return {items,warnings,partial:vaults.partial,cachedAt:reader.chain.http.now()};
}
