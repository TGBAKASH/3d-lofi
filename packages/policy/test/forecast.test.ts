import { describe, it, expect } from 'vitest';
import {createDefaultPolicy, forecast, hashString, normalizeSuiAddress, type ForecastInput} from '../src/index.ts';

const now=1760000000000;
const hour=3600000;
const recipient=normalizeSuiAddress('0xabc');
function fixture():ForecastInput {
  return {
    policy:createDefaultPolicy({vaultId:'test',owner:'0x1',allowedRecipients:[recipient],allowedPackages:[]}),
    now,amount:'0.75',agent:'GLACIER',recipient,replayLog:[],
    spendHistory:[
      {asset:'SUI',amount:'800000000',at:now-22*hour,proposalId:'a'},
      {asset:'SUI',amount:'650000000',at:now-16*hour,proposalId:'b'},
    ],
  };
}
describe('Sui transfer forecast',()=>{
  it('crosses a rolling limit at the exact expiry without changing policy or history',()=>{
    const input=fixture();
    const original=structuredClone(input);
    const result=forecast(input);
    expect(result.changes.map(c=>[c.at-now,c.left,c.decision])).toEqual([
      [0,550000000n,'BLOCKED'],[2*hour,1350000000n,'NEEDS_HUMAN_APPROVAL'],[8*hour,2000000000n,'NEEDS_HUMAN_APPROVAL'],
    ]);
    expect(input).toEqual(original);
  });
  it('does not show an opening if the grant expires as capacity returns',()=>{
    const input=fixture();
    input.policy.agents[0]!.expiresAt=now+hour;
    const {changes}=forecast(input);
    expect(changes[1]?.at).toBe(now+hour);
    expect(changes.every(c=>c.decision==='BLOCKED')).toBe(true);
  });
  it('rechecks replay protection even without local spending',()=>{
    const input=fixture();
    input.spendHistory=[];
    input.replayLog=[{at:now-hour,nonce:'previous',proposalId:'prev',fingerprint:hashString('transfer;transfer|SUI|'+recipient+'|750000000')}];
    const {changes}=forecast(input);
    expect(changes[0]?.failures.map(r=>r.id)).toContain('REPLAY_PROTECTION');
    expect(changes[1]?.at).toBe(now+23*hour);
  });
  it('filters other tokens, stale and future entries',()=>{
    const input=fixture();
    const row=input.spendHistory[0]!;
    input.spendHistory=[{...row,asset:'USDC'},{...row,at:now-24*hour},{...row,at:now+1}];
    expect(forecast(input).current.spent).toBe(0n);
  });
  it('uses exact MIST boundaries for review and blocking',()=>{
    const check=(amount:string)=>forecast({...fixture(),amount}).current.decision;
    expect(check('0.499999999')).toBe('ALLOWED');
    expect(check('0.5')).toBe('NEEDS_HUMAN_APPROVAL');
    expect(check('0.55')).toBe('NEEDS_HUMAN_APPROVAL');
    expect(check('0.550000001')).toBe('BLOCKED');
  });
  it('honors pause, recipient and per-transaction caps regardless of available budget',()=>{
    const input=fixture();
    for(const test of [{...input,recipient:'0xdef'},{...input,amount:'1.000000001'},{...input,policy:{...input.policy,paused:true}}]){
      expect(forecast(test).changes.every(c=>c.decision==='BLOCKED')).toBe(true);
    }
  });
  it.each(['','0','-1','1e3','0.0000000001','18446744073.709551616'])('rejects invalid amount %s',amount=>{
    expect(()=>forecast({...fixture(),amount})).toThrow();
  });
  it('rejects invalid recipients',()=>{
    expect(()=>forecast({...fixture(),recipient:'0xnot-valid'})).toThrow();
  });
});
