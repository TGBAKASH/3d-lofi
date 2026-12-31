import { test } from "node:test";
import assert from "node:assert/strict";
import { Box3, Ray, Vector3 } from "three";
import { createDefaultPolicy, DAY, projectTransfers } from "../../../packages/policy/src/index.ts";
import { beacons, framing, slots } from "../src/world/layout.ts";
import { dialBands, pickTime } from "../src/world/dial.ts";

const h = DAY / 24;
const now = 1_800_000_000_000;
const policy = createDefaultPolicy({ vaultId: "demo", owner: "0x1", allowedPackages: [], allowedRecipients: ["0xabc"] });

test("the dial spans precisely the selected request's policy intervals", () => {
  const { frames } = projectTransfers({
    policy, now, replayLog: [],
    requests: [
      { recipient: "0xabc", amount: "0.75", agent: "GLACIER" },
      { recipient: "0xabc", amount: "0.65", agent: "GLACIER" },
    ],
    spendHistory: [
      { amount: "800000000", asset: "SUI", at: now - 22*h, proposalId:"a" },
      { amount: "650000000", asset: "SUI", at: now - 16*h, proposalId:"b" },
    ],
  });
  assert.deepEqual(dialBands(frames, 0), [
    {start:0, end:2*h, result:"BLOCKED"},
    {start:2*h, end:DAY, result:"NEEDS_HUMAN_APPROVAL"},
  ]);
  assert.deepEqual(dialBands(frames, 1), [
    {start:0, end:8*h, result:"BLOCKED"},
    {start:8*h, end:DAY, result:"NEEDS_HUMAN_APPROVAL"},
  ]);
  assert.deepEqual(dialBands([],0), []);
});

test("the 3D clock starts at noon and runs clockwise in quarter hours, snapping to exact events", () => {
  assert.equal(pickTime(0,1,[]),0);
  assert.equal(pickTime(1,0,[]),6*h);
  assert.equal(pickTime(0,-1,[]),12*h);
  assert.equal(pickTime(-1,0,[]),18*h);
  assert.equal(pickTime(-.001,1,[]),DAY);
  assert.equal(pickTime(1,0,[6*h+70193]),6*h+70193);
  assert.equal(pickTime(1,0,[6*h+70193,6*h-20]),6*h-20);
});

test("the Gate does not obstruct any other district's default camera", () => {
  const gate = new Box3(new Vector3(-13.77,-.36,39.2), new Vector3(13.77,23.95,48.94));
  for (const id of Object.keys(beacons) as (keyof typeof beacons)[]) {
    if (id === "gate") continue;
    for (const aspect of [.55,.8,1,1.15,1.8,2.3]) {
      const shot = framing(id,false,null,aspect);
      const pos = new Vector3(...shot.pos);
      const look = new Vector3(...shot.look);
      const ray = new Ray(pos,look.clone().sub(pos).normalize());
      const hit = ray.intersectBox(gate,new Vector3());
      assert(!hit || hit.distanceTo(pos) > pos.distanceTo(look), id+" blocked at aspect "+aspect);
    }
  }
});

test("every portrait camera is in front of its guardian's eyes", () => {
  for (const slot of slots) {
    const shot = framing("tribunal",false,slot.agent,1.2);
    const direction = new Vector3(...shot.pos).sub(new Vector3(...slot.position));
    assert(direction.dot(new Vector3(Math.sin(slot.yaw),0,Math.cos(slot.yaw))) > 5);
  }
})
