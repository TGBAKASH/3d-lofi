import { test } from "node:test";
import assert from "node:assert/strict";
import { Euler, Raycaster, Mesh, PerspectiveCamera, Vector3 } from "three";
import {
  AGENT_IDS, createDefaultPolicy, createSuiProposal, parseInstruction, type AgentId, type PolicyDecision,
} from "../../../packages/policy/src/index.ts";
import { currentReview, localReview, reviewContextKey } from "../src/lib/review.ts";
const SAMPLE_RECIPIENT = "0x" + "ab".repeat(32);
const ALTERNATE_RECIPIENT = "0x" + "de".repeat(32);
import { councilChecks, sealMarks, seats, stepSeat } from "../src/world/council.ts";
import { framing, sealSeat, slots } from "../src/world/layout.ts";
import { buildCouncilDesk, FACE_RADIUS } from "../src/world/sealGeometry.ts";

const now = 1_800_000_000_000;
const policy = createDefaultPolicy({
  vaultId:"demo", owner:"0x1", allowedRecipients:[SAMPLE_RECIPIENT], allowedPackages:["0x2"],
});
const ctx = { policy, spendHistory:[], replayLog:[] };
const request = (amount:string) => createSuiProposal({
  agent:"GLACIER", amount, recipient:SAMPLE_RECIPIENT,
}, { id:"request", nonce:"a", createdAt:now, vaultId:policy.vaultId });

function assertMappedOnce(decision:PolicyDecision) {
  const groups = seats.flatMap(id=>councilChecks(decision,id));
  assert.equal(groups.length,13);
  assert.equal(new Set(groups).size,13);
  for (const rule of decision.ruleResults) assert(groups.includes(rule),rule.id);
  for (const id of seats) {
    assert.equal(sealMarks(decision,id),councilChecks(decision,id).map(c=>c.status).join(" "));
  }
}

test("all 13 local rules belong to one guardian and retain their exact reason and status",()=>{
  const d = localReview(ctx,request(".25"),now);
  assertMappedOnce(d);
  assert.equal(d.decision,"ALLOWED");
  assert.equal(sealMarks(d,"ROUTER"),"warn pass pass");
  assert.equal(sealMarks(d,"SENTINEL"),"pass pass");
  assert.equal(sealMarks(d,"RIPPLE"),"pass pass pass pass");
  assert.equal(sealMarks(d,"GLACIER"),"pass pass pass");
  assert.equal(sealMarks(d,"ARCHIVIST"),"pass");
  assert.equal(councilChecks(d,"ROUTER")[0]!.id,"SIMULATION");
  for (const id of seats) assert.equal(sealMarks(undefined,id),"");
});

test("changed recipient flags two checks, while an incomplete transfer preserves skipped checks",()=>{
  const p = request(".25");
  const leg = p.intent.commands[0]!;
  assert(leg.kind==="transfer");
  leg.to = ALTERNATE_RECIPIENT;
  const mismatch = localReview(ctx,p,now);
  assertMappedOnce(mismatch);
  assert.equal(sealMarks(mismatch,"SENTINEL"),"fail fail");
  assert(councilChecks(mismatch,"SENTINEL").every(c=>c.detail.includes(ALTERNATE_RECIPIENT)));
  const {proposal} = parseInstruction("Send SUI",{
    vaultId:policy.vaultId, safeRecipient:SAMPLE_RECIPIENT, safePackage:"0x2", now,
  });
  const missing = localReview(ctx,proposal,now);
  assertMappedOnce(missing);
  assert.equal(sealMarks(missing,"SENTINEL"),"skip skip");
  assert.equal(sealMarks(missing,"GLACIER"),"fail pass skip");
});

