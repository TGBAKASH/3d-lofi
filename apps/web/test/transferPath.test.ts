import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { EvidenceRecord } from "../src/lib/ledger.ts";
import { REVIEW_LIFETIME_MS } from "../src/lib/review.ts";
import { recordStamp } from "../src/world/ledgerArt.ts";
import { framing, stations } from "../src/world/layout.ts";
import { buildStepFace, buildTransferConsole, buildTransferRig, consoleYaw, pivotHeight, stepSeat } from "../src/world/transferGeometry.ts";
import { outcomeStage, reviewSeconds, stepIndices, transferReading, type Stage } from "../src/world/transferPath.ts";

const states = {
  empty:0, unsupported:0, history:0, stale:0, blocked:0, offline:1, local:1, waiting:1,
  simulating:1, failed:1, simulated:2, acknowledge:2, ready:2, wallet:2, confirmed:2,
  walletFailed:2, unresolved:2, nodeSuccess:2, nodeFailed:2, expired:1,
} satisfies Record<Stage, number>;
const all = Object.keys(states) as Stage[];

test("every transfer stage selects a relevant explanation, never an action that simulates or signs", () => {
  for (const stage of all) {
    const reading = transferReading({stage});
    assert.equal(reading.initial,states[stage]);
    assert.equal(reading.steps.length,3);
    assert(["gate","tribunal","execution-status","execution-review"].includes(reading.destination));
    for (const step of reading.steps) {
      assert(step.label.length <= 11);
      assert(step.detail.length > 20);
      assert(!/0x[0-9a-f]/i.test(step.detail));
    }
    const [local,run,wallet] = reading.steps;
    if (reading.initial === 0) {
      assert.notEqual(local.tone,"passed");
      assert.equal(run.tone,"idle");
      assert.equal(wallet.tone,"idle");
    }
    if (run.tone === "passed") assert(["simulated","ready","acknowledge"].includes(stage));
    if (wallet.tone === "passed") assert(["confirmed","nodeSuccess"].includes(stage));
    if (["confirmed","nodeSuccess","nodeFailed","walletFailed","unresolved","wallet"].includes(stage)) {
      assert.equal(local.tone,"idle");
      assert.equal(run.tone,"idle");
    }
  }
  const sample = transferReading({stage:"simulated",sample:true});
  assert.equal(sample.steps[1].tone,"passed");
  assert.match(sample.steps[2].detail,/Signing stays disabled/);
  assert.match(transferReading({stage:"blocked",blockedBy:"RIPPLE"}).steps[0].detail,/RIPPLE/);
  assert.equal(transferReading({stage:"waiting",approval:true}).steps[0].tone,"notice");
  assert.equal(transferReading({stage:"offline"}).destination,"execution-review");
  assert.match(transferReading({stage:"unresolved"}).steps[2].detail,/may have gone through/);
});

test("an expiry scale only exists for a successful active dry run, including the final millisecond", () => {
  const start = 1_810_000_000_000;
  const end = start + REVIEW_LIFETIME_MS;
  for (const stage of all) {
    if (["simulated","acknowledge","ready"].includes(stage)) {
      assert.equal(reviewSeconds(stage,start,start),120);
      assert.equal(reviewSeconds(stage,start,start+999),120);
      assert.equal(reviewSeconds(stage,start,start+1000),119);
      assert.equal(reviewSeconds(stage,start,end-30000),30);
      assert.equal(reviewSeconds(stage,start,end-1),1);
    } else assert.equal(reviewSeconds(stage,start,start),undefined);
    for (const now of [start-1,end,end+1, NaN,Infinity]) assert.equal(reviewSeconds(stage,start,now),undefined);
    assert.equal(reviewSeconds(stage,undefined,start),undefined);
  }
});

test("saved results require the same unique id and digest, and a pending request is never stamped as a non-transfer", () => {
  const result = {status:"unresolved",sender:"sender",expectedDigest:"target"} as const;
  const outcome = {recordId:"record",result};
  const record = {id:"record",kind:"handoff",expectedDigest:"target",decision:{decision:"ALLOWED"}} as EvidenceRecord;
  const read = {status:"failed",checkpoint:"345",fee:"1",timestampMs:154,checkedAt:160} as const;
  const failure = {...record,nodeRead:read};
  const success = {...record,kind:"execution",txDigest:"target",expectedDigest:undefined,nodeRead:{...read,status:"success"}} as const;
  assert.equal(outcomeStage(outcome,[record]),"unresolved");
  assert.equal(outcomeStage(outcome,[success]),"nodeSuccess");
  assert.equal(outcomeStage(outcome,[failure]),"nodeFailed");
  assert.equal(outcomeStage(outcome,[failure,success]),"unresolved");
  assert.equal(outcomeStage(outcome,[{...success,id:"another"}]),"unresolved");
  assert.equal(outcomeStage(outcome,[{...success,txDigest:"another"}]),"unresolved");
  assert.equal(outcomeStage(outcome,[{...failure,expectedDigest:"another"}]),"unresolved");
  assert.equal(outcomeStage({...outcome,result:{status:"success",sender:"",digest:"target"}},[]),"confirmed");
  assert.equal(outcomeStage({...outcome,result:{status:"failed",sender:"",digest:"target"}},[]),"walletFailed");
  assert.deepEqual(recordStamp(record),["Unknown","#844914","CHECK OUTCOME"]);
  assert.deepEqual(recordStamp({...record,walletFailed:true}),["Failed","#a3382c","WALLET REPORT"]);
  assert.deepEqual(recordStamp(failure),["Failed","#a3382c","TESTNET LOOKUP"]);
  assert.deepEqual(recordStamp(success),["Success","#12665b","TESTNET LOOKUP"]);
  assert.deepEqual(recordStamp({...success,nodeRead:undefined}),["Success","#12665b","WALLET RECORD"]);
  assert.equal(recordStamp({...record,kind:"tribunal"})[2],"NO TRANSFER");
});

