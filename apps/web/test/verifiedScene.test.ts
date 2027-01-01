import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultRules,budgetAt } from "../../../packages/policy/src/rulebook.ts";
import type { ReviewCase,Phase } from "../../../packages/policy/src/lifecycle.ts";
import { verifiedScene, sceneExpired } from "../src/lib/verifiedScene.ts";
import { transferSnapshot } from "../src/world/transferPath.ts";
import { reviewSignals } from "../src/world/reviewSignals.ts";

const now=1_800_000_000_000;
const recipient="0x"+"ab".repeat(32);
const policy={...defaultRules(now,"testnet"),recipients:[{name:"Fixture",address:recipient,from:now,until:now+86_400_000*365}]};
policy.rolling="1000000000";
const secretText="EXCLUDED_FROM_WORLD";
const view={mode:"local" as const,now,policy,budget:budgetAt(policy,[{id:"a",recipient:policy.recipients[0]!.address,
  reference:"INV-ONE",amount:"250000000",at:now,expiresAt:now+30000,status:"held",digest:null}],now)};
function record(phases:Phase[],patch:Partial<ReviewCase>={}):ReviewCase{
  return {id:"example",key:secretText,instruction:secretText,actor:secretText,version:phases.length,phase:phases.at(-1)!,
    reason:"Observed state",createdAt:now,updatedAt:now,expiresAt:now+30000,policyVersion:1,hold:"held",
    timeline:phases.map((phase,i)=>({at:now,actor:secretText,message:"Event "+i,phase,step:"example",version:i+1,policyVersion:1,digest:secretText})),
    intent:{recipient:policy.recipients[0]!.address,asset:"SUI",amount:"250000000",sender:secretText,decimals:9,network:"testnet",
      operation:"transfer",reference:"INV-ONE",alias:null},...patch};
}
const before:Phase[]=["DRAFT","ANALYSING","POLICY_CHECK","SIMULATING"];
const after:Phase[]=[...before,"AWAITING_APPROVAL","APPROVED","SIGNED","SUBMITTED"];
test("the scene receives only the review projection and the stricter spending fraction",()=>{
  const scene=verifiedScene(record(before),view,1000);
  assert.equal(JSON.stringify(scene).includes(secretText),false);
  assert.equal(scene.available,"0.75 SUI");assert.equal(scene.availableFraction,.75);
  assert.equal(scene.findings.ARCHIVIST,"active");assert.equal(scene.exposure,"Reserved");
  assert.equal(sceneExpired(scene,30999),false);assert(sceneExpired(scene,31000));
  assert.equal(reviewSignals({...scene,stale:true},undefined,false).shield,"idle");
});
test("a stopped dry run leaves the physical wallet control locked without reporting wallet failure",()=>{
  const scene=verifiedScene(record([...before,"FAILED"],{hold:"released"}),view,1000);
  const reading=transferSnapshot(scene);
  assert.deepEqual(reading.steps.map(s=>s.label),["Checked","Stopped","Locked"]);
  assert.equal(reading.initial,1);assert.equal(reading.summary,"Stopped");
  assert.equal(reviewSignals(scene,undefined,false).shield,"blocked");
  assert.equal(sceneExpired(scene,1e12),false);
});
test("checkpoint evidence supersedes a reported decline and final divergence stays visible",()=>{
  const pending=verifiedScene(record(after.slice(0,6),{hold:"pending",declinedAt:now}),view);
  assert.equal(transferSnapshot(pending).steps[2].label,"Declined");
  const confirmed=verifiedScene(record([...after,"CONFIRMED"],{hold:"settled",declinedAt:now,
    finality:{status:"success",verified:true,matchesSimulation:true,ok:true} as ReviewCase["finality"]}),view);
  assert.equal(confirmed.declined,false);assert.equal(transferSnapshot(confirmed).steps[2].label,"Final");
  assert.equal(reviewSignals(confirmed,undefined,false).paths.archive,"recorded");
  const diverged=verifiedScene(record([...after,"CONFIRMED"],{hold:"settled",
    finality:{status:"success",verified:true,matchesSimulation:false,ok:false,issues:[{message:"Fee changed"}]} as ReviewCase["finality"]}),view);
  assert.equal(transferSnapshot(diverged).steps[2].label,"Changed");
  assert.equal(reviewSignals(diverged,undefined,false).shield,"blocked");
  assert.equal(diverged.notes!.ARCHIVIST!.summary,"Fee changed");
});
