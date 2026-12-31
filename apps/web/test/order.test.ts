import assert from "node:assert/strict";
import { test } from "node:test";
import { compareStages, createDefaultPolicy, DAY, type TransferDraft } from "../../../packages/policy/src/index.ts";
import { planInput, type ProjectionInput } from "../src/lib/projection.ts";
import { explainStage, orderTradeOff, rowLabel } from "../src/lib/order.ts";

const now = 1_800_000_000_000;
const hour = DAY / 24;
const when = (at:number) => at === now ? "Now" : "+" + (at-now) / hour + "h";
const draft = (amount: string, recipient = "0xff"): TransferDraft => ({ amount, recipient, agent: "GLACIER" });
function source(...requests: TransferDraft[]): ProjectionInput {
  return {
    policy: createDefaultPolicy({vaultId:"local",owner:"0x00",allowedPackages:[],allowedRecipients:["0xff"]}),
    sample: true, unavailable: false, spendHistory: [], replayLog: [], requests,
  };
}

test("explains both directions of the priority conflict using the displayed sample", () => {
  const input = source(draft(".95"),draft(".5"));
  const result = compareStages(planInput(input,now));
  assert.equal(orderTradeOff(result,when),"With flexible order, #2 moves from +8h to now and #1 moves from +2h to +8h.");
  assert.equal(rowLabel(result.strict.rows[0]!,when),"+2h");
  assert.equal(rowLabel(result.flexible.rows[1]!,when),"Now");
  assert.match(explainStage(result.strict.rows[0]!),/rolling limit/);
  assert.match(explainStage(result.strict.rows[1]!),/waiting for #1/);
  assert.equal(explainStage(result.flexible.rows[1]!),"");
  assert.equal(result.spent,1_450_000_000n);
  input.sample = false;
  const empty = compareStages(planInput(input, now));
  assert.equal(empty.spent,0n);
  assert.match(orderTradeOff(empty,when),/same requests/);
});

test("an unavailable activity log remains unavailable even if the comparison was already open", () => {
  const input = source(draft("1"),draft(".1"));
  input.unavailable = true;
  input.spendHistory = [{ at: now, asset:"SUI", amount:"1000", proposalId:"old" }];
  input.replayLog = [{at:now, fingerprint:"example",nonce:"n",proposalId:"ignored"}];
  assert.deepEqual(planInput(input,now).replayLog,[]);
  assert.equal(compareStages(planInput(input, now)).spent,1_450_000_000n);
  input.sample = false;
  assert.throws(() => planInput(input,now), /unavailable/);
  input.unavailable = false;
  assert.equal(planInput(input,now).replayLog,input.replayLog);
  assert.equal(compareStages(planInput(input,now)).spent,1000n);
});

test("a repeat payment and a subsequent request held behind it get distinct reasons", () => {
  const input = source(draft(".50"),draft("0.5","0x00FF"),draft(".2"));
  const result = compareStages(planInput(input,now));
  assert.equal(rowLabel(result.strict.rows[1]!,when),"Repeat of #1");
  assert.equal(rowLabel(result.strict.rows[2]!,when),"Behind #2");
  assert.match(explainStage(result.flexible.rows[1]!),/amount and recipient as #1/);
  assert.match(explainStage(result.strict.rows[2]!),/Waiting for #2/);
  assert.match(orderTradeOff(result,when),/#3 would fit at \+2h/);
  assert.equal(result.flexible.total,700_000_000n);
});

test("show lost eligibility even when the count stays the same", () => {
  const input = source(draft(".95"),{ ...draft(".5"), agent:"RIPPLE" });
  for (const grant of input.policy.agents) grant.expiresAt = now+3*hour;
  const result = compareStages(planInput(input,now));
  assert.equal(result.flexible.count,1);
  assert.equal(result.strict.count,1);
  assert.equal(rowLabel(result.flexible.rows[0]!,when),"Blocked");
  assert.match(explainStage(result.flexible.rows[0]!),/grant expired/);
  assert.match(orderTradeOff(result,when),/#2 would fit now and #1 would no longer fit/);
});

test("only blocking failures are shown as blockers", () => {
  const input = source(draft("1.1"),draft("1.2"));
  const result = compareStages(planInput(input,now));
  assert.match(orderTradeOff(result,when), /Neither approach/);
  const reason = explainStage(result.flexible.rows[0]!);
  assert.match(reason,/per-transfer limit/);
  assert.doesNotMatch(reason,/approval threshold/);
});
