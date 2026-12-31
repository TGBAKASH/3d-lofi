import { bcs, compareBcsBytes } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { borrowerValue, type BorrowerHealth, type BorrowerRead, type MarginAccount, type Two } from "@citadel/liquidity/borrower";
import { source, stale, type Token } from "@citadel/liquidity/model";
import { address, integer, uint } from "@citadel/liquidity/money";
import { type Chain, type MoveObject, typeArgs } from "./chain.ts";
import { margin } from "./margin.ts";
import { collect, record, unavailable } from "./shared.ts";

// Mainnet upgraded Pyth price info objects from the 3.5.0 SDK. USDSUI
// has no supported margin pair in this deployment.
const oracles=new Map<string,string>([
  [margin.pools[0][1],"0x89b2add829cb6fcd017153fff428bc9faec4d06d643ecfc435af5b55a9e987f0"],
  [margin.pools[1][1],"0x6ddfc6f9921e55998cbc2e68f78eba897981d79ac17f66c5277bc38954a2a3f8"],
  [margin.pools[2][1],"0x562957f70afaf8a0870e2959abc3e3f327a8159f803d8c56cff27ac2df260477"],
  [margin.pools[3][1],"0xdbea8600eeeb0399df58c28e73b8201ae880a954813131d33bfa6902ccdadd24"],
  [margin.pools[4][1],"0xa8023b552578bd5036be60d3132306882469d1871cb4bec3099c47dece08c4cd"],
  [margin.pools[5][1],"0x4f7ff4518b4cf33b162d76e70632d8f0a6e04441a058a138959d7a2384cffe60"],
]);
const invalid=()=>unavailable("DeepBook could not verify the account, pair or current debt. Refresh the account list.");
const managerType=margin.origin+"::margin_manager::MarginManager";
const ids=bcs.vector(bcs.Address);
type View={returnValues:readonly {bcs:Uint8Array}[]};
type Anchor=Awaited<ReturnType<Chain["grpc"]>>;
const include={commandResults:true,effects:true} as const;
function values(row:View|undefined,count:number) {
  if(!row || row.returnValues.length!==count)throw invalid();
  return row.returnValues.map(v=>v.bcs);
}
function decoded(data:Uint8Array|undefined,length:number) {
  if(!(data instanceof Uint8Array)||data.length!==length)throw invalid();
  return data;
}
const number=(data?:Uint8Array)=>uint(bcs.U64.parse(decoded(data,8)));
const id=(data?:Uint8Array)=>address(bcs.Address.parse(decoded(data,32)));
const pair=(row?:View)=>values(row,2).map(number) as Two<string>;
function registry(tx:Transaction,owner:string) {
  tx.moveCall({target:margin.published+"::margin_registry::get_margin_manager_ids",
    arguments:[tx.object(margin.registry),tx.pure.address(owner)]});
}
function registeredIds(row:View|undefined) {
  const raw=values(row,1)[0]!;
  if(!raw?.length || raw.length>3201 || raw[0]!>100 || raw.length!==1+32*raw[0]!)throw invalid();
  const result=ids.parse(raw).map(x=>address(x));
  if(new Set(result).size!==result.length || compareBcsBytes(ids.serialize(result).toBytes(),raw)!==0)throw invalid();
  return result;
}
function poolId(asset:Token) {
  const pin=margin.pools.find(p=>p[1]===asset.type);
  if(!pin || asset.decimals!==pin[2] || !oracles.has(asset.type))throw invalid();
  return pin[0];
}
export function marginAccount(obj:MoveObject,owner:string,tokens:Map<string,Token>):MarginAccount {
  const f=obj.fields;
  if(!obj.shared || obj.id!==address(f.id) || address(f.owner)!==owner ||
    address(record(f.balance_manager).owner)!==obj.id)throw invalid();
  const [a,b]=typeArgs(obj.type,managerType,2) as Two<string>;
  const base=tokens.get(a),quote=tokens.get(b);
  if(!base || !quote || a===b || base.type!==a || quote.type!==b)throw invalid();
  const assets:Two<Token>=[base,quote], pools=assets.map(poolId);
  const shares:Two<string>=[uint(f.borrowed_base_shares),uint(f.borrowed_quote_shares)];
  if(shares[0]!=="0" && shares[1]!=="0")throw invalid();
  const debtSide=shares[0]!=="0"?0:shares[1]!=="0"?1:null;
  if(debtSide===null?f.margin_pool_id!==null:address(f.margin_pool_id)!==pools[debtSide])throw invalid();
  return {id:obj.id,pool:address(f.deepbook_pool),owner,assets,shares,debtSide};
}

