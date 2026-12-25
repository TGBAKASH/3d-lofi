import { evaluatePolicy } from './engine.ts';
import { isValidSuiAddress, normalizeSuiAddress } from './canonical.ts';
import { toBaseUnits } from './amounts.ts';
import type { PolicyContext, AgentId, Proposal } from './types.ts';

const DAY = 86_400_000;
export interface ForecastInput extends Pick<PolicyContext,'policy'|'spendHistory'|'replayLog'|'now'> {
  amount: string;
  recipient: string;
  agent: AgentId;
}

/** Project the same draft through each expiry in the local rolling window.
 * No synthetic dry run or signable proposal is produced. */
export function forecast(input: ForecastInput) {
  const {policy,spendHistory,replayLog,now,agent} = input;
  const amount = toBaseUnits(input.amount,'SUI');
  if (!amount || amount==='0' || BigInt(amount)>18446744073709551615n)
    throw new Error('Enter a positive SUI amount with up to nine decimal places, within the u64 limit.');
  if (!isValidSuiAddress(input.recipient)) throw new Error('Use 0x followed by 1 to 64 hexadecimal digits.');
  const recipient = normalizeSuiAddress(input.recipient);
  const transfers = spendHistory.filter(s=>s.asset==='SUI' && s.at<=now && s.at>now-DAY);
  const records = replayLog.filter(r=>r.at<=now && r.at>now-DAY);
  const boundaries=new Set([...transfers,...records].map(r=>r.at+DAY));
  const expiry=policy.agents.find(g=>g.agentId===agent)?.expiresAt;
  if(expiry!==undefined && expiry>now && expiry<=now+DAY) boundaries.add(expiry);
  const expires=[...boundaries].sort((a,b)=>a-b);
  const previewPolicy = {...policy,requireSimulation:false};
  const check=(at:number)=>{
    const proposal:Proposal={
      id:'forecast-'+at, nonce:'forecast-'+at, createdAt:at, agentId:agent, vaultId:policy.vaultId,
      declared:{action:'transfer',recipient,asset:'SUI',amount},
      intent:{action:'transfer',commands:[{kind:'transfer',to:recipient,asset:'SUI',amount}]},
    };
    const result=evaluatePolicy({policy:previewPolicy,proposal,spendHistory:transfers,replayLog:records,now:at});
    const spent=transfers.reduce((sum,s)=>s.at+DAY>at?sum+BigInt(s.amount):sum,0n);
    const left=BigInt(policy.dailyMax.SUI??0)-spent;
    return {at,spent,left:left>0n?left:0n,decision:result.decision,failures:result.failures};
  };
  const current=check(now);
  const changes=[current];
  for(const at of expires){
    const next=check(at);
    const last=changes.at(-1)!;
    if(next.left!==last.left || next.failures.map(r=>r.id).join()!==last.failures.map(r=>r.id).join()) changes.push(next);
  }
  return {current,changes,recipient,amount};
}