test("the budget view separates approval from failure and orders attention before passing checks",()=>{
  const threshold = localReview(ctx,request(".5"),now);
  assert.equal(sealMarks(threshold,"RIPPLE"),"warn pass pass pass");
  const review = localReview(ctx,request("2.5"),now);
  assertMappedOnce(review);
  assert.equal(sealMarks(review,"RIPPLE"),"fail fail warn pass");
  assert.deepEqual(councilChecks(review,"RIPPLE").map(r=>r.id),["PER_TX_LIMIT","DAILY_LIMIT","HUMAN_APPROVAL","EMERGENCY_PAUSE"]);
  const recorded = review.ruleResults.map(r=>r.id);
  assert.equal(recorded[0],"EMERGENCY_PAUSE");
  assert.equal(recorded.at(-1),"HUMAN_APPROVAL");
});

test("a prior replay or expired grant changes the responsible guardian's result",()=>{
  const p = request(".25");
  const decision = localReview(ctx,p,now);
  const review = {decision,proposal:p,contextKey:reviewContextKey(ctx)};
  const replay = {...ctx,replayLog:[{nonce:p.nonce,fingerprint:decision.fingerprint,proposalId:p.id,at:now}]};
  assert(!currentReview(replay,review,now));
  assert.equal(sealMarks(localReview(replay,p,now),"ARCHIVIST"),"fail");
  const expired = structuredClone(ctx);
  expired.policy.agents.find(item=>item.agentId===p.agentId)!.expiresAt=now;
  assert(!currentReview(expired,review,now));
  assert.equal(sealMarks(localReview(expired,p,now),"GLACIER"),"fail pass pass");
});

test("physical order matches keyboard traversal in both directions",()=>{
  assert.deepEqual([...seats].sort(),[...AGENT_IDS].sort());
  const expected: AgentId[]=["GLACIER","SENTINEL","ROUTER","RIPPLE","ARCHIVIST"];
  for (const i of expected.keys()) {
    const index = seats.indexOf(expected[i]!);
    assert.equal(stepSeat(index,1),expected[(i+1)%5]);
    assert.equal(stepSeat(index,-1),expected[(i+4)%5]);
    const x = slots.find(s=>s.agent===expected[i])!.position[0];
    assert.equal(Math.sign(sealSeat(index).position[0]),Math.sign(x));
  }
});

test("two lectern meshes leave every enamel face clear from phone to desktop",()=>{
  const desk = buildCouncilDesk();
  const pieces = Object.values(desk).map(g=>new Mesh(g));
  try {
    const tris = pieces.reduce((sum,m)=>sum+m.geometry.index!.count/3,0);
    assert(tris>500 && tris<9000,"geometry budget "+tris);
    const ray = new Raycaster();
    for (const aspect of [.55,.74,1,1.27,1.62,2.4,3.5]) {
      const shot=framing("tribunal",false,null,aspect);
      const camera = new PerspectiveCamera(46,aspect,.16,450);
      camera.position.set(...shot.pos); camera.lookAt(...shot.look); camera.updateMatrixWorld();
      let last=-Infinity;
      for (const [i,id] of seats.entries()) {
        const {position,rotation}=sealSeat(i);
        const center=new Vector3(...position);
        const screen=center.clone().project(camera);
        assert(screen.x>last && Math.abs(screen.x)<.84);
        assert(screen.y>-.33 && screen.y<.1);
        last=screen.x;
        for (let k=0;k<=32;k++) {
          const r = k ? FACE_RADIUS*.96 : 0;
          const a = k*Math.PI/16;
          const point = new Vector3(r*Math.sin(a),r*Math.cos(a),0).applyEuler(new Euler(...rotation)).add(center);
          ray.set(camera.position,point.clone().sub(camera.position).normalize());
          ray.far=camera.position.distanceTo(point)-.0001;
          assert.equal(ray.intersectObjects(pieces).length,0,id+" obscured at "+aspect+" / "+k);
        }
      }
    }
  } finally {
    for (const mesh of pieces) { mesh.material.dispose(); mesh.geometry.dispose(); }
  }
});
