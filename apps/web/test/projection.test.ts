import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultPolicy, DAY, projectTransfers } from "../../../packages/policy/src/index.ts";
import { createProjectionReader, jumpCursor, sampleHistory, timeAt, type ProjectionInput } from "../src/lib/projection.ts";

const at = 1_800_000_000_000;
const hour = DAY / 24;

test("jumping to a browser event pins its millisecond while a scrub stays relative", () => {
  const {input} = setup();
  const event = at + 5_203;
  const pinned = jumpCursor(event, at, input);
  assert.equal(pinned.pinnedAt, event);
  for (const elapsed of [0, 1, 2_000, 5_202, 5_203, 5_204, DAY]) {
    const clock = at + elapsed;
    assert.equal(timeAt(pinned, clock), Math.max(0, event - clock));
    assert.equal(timeAt({offset: 5_203}, clock), 5_203);
  }
  assert.equal(timeAt(pinned, at-DAY), DAY);
  assert.equal(timeAt({offset: NaN}, at), 0);
  assert.equal(timeAt({offset: -1}, at), 0);
  assert.equal(timeAt({offset: DAY+5}, at), DAY);
  assert.equal(timeAt({offset: 1.5}, at), 2);
  assert.equal(jumpCursor(at,at,input).pinnedAt, undefined);
});

test("the sample keeps the two illustrated releases relative and grant dates absolute", () => {
  const {input} = setup(true);
  const expiry = at + 2*hour + 1;
  input.policy.agents[0]!.expiresAt = expiry;
  const sample = jumpCursor(at+2*hour, at, input);
  assert.equal(sample.pinnedAt, undefined);
  assert.equal(timeAt(sample, at + 3_000), 2*hour);
  assert.equal(timeAt(jumpCursor(expiry,at,input),at+3_000), 2*hour-2_999);
});
function setup(sample = false) {
  const input: ProjectionInput = {
    requests: [
      { amount: ".75", agent:"GLACIER", recipient:"0xff" },
      { amount: ".65", agent:"SENTINEL", recipient:"0xff" },
    ],
    policy: createDefaultPolicy({vaultId:"demo", owner:"0x12", allowedRecipients:["0xff"], allowedPackages:[]}),
    sample, replayLog:[], spendHistory: sampleHistory(at), unavailable: false,
  };
  let calls = 0;
  const read = createProjectionReader(props => { calls++; return projectTransfers(props); });
  const direct = (now: number) => projectTransfers({ ...input, now, spendHistory: sample ? sampleHistory(now) : input.spendHistory });
  return { input, read, direct, count: () => calls };
}

test("chart and world share one projection until a release or change of input", () => {
  const {input,read,direct,count} = setup();
  for (const delta of [0, 1, 999, 60_000, hour, 2*hour-1]) {
    const result = read(input,at+delta);
    assert.deepEqual(result.plan,direct(at+delta));
    assert.equal(result,read({...input},at+delta));
  }
  assert.equal(count(),1);
  for (const delta of [2*hour, 3*hour, 8*hour, 9*hour]) assert.deepEqual(read(input,at+delta).plan,direct(at+delta));
  assert.equal(count(),3);
  input.policy = {...input.policy, paused:true};
  assert.equal(read(input,at+9*hour).plan?.firstFit,undefined);
  assert.equal(count(),4);
  read({...input, requests:input.requests.slice(1)},at+9*hour);
  assert.equal(count(),5);
});

test("the example uses relative times and is not invalidated by unrelated ledger writes", () => {
  const {input,read,count} = setup(true);
  const first = read(input,at);
  assert(first.plan && first.plan.frames[1]!.at-first.now === 2*hour);
  assert.equal(first,read({...input, spendHistory:[], unavailable:true},at+2*DAY));
  assert.equal(count(),1);
  const paused = read({...input,policy:{...input.policy,paused:true}},at+2*DAY);
  assert(!paused.plan?.firstFit);
  assert.equal(count(),2);
});

test("absolute expiry moves onto the horizon, then changes eligibility even for a relative sample", () => {
  for (const sample of [true,false]) {
    const {input,read,direct} = setup(sample);
    input.policy.agents.find(a=>a.agentId==="GLACIER")!.expiresAt = at+DAY+123;
    const initial = read(input,at);
    assert.deepEqual(initial.plan,direct(at));
    for (const delta of [123, 124, 4*hour, 24*hour+122, 24*hour+123]) {
      assert.deepEqual(read(input,at+delta).plan,direct(at+delta));
    }
    assert.deepEqual(read(input,at+1).plan,direct(at+1));
  }
});

test("unavailable local history and clock drift cannot supply an empty current allowance", () => {
  const {input,read,direct} = setup();
  const unavailable = read({...input,unavailable:true},at);
  assert.match(unavailable.error!, /unavailable/);
  assert(!unavailable.plan);
  input.replayLog.push({proposalId:"p",nonce:"nonce",at:at+3000,fingerprint:"not used"});
  assert.match(read(input,at).error!,/ahead/);
  assert.match(read(input,at+2999).error!,/ahead/);
  assert.deepEqual(read(input,at+3000).plan,direct(at+3000));
});

test("a long history reuses future frames and reevaluates on policy and ledger edits", () => {
  const {input,read,count} = setup();
  input.spendHistory = Array.from({length: 300}, (_,i) => ({
    at:at-(i+1)*10000, proposalId:"recent-"+i, asset:"SUI", amount:"1000000",
  }));
  const initial = read(input,at).plan!;
  assert.equal(initial.frames.length,301);
  for (let i=1;i<=60;i++) {
    const current = read(input,at+i*1000).plan!;
    assert.equal(current.frames[200],initial.frames[200]);
    assert.equal(current.current.at,at+i*1000);
    assert.equal(current.firstFit,current.current);
  }
  assert.equal(count(),1);
  input.spendHistory = input.spendHistory.slice(1);
  assert.equal(read(input,at+61_000).plan?.frames.length,300);
  assert.equal(count(),2);
});
