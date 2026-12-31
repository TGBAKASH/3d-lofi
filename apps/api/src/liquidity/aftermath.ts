import { D, coinType, holding, integer, positive, uint } from "@citadel/liquidity/money";
import { source, type Quote, type Token } from "@citadel/liquidity/model";
import { label, list, record, unavailable, type ProtocolAdapter } from "./shared.ts";
import type { Transport } from "./transport.ts";
const root="https://aftermath.finance/api/";
function coinAmount(v:unknown,type:string) {
  const coin=record(v);
  if(coinType(coin.type)!==type) throw unavailable("Quote assets differ from request.");
  return uint(String(coin.amount).replace(/n$/,""));
}
export function aftermath(http:Transport) {
  const adapter:ProtocolAdapter={capability:{protocol:"aftermath",networks:["mainnet"],reads:["prices","routes"],operations:{}}};
  async function prices(types:string[]) {
    const coinTypes=[...new Set(types.map(coinType))].sort();
    if(!coinTypes.length || coinTypes.length>160) throw Error("Unsupported price batch");
    return http.cache.read("prices:"+coinTypes.join(","),35_000,async()=>{
      const marks=new Map<string,string>();
      for(let i=0;i<coinTypes.length;i+=40) {
        const batch=coinTypes.slice(i,i+40);
        const raw=record(await http.json("Aftermath prices",root+"prices",{body:{coinTypes:batch},max:80_000}));
        for(const type of batch) {
          try { marks.set(type,positive(raw[type]).toFixed()); } catch { /* no usable mark */ }
        }
      }
      return {marks,source:source("Aftermath · USD marks","estimated",http.now(),120_000)};
    });
  }
  async function mark(tokens:Map<string,Token>) {
    const result=await prices([...tokens.keys()]).catch(()=>null);
    if(result) for(const [type,usd] of result.marks) {
      const meta=tokens.get(type);
      if(meta) tokens.set(type,{...meta,usd,mark:result.source});
    }
    return !!result;
  }
  async function quote(a:Token,b:Token,amount:string,bps:number):Promise<Quote> {
    const coinInAmount=uint(amount);
    if(coinInAmount==="0" || a.type===b.type) throw Error("Invalid quote quantity");
    const slippageBps=integer(bps,0,300);
    const raw=record(await http.json("Aftermath quote",root+"router/trade-route",{
      body:{coinInAmount,coinInType:coinType(a.type),coinOutType:coinType(b.type)},timeout:8_000,retry:false}));
    if(coinAmount(raw.coinIn,a.type)!==coinInAmount) throw unavailable("Returned amount differs from the requested amount.");
    const output=coinAmount(raw.coinOut,b.type);
    const paths=list(raw.routes,20).map(r=>{
      const route=record(r);
      return {venues:list(route.paths,12).map(p=>label(record(p).protocolName,50)),
        input:coinAmount(route.coinIn,a.type),output:coinAmount(route.coinOut,b.type)};
    });
    if(!paths.length || paths.some(p=>!p.venues.length) || !BigInt(output) ||
      paths.reduce((acc,p)=>acc+BigInt(p.input),0n)!==BigInt(coinInAmount)) throw unavailable("Incomplete route breakdown.");
    const from=holding(a,coinInAmount),to=holding(b,output);
    return {network:"mainnet",source:source("Aftermath · exact input","indexed",http.now(),30_000),
      from,to,paths,slippageBps,floor:holding(b,BigInt(output)*BigInt(10000-slippageBps)/10000n),
      impactPct:from.usd && to.usd?new D(1).minus(new D(to.usd).div(from.usd)).mul(100).toFixed():undefined,
      warnings:["Indicative only. The floor is hypothetical. Gas is excluded."]};
  }
  return {...adapter,prices,mark,quote};
}
