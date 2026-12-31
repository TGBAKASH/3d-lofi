import { useEffect, useState } from "react";
import { stale, type Network, type Position } from "@citadel/liquidity/model";
import { DAY, decimal, totalUsd } from "@citadel/liquidity/money";
import { portfolio } from "@citadel/liquidity/portfolio";
import { useAccount, validId } from "./api";

export type Observation={
  at:number;value?:string;fees?:string;rewards?:string;active:number;count:number;
  positions:{id:string;value?:string;fees?:string;rewards?:string;active:boolean;at:number;checkpoint?:number;source:string;price:string;liquidity:string}[];
};
export const observationKey=(net:Network,address:string)=>"glacier.wallet.v1."+net+"."+address;
export function capture(items:Position[],now:number):Observation|undefined {
  if(!items.length||items.some(p=>[p.source,p.pool.source,p.accrualSource,...p.holdings.map(h=>h.token.mark)]
    .some(s=>s&&stale(s,now))))return;
  const total=portfolio(items);
  return {at:Math.max(...items.map(p=>p.source.fetchedAt)),value:total.unpriced?undefined:total.value,
    fees:total.partialFees?undefined:total.feeValue,rewards:total.partialRewards?undefined:total.rewardValue,
    count:total.positions.length,active:total.active,
    positions:total.positions.map(p=>({id:p.id,at:p.source.observedAt??p.source.fetchedAt,checkpoint:p.source.checkpoint,
      source:p.source.label,value:p.value,fees:totalUsd(p.fees??[]),rewards:totalUsd(p.incentives??[]),
      active:p.range.active&&!p.pool.paused,price:p.pool.price,liquidity:p.pool.liquidity}))};
}
export function appendObservation(rows:Observation[],next:Observation,now:number) {
  const last=rows.at(-1);
  if(last&&last.at>=next.at)return rows;
  const bucket=(at:number)=>Math.floor(at/900_000);
  const kept=rows.filter(r=>r.at>now-DAY*120&&bucket(r.at)!==bucket(next.at));
  // Bound storage even when a wallet owns hundreds of positions.
  return [...kept,next].slice(-Math.max(10,Math.min(2048,Math.floor(4000/Math.max(1,next.count)))));
}
function decode(text:string|null) {
  if(text===null)return null;
  if(text.length>4_000_000)throw Error("Invalid history");
  const rows=JSON.parse(text) as Observation[];
  const valid=(v?:string)=>v===undefined||!!decimal(v);
  if(!Array.isArray(rows)||rows.length>2048||rows.some(r=>!Number.isSafeInteger(r.at)||r.at<=0||r.at>Date.now()+15_000||
    !Array.isArray(r.positions)||r.positions.length>288||!valid(r.value)||!valid(r.fees)||!valid(r.rewards)||
    !Number.isInteger(r.count)||!Number.isInteger(r.active)||r.positions.some(p=>!validId(p.id)||!Number.isSafeInteger(p.at)||
      !valid(p.value)||!valid(p.rewards)||!valid(p.fees)||typeof p.active!=="boolean")))throw Error("History format mismatch");
  return rows;
}
export function useObservations(items:Position[],ready:boolean) {
  const {owner,network}=useAccount();
  const key=owner?observationKey(network,owner):"";
  const [record,set]=useState<{key:string;rows:Observation[]|null;issue?:string}>();
  const latest=ready?Math.max(0,...items.map(p=>p.source.fetchedAt)):0;
  function update(action:"read"|"enable"|"forget") {
    if(!key)return;
    try {
      if(action==="forget"){localStorage.removeItem(key);set({key,rows:null});return;}
      let rows=decode(localStorage.getItem(key));
      if(!rows&&action==="enable")rows=[];
      if(rows&&ready) {
        const next=capture(items,Date.now());
        if(next)rows=appendObservation(rows,next,Date.now());
      }
      if(rows&&(action==="enable"||ready))localStorage.setItem(key,JSON.stringify(rows));
      set({key,rows});
    } catch {set({key,rows:null,issue:"Local history is unavailable. Check device storage or clear this wallet’s history."});}
  }
  useEffect(()=>{
    update("read");
    function changed(e:StorageEvent){if(e.key===key||e.key===null)update("read");}
    window.addEventListener("storage",changed);
    return ()=>window.removeEventListener("storage",changed);
  },[key,latest,ready]);
  const current=record?.key===key?record:null;
  return {enabled:!!current?.rows,rows:current?.rows??[],issue:current?.issue,
    enable:()=>update("enable"),forget:()=>update("forget")};
}
