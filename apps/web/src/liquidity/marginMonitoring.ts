import type { Finding } from "@citadel/liquidity/alerts";
import { borrowerValue, type BorrowerRead } from "@citadel/liquidity/borrower";
import { marginPools } from "@citadel/liquidity/lendingMarkets";
import { stale, type Source } from "@citadel/liquidity/model";
import { address, integer, short, uint, units } from "@citadel/liquidity/money";
import { check } from "@citadel/liquidity/risk";

function current(s:Source,now:number,lifetime:number) {
  return s.quality==="estimated" && Number.isSafeInteger(s.observedAt) && Number.isSafeInteger(s.fetchedAt) &&
    s.expiresAt<=Math.min(s.observedAt!,s.fetchedAt)+lifetime && !stale(s,now);
}

// Both the manual Lending view and Guardian consume only the checked response.
export function verifiedBorrower(d:BorrowerRead,owner:string,manager:string|undefined,now:number) {
  if(d.owner!==address(owner) || d.network!=="mainnet" || !current(d.source,now,60_000) ||
    d.accounts.length>100 || new Set(d.accounts.map(a=>a.id)).size!==d.accounts.length)
    throw Error("Margin account identity mismatch.");
  for(const a of d.accounts) {
    if(a.owner!==owner || a.id!==address(a.id) || a.pool!==address(a.pool) ||
      a.assets.length!==2 || a.assets[0].type===a.assets[1].type || a.shares.length!==2 ||
      ![0,1,null].includes(a.debtSide) || a.shares.some((v,i)=>(uint(v)!=="0")!==(a.debtSide===i)) ||
      a.assets.some(t=>!marginPools.some(([,type,dp])=>type===t.type&&dp===t.decimals)))
      throw Error("Margin manager identity or debt side mismatch.");
  }
  const a=d.accounts.find(x=>x.id===manager),h=d.health;
  if(manager){
    if(!a || !h || h.manager!==manager || !current(h.source,now,30_000) ||
      h.balances.length!==2 || h.debts.length!==2 ||
      BigInt(uint(h.threshold))<1_000_000_000n || BigInt(h.threshold)>1_000_000_000_000n ||
      h.debts.some((n,i)=>(uint(n)!=="0")!==(i===a.debtSide)) ||
      h.valuation&&borrowerValue(a,h,h.valuation.prices).ratio!==h.valuation.ratio)
      throw Error("Margin evidence is inconsistent or expired.");
    h.balances.forEach(n=>uint(n));
  }else if(h)throw Error("Unexpected margin evidence.");
  return d;
}

export function marginFinding(manager:string,d:BorrowerRead|undefined,buffer:number,now:number):Finding {
  const account=d?.accounts.find(a=>a.id===manager);
  const h=d?.health;
  const finding:Finding={subject:"margin:"+manager,target:"#glacier/lending",label:"DeepBook · "+short(manager),checks:[]};
  if(!account||!h||h.manager!==manager||!current(h.source,now,30_000))return finding;
  finding.label=account.assets.map(t=>t.symbol).join(" / ")+" · "+short(manager);
  const empty=account.debtSide===null;
  const unknown=!empty&&!h.valuation;
  const cutoff=BigInt(h.threshold)*BigInt(100+integer(buffer,1,100));
  const ratio=h.valuation?.ratio,scaled=ratio===undefined?undefined:BigInt(ratio);
  const critical=scaled!==undefined&&scaled<=BigInt(h.threshold);
  const capped=scaled===1_000_000_000_000n;
  const near=empty?false:scaled===undefined||capped&&scaled*100n<=cutoff?undefined:scaled*100n<=cutoff;
  const detail=empty?"No outstanding debt.":unknown?"The risk ratio is unknown.":
    "Risk ratio "+(capped?"at least ":"")+units(ratio!,9)+"×. Liquidation is possible below "+units(h.threshold,9)+
    "×. The alert buffer is "+buffer+"% above the threshold.";
  finding.checks=[
    check("liquidation",critical?"At or below liquidation threshold":"Near liquidation threshold",near,
      critical?"critical":"warning",detail,h.source,critical||empty?"observation":"heuristic"),
    check("oracle","Margin prices unavailable",unknown,"warning",empty?"No debt needs pricing.":unknown?
      "The latest check verified debt without a validated price. Liquidation risk is unknown.":"The protocol validated both prices.",
      h.source,"observation")
  ];
  return finding;
}