function buildRead(account:MarginAccount,withPrices:boolean) {
  const tx=new Transaction();
  tx.setSender("0x0");
  const o=(id:string)=>tx.object(id);
  const types=account.assets.map(a=>a.type);
  const pools=account.assets.map(poolId);
  const manager=(fn:string)=>tx.moveCall({target:margin.published+"::margin_manager::"+fn,
    typeArguments:types,arguments:[o(account.id)]});
  const config=(fn:string)=>tx.moveCall({target:margin.published+"::margin_registry::"+fn,
    arguments:[o(margin.registry),tx.pure.id(account.pool)]});
  registry(tx,account.owner);
  tx.moveCall({target:"0x2::clock::timestamp_ms",arguments:[tx.object.clock()]});
  manager("owner");manager("deepbook_pool");manager("borrowed_shares");
  config("get_deepbook_pool_margin_pool_ids");config("liquidation_risk_ratio");
  tx.moveCall({target:margin.published+"::margin_manager::calculate_assets",
    typeArguments:types,arguments:[o(account.id),o(account.pool)]});
  const side=account.debtSide;
  if(side!==null){
    tx.moveCall({target:margin.published+"::margin_manager::calculate_debts",
      typeArguments:[...types,types[side]!],arguments:[o(account.id),o(pools[side]!),tx.object.clock()]});
    if(withPrices){
      // manager_state alone does not enforce oracle age. Always pair it with
      // the validating entry point, in the same simulation and with the same inputs.
      const args=[account.id,margin.registry,...types.map(t=>oracles.get(t)!),account.pool,...pools,margin.clock].map(o);
      for(const fn of ["risk_ratio","manager_state"])
        tx.moveCall({target:margin.published+"::margin_manager_upgraded::"+fn,typeArguments:types,arguments:args});
    }
  }
  return tx;
}

export function decodeBorrower(rows:readonly View[],account:MarginAccount,withPrices:boolean,now:number):BorrowerHealth {
  const side=account.debtSide;
  if(rows.length!==(side===null?8:withPrices?11:9) || !registeredIds(rows[0]).includes(account.id))throw invalid();
  const at=integer(number(values(rows[1],1)[0]),1,Number.MAX_SAFE_INTEGER);
  const s=source("DeepBook · unsigned Mainnet read","estimated",now,30_000,at);
  if(stale(s,now) || id(values(rows[2],1)[0])!==account.owner || id(values(rows[3],1)[0])!==account.pool ||
    pair(rows[4]).some((v,i)=>v!==account.shares[i]) ||
    values(rows[5],2).some((v,i)=>id(v)!==poolId(account.assets[i]!)))throw invalid();
  const threshold=number(values(rows[6],1)[0]);
  if(BigInt(threshold)<1_000_000_000n || BigInt(threshold)>1_000_000_000_000n)throw invalid();
  const balances=pair(rows[7]), debts:Two<string>=side===null?["0","0"]:pair(rows[8]);
  const result:BorrowerHealth={manager:account.id,source:s,threshold,balances,debts};
  if(side===null)return result;
  if(debts[side]==="0" || debts[side===0?1:0]!=="0")throw invalid();
  if(!withPrices)return result;
  const ratio=number(values(rows[9],1)[0]), state=values(rows[10],14);
  if(id(state[0])!==account.id || id(state[1])!==account.pool || number(state[2])!==ratio ||
    [...balances,...debts].some((v,i)=>v!==number(state[i+3])))throw invalid();
  const price=(i:number)=>({raw:number(state[i]),decimals:integer(bcs.U8.parse(decoded(state[i+1],1)),0,18)});
  const prices:Two<ReturnType<typeof price>>=[price(7),price(9)];
  if(borrowerValue(account,result,prices).ratio!==ratio)throw invalid();
  result.valuation={ratio,prices};
  return result;
}

async function inspect(anchor:Anchor,account:MarginAccount,signal:AbortSignal,now:()=>number) {
  const run=(prices:boolean)=>anchor.client.simulateTransaction({
    transaction:buildRead(account,prices),checksEnabled:true,include,signal,
  });
  let prices=account.debtSide!==null;
  let result=await run(prices);
  // Only fall back to the two unpriced quantities, never to an unchecked ratio.
  if(prices&&result.$kind==="FailedTransaction"){
    prices=false;result=await run(false);
  }
  if(!result.Transaction?.status.success || !result.commandResults)throw invalid();
  return decodeBorrower(result.commandResults,account,prices,now());
}

export async function readBorrower(chain:Chain,wallet:string,manager?:string):Promise<BorrowerRead> {
  if(chain.net!=="mainnet")throw invalid();
  const owner=address(wallet), signal=AbortSignal.timeout(22_000);
  const [anchor,deploy]=await Promise.all([chain.grpc(signal),chain.deployment(margin.origin,margin.published)]);
  if(deploy.version!==8 || deploy.published!==margin.published)throw invalid();
  const tx=new Transaction();tx.setSender("0x0");registry(tx,owner);
  tx.moveCall({target:"0x2::clock::timestamp_ms",arguments:[tx.object.clock()]});
  const r=await anchor.client.simulateTransaction({transaction:tx,checksEnabled:true,include,signal});
  if(!r.Transaction?.status.success || r.commandResults?.length!==2)throw invalid();
  const registered=registeredIds(r.commandResults[0]);
  if(manager && !registered.includes(address(manager)))throw invalid();
  const at=integer(number(values(r.commandResults[1],1)[0]),1,Number.MAX_SAFE_INTEGER);
  const src=source("DeepBook Margin registry · Mainnet","estimated",chain.http.now(),60_000,at);
  if(stale(src,chain.http.now()))throw invalid();
  const warnings:string[]=[];
  const [objects,tokens]=await Promise.all([chain.objects(registered),chain.tokens(registered.length?[...oracles.keys()]:[])]);
  const accounts=collect(registered,k=>marginAccount(objects.get(k)!,owner,tokens),warnings,"margin accounts");
  const selected=accounts.find(a=>a.id===manager);
  if(manager&&!selected)throw invalid();
  const health=selected?await inspect(anchor,selected,signal,()=>chain.http.now()):undefined;
  if(stale(src,chain.http.now()))throw invalid();
  return {owner,network:"mainnet",accounts,source:src,warnings,health};
}
