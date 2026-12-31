import assert from "node:assert/strict";
import test from "node:test";
import { DAY, MAX_U64, normalizeSuiAddress } from "../../../packages/policy/src/index.ts";
import { FRESH_MS, type Vault } from "../src/lib/vaultActions.ts";
import { compareVaultPayment, paymentCapacity, type VaultObservations } from "../src/lib/vaultCapacity.ts";
import { sui } from "../src/lib/vaultPolicy.ts";
import type { VaultGrant } from "../src/lib/vaultGrants.ts";

const now = Date.UTC(2026,11,26,15);
const vaultId = normalizeSuiAddress("0x24");
const agent = normalizeSuiAddress("0xa4");
const grant: VaultGrant = {
  agent, enabled:true, grantedAt:String(now - DAY), perTxCap:"300000000", dailyCap:"1",
};
function observation(changes: Partial<Vault> = {}, agentChanges: Partial<VaultGrant> = {}): VaultObservations {
  const read = {checkedAt:now-100, loading:false, error:null};
  return {
    vaultId,
    vault:{...read, state:{
      id:vaultId, owner:normalizeSuiAddress("0x123"), paused:false, balance:"1200000000",
      dayStart:String(now - DAY + 1), spentToday:"1800000000", dailyLimit:"2000000000",
      perTxLimit:"500000000", nonce:"4", ...changes,
    }},
    grants:{...read, list:{vaultId, grants:[{...grant,...agentChanges}]}},
  };
}

function measured(source: VaultObservations, executor: string | null = null, at = now) {
  const result = paymentCapacity(source,executor,at);
  assert.equal(result.status,"measured");
  return result;
}

test("a long payment cannot be interpreted as a truncated valid prefix", () => {
  const cap = measured(observation());
  const prefix = "0".repeat(37) + "0.2";
  assert.equal(compareVaultPayment(cap, prefix)?.amount, 200_000_000n);
  assert.equal(compareVaultPayment(cap, prefix + "1"), null);
});

test("one MIST spans the stored period boundary and the next period has its own limit", () => {
  const before = measured(observation());
  assert.equal(before.stored,200_000_000n);
  assert.equal(before.reset,500_000_000n);
  assert.equal(before.resetAt,now+1);
  assert(!before.elapsed);
  assert.deepEqual(compareVaultPayment(before,".2"),{
    amount:200_000_000n,stored:true,reset:true,balanceAfter:1_000_000_000n,
    storedAfter:0n,resetAfter:1_800_000_000n,gaps:[],
  });
  assert.deepEqual(compareVaultPayment(before,"0.200000001"),{
    amount:200_000_001n,stored:false,reset:true,balanceAfter:999_999_999n,
    storedAfter:null,resetAfter:1_799_999_999n,gaps:[{name:"shared",shortBy:1n}],
  });
  const exact = measured(observation(),null,now+1);
  assert(exact.elapsed);
  assert.deepEqual(exact,{...before,elapsed:true},"A browser clock cannot reset an observed counter.");
  const later = measured(observation({dayStart:String(now - DAY*8)}));
  assert(later.elapsed);
  assert.equal(later.stored,before.stored);
});

test("the next period cannot repair a low balance, per-transfer cap or disabled path", () => {
  const cap = measured(observation({balance:"290000000",perTxLimit:"280000000"}), agent);
  const blocked = compareVaultPayment(cap,"0.300000001")!;
  assert.equal(blocked.reset,false);
  assert.equal(blocked.balanceAfter,null);
  assert.equal(blocked.storedAfter,null);
  assert.equal(blocked.resetAfter,null);
  assert.deepEqual(blocked.gaps,[
    {name:"balance",shortBy:10_000_001n}, {name:"perTransfer",shortBy:20_000_001n},
    {name:"shared",shortBy:100_000_001n}, {name:"agent",shortBy:1n},
  ]);
  for (const observed of [observation({paused:true}),observation({}, {enabled:false})]) {
    const cap = measured(observed,agent);
    assert.equal(cap.stored,0n);
    assert.equal(cap.reset,0n);
    assert.equal(compareVaultPayment(cap,"0.000000001")!.balanceAfter,null);
  }
});

test("legacy upper bounds exclude unknown grant spend and use shared spending", () => {
  const observed = observation();
  const copy = structuredClone(observed);
  const cap = measured(observed,agent);
  assert.equal(cap.stored,200_000_000n);
  assert.equal(cap.reset,300_000_000n);
  assert(compareVaultPayment(cap,"0.1")!.stored);
  assert.equal(measured(observed).reset,500_000_000n);
  assert.deepEqual(observed,copy);
});

