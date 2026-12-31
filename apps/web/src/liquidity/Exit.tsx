import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { stale, type Holding, type Pool, type Quote } from "@citadel/liquidity/model";
import { percent, rawAmount, SUI, units } from "@citadel/liquidity/money";
import { saleUnits } from "../../../../packages/policy/src/executionCapacity";
import { analyzeCase, loadMarket, marketCase, snapshotFresh } from "../risk/case";
import { key, request } from "./api";
import { Facts, fmt, Load, Note, Panel, pct, SourceLine, useNow, Warnings, when } from "./ui";

export function BookExit({amount}:{amount:Holding}) {
  const now=useNow();
  const book=useQuery({queryKey:[key,"book"],queryFn:({signal})=>loadMarket(signal),retry:false,enabled:false});
  const order=BigInt(amount.raw)/100_000_000n*100_000_000n;
  const [error,set]=useState("");
  if(amount.token.type!==SUI||amount.token.decimals!==9)return null;
  if(order<1_000_000_000n)return <small>The SUI leg falls below the desk’s 1 SUI minimum.</small>;
  const sale=book.data?marketCase(book.data):undefined;
  if(sale){sale.ticket.quantity=units(order,9);sale.ticket.lotSize="0.1";}
  const result=sale&&analyzeCase(sale);
  const old=book.data&&!snapshotFresh(book.data,now);
  return <div className="gl-stack">
    <div className="gl-row"><h3>DeepBook · SUI to USDC</h3>
      <button className="gl-button" disabled={book.isFetching} onClick={()=>void book.refetch()}>Check visible bids</button></div>
    <small>Model {units(order,9)} SUI in 0.1 SUI lots. {units(BigInt(amount.raw)-order,9)} SUI stays unsold. Assumes a 10 bp fee, a 1% loss limit and no gas.</small>
    <Load name="DeepBook bids" query={book}/>
    <Warnings items={[error,result?.error,old&&"Book expired. Refresh the bids."]}/>
    {book.data&&sale&&result?.route&&<>
      <Facts items={[["Snapshot",when(book.data.observedAt,true)],["Visible fill",saleUnits(result.route.filled,9)+" SUI"],
        ["Modeled net",result.route.net===null?"Incomplete":saleUnits(result.route.net,6)+" USDC"]]}/>
      <button className="gl-button" disabled={!!old||book.isError} onClick={async()=>{
        try{const {inspectGlacierSale}=await import("../risk/RiskDesk");
          if(!snapshotFresh(book.data,Date.now()))throw Error();
          inspectGlacierSale(sale);
        }catch{set("Refresh bids before opening the desk.");}
      }}>Stress this sale in Execution desk <ArrowUpRight size={15}/></button>
    </>}
  </div>;
}
export function Exit({pool:p,holdings}:{pool:Pool;holdings?:Holding[]}) {
  const byType=(type:string)=>holdings?.find(h=>h.token.type===type);
  const initial=byType(p.a.type)?.raw==="0"?"b":"a";
  const [side,choose]=useState<"a"|"b">(initial);
  const [qty,set]=useState(byType(p[initial].type)?.units??"1");
  const [bps,change]=useState("50");
  const now=useNow();
  const inToken=p[side],outToken=side==="a"?p.b:p.a;
  const route=useMutation({retry:false,gcTime:0,mutationFn:async()=>{
    const amount=rawAmount(qty,inToken.decimals);
    if(amount==="0"||!/^\d{1,3}$/.test(bps)||Number(bps)>300)throw Error("Enter a positive amount and 0–300 basis points.");
    const q=await request<Quote>("quote",undefined,{id:p.id,protocol:p.protocol,side,units:qty,bps:Number(bps)});
    if(q.from.raw!==amount||q.from.token.type!==inToken.type||q.to.token.type!==outToken.type||
      q.network!=="mainnet"||q.slippageBps!==Number(bps))throw Error("Route differs from your inputs.");
    return q;
  }});
  const q=route.data;
  const sui=byType(SUI);
  if(p.network!=="mainnet")return <Note>Testnet holdings have no Mainnet exit valuation.</Note>;
  return <Panel title="Exit analysis" action={<span className="gl-tag">Read only</span>}>
    <p>Estimate a single swap after withdrawing liquidity. Aftermath may split the order across venues. The request sends coin types and size to the router.</p>
    <form onSubmit={e=>{e.preventDefault();if(!route.isPending)route.mutate();}}>
      <fieldset className="gl-fields" disabled={route.isPending}>
        <label className="gl-field"><span>Swap direction</span><select value={side} onChange={e=>{
          const s=e.target.value==="a"?"a":"b";choose(s);set(byType(p[s].type)?.units??"1");route.reset();
        }}><option value="a">{p.a.symbol} → {p.b.symbol}</option><option value="b">{p.b.symbol} → {p.a.symbol}</option></select></label>
        <label className="gl-field"><span>Input · {inToken.symbol}</span>
          <input required inputMode="decimal" value={qty} maxLength={64} onChange={e=>{set(e.target.value);route.reset();}}/></label>
        <label className="gl-field"><span>Slippage · bp</span>
          <input inputMode="numeric" required maxLength={3} value={bps} onChange={e=>{change(e.target.value);route.reset();}}/></label>
        <button className="gl-button gl-primary" type="submit">{route.isPending?"Checking route…":"Get quote"}</button>
      </fieldset>
    </form>
    {route.isError&&<Note tone="bad">{route.error.message}</Note>}
    {q&&<><Facts items={[
      ["Indicative output",q.to.units+" "+outToken.symbol],
      ["Floor at "+bps+" bp",q.floor.units+" "+outToken.symbol],
      ["Loss vs USD marks",pct(q.impactPct)],
      ...q.paths.map((r,i):[string,string]=>["Path "+(i+1)+" · "+pct(percent(r.input,q.from.raw)),r.venues.join(" → ")+" · "+fmt(units(r.output,outToken.decimals),8)+" "+outToken.symbol])
    ]}/><SourceLine source={q.source}/>
    <Warnings items={[...q.warnings,stale(q.source,now)&&"This route has expired. Request another quote."]}/></>}
    {sui&&<BookExit amount={sui}/>}
  </Panel>;
}