async function loadStation() {
  const bytes = await readFile(new URL("../public/models/station_execution.glb",import.meta.url));
  const loader = new GLTFLoader().register(()=>({name:"local-images", loadTexture:async()=>new Texture()}));
  return (await loader.parseAsync(Uint8Array.from(bytes).buffer,"")).scene;
}

function triangles(model:Group) {
  let count=0;
  model.traverse(mesh => { if (mesh instanceof Mesh) count+=mesh.geometry.index!.count/3; });
  return count;
}

test("Execution retains every triangle of the original GLB and rotates only the two rings and central crystal", async () => {
  const source = await loadStation();
  const originals = triangles(source);
  source.traverse(child=>{
    if (!(child instanceof Mesh)) return;
    child.geometry.addEventListener("dispose", () => assert.fail("disposed a cached mesh"));
    child.material.addEventListener("dispose", () => assert.fail("disposed a shared material"));
  });
  const rig = buildTransferRig(source);
  assert.equal(triangles(rig.object),originals);
  const center=new Vector3(0,pivotHeight,0);
  for (const [rotor,lo,hi] of [[rig.outer,2.08,2.42],[rig.inner,1.52,1.78],[rig.crystal,.57,1.41]] as const) {
    assert(rotor.position.distanceTo(center)<1e-6);
    const part = rotor.children[0];
    assert(part instanceof Mesh);
    const pos = part.geometry.getAttribute("position"), index=part.geometry.index!;
    rotor.rotation.set(.14,1.1,-.15);
    rig.object.updateMatrixWorld(true);
    for (let i=0; i<index.count; i++) {
      const p=new Vector3().fromBufferAttribute(pos,index.getX(i)).applyMatrix4(part.matrixWorld);
      assert(p.distanceTo(center)>lo && p.distanceTo(center)<hi,"unexpected vertex "+p.toArray());
    }
  }
  for (const name of ["Execution_Metal","Execution_Glow"]) {
    const shell = rig.object.getObjectByName(name);
    assert(shell instanceof Mesh);
    const pos = shell.geometry.getAttribute("position"), index=shell.geometry.index!;
    for (let i=0; i<index.count; i++) {
      assert(new Vector3().fromBufferAttribute(pos,index.getX(i)).distanceTo(center)>3.4);
    }
  }
  rig.dispose();
  assert.equal(triangles(source),originals);
  assert(source.getObjectByName("Execution_Brass")!.matrix.equals(new Matrix4()));
});

test("three keys project within the usable scene and clear the original station, console and overlays", async () => {
  const station=stations.find(s=>s.id==="execution")!;
  const rig = buildTransferRig(await loadStation());
  const frame=buildTransferConsole();
  const source = new Group(), desk=new Group();
  source.position.set(...station.position);
  source.rotation.y=station.rotationY;
  source.add(rig.object,desk);
  desk.rotation.y=consoleYaw;
  desk.add(new Mesh(frame.brass),new Mesh(frame.steel));
  const face=buildStepFace();
  const material=new MeshBasicMaterial();
  const keys=stepIndices.map(i=>{
    const surface=new Mesh(face,material);
    surface.applyMatrix4(stepSeat(i).transform);
    desk.add(surface);
    return surface;
  });
  source.updateMatrixWorld(true);
  assert((frame.steel.getAttribute("position").count+frame.brass.getAttribute("position").count)/3<5500);
  for (const [w,h,bottom,compact] of [
    [926,826,200,false],[560,832,200,false],[390,360,72,false],[320,285,72,false],
    [320,256,72,false],[320,440,72,false],[740,130,0,true],[640,111,0,true],[920,244,0,true],
  ] as const) {
    const camera = new PerspectiveCamera(46,w/h,.16,450);
    const {pos,look} = framing("execution",false,null,w/h,compact);
    camera.position.set(...pos);
    camera.lookAt(...look); camera.updateMatrixWorld();
    for (const key of keys) {
      for (const dx of [-1,0,1]) for (const dy of [-.54,0,.54]) {
        const target=new Vector3(dx,dy,0).applyMatrix4(key.matrixWorld);
        const ray=new Raycaster(camera.position,target.clone().sub(camera.position).normalize());
        assert.equal(ray.intersectObject(source,true)[0]?.object===key,true,"unobstructed key "+[w,h,dx,dy]);
        const point=target.project(camera);
        assert(Math.abs(point.x)<.95);
        assert(h*(1-point.y)/2<h-bottom);
        assert(h*(1-point.y)/2>20);
      }
    }
  }
  rig.dispose(); frame.brass.dispose(); frame.steel.dispose(); face.dispose(); material.dispose();
});