test("a reduced shared limit and a zero limit cannot produce negative or fictitious capacity", () => {
  const clipped = measured(observation({dailyLimit:"100000000"}));
  assert.equal(clipped.stored,0n);
  assert.equal(clipped.reset,100_000_000n);
  assert.equal(compareVaultPayment(clipped,"0.1")!.resetAfter,0n);
  for (const patch of [{dailyLimit:"0"},{perTxLimit:"0"},{balance:"0"}]) {
    const cap = measured(observation(patch));
    assert.equal(cap.stored,0n);
    assert.equal(cap.reset,0n);
  }
});

test("the full Move u64 range is exact and an overflowing counter never appears payable", () => {
  const raw = String(MAX_U64), largest = "18446744073.709551615";
  const observed = observation({dailyLimit:raw,perTxLimit:raw,balance:raw,spentToday:"1"});
  const cap = measured(observed);
  assert.equal(cap.stored,MAX_U64 - 1n);
  assert.equal(cap.reset,MAX_U64);
  const max = compareVaultPayment(cap,largest)!;
  assert.equal(max.stored,false);
  assert.equal(max.reset,true);
  assert.equal(max.resetAfter,0n);
  assert.equal(max.balanceAfter,0n);
  for (const bad of ["", "0", "0.0", ".", "-1", "+0.1", "1e-8", "1,500", "18446744073.709551616", ".0000000001"]) {
    assert.equal(compareVaultPayment(cap,bad),null);
  }
});

test("expired, missing, mismatched or malformed vault reads do not yield a model", () => {
  const source=observation();
  const reject=(patch:Partial<VaultObservations["vault"]>, at=now) =>
    assert.equal(paymentCapacity({...source,vault:{...source.vault,...patch}},null,at).status,"unknown");
  assert.equal(measured(source,null,source.vault.checkedAt + FRESH_MS - 1).stored,200_000_000n);
  for (const checkedAt of [0,now+1,now-FRESH_MS,NaN,now-0.5]) reject({checkedAt});
  for (const badNow of [NaN,Infinity,now-1000,now+0.5]) reject({},badNow);
  reject({state:null}); reject({loading:true}); reject({error:"stale cache"});
  for (const patch of [{id:agent},{dayStart:String(now-5)},{dayStart:String(MAX_U64)},{dayStart:""},{spentToday:"-1"},
    {dailyLimit:"1e5"},{perTxLimit:"18446744073709551616"},{balance:"NaN"}]) {
    reject({state:{...source.vault.state!,...patch}});
  }
});

test("the owner can still be modeled without grants and a stale agent never falls back to the owner", () => {
  const src=observation();
  const problems: Partial<VaultObservations["grants"]>[] = [
    {loading:true},{error:"partial"},{list:null},{checkedAt:now-FRESH_MS},{checkedAt:now+1},
    {list:{vaultId:agent,grants:[grant]}}, {list:{vaultId,grants:[]}},
    {list:{vaultId,grants:[grant,{...grant}]}}, {list:{vaultId,grants:[{...grant,grantedAt:String(now)}]}},
    {list:{vaultId,grants:[{...grant,perTxCap:"-1"}]}},
  ];
  for (const problem of problems) {
    const data={...src,grants:{...src.grants,...problem}};
    assert.equal(measured(data).reset,500_000_000n);
    assert.equal(paymentCapacity(data,agent,now).status,"unknown");
  }
});

test("all amounts in small vaults match direct Move conditions for both possible period states", () => {
  for (const balance of [0,2,6]) for (const perTxLimit of [1,4,7]) for (const dailyLimit of [0,3,8])
    for (const spentToday of [0,1,3,5,8]) for (const paused of [true,false]) for (const path of ["owner","enabled","disabled"]) {
      const read = observation({
        balance:String(balance),perTxLimit:String(perTxLimit),dailyLimit:String(dailyLimit),spentToday:String(spentToday),paused,
      },{perTxCap:"3",enabled:path==="enabled"});
      const cap=measured(read,path==="owner"?null:agent);
      for(let i=1;i<=9;i++) {
        const attempt=compareVaultPayment(cap,sui(BigInt(i)))!;
        const base=!paused && i<=balance && i<=perTxLimit && (path==="owner" || (path==="enabled" && i<=3));
        assert.equal(attempt.stored,base && spentToday+i<=dailyLimit);
        assert.equal(attempt.reset,base && i<=dailyLimit);
        assert.equal(attempt.storedAfter,attempt.stored?BigInt(dailyLimit-spentToday-i):null);
        assert.equal(attempt.resetAfter,attempt.reset?BigInt(dailyLimit-i):null);
      }
    }
});
