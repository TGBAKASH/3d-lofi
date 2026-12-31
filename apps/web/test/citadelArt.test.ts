import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Box3, LoadingManager, Mesh, Raycaster, Texture, Vector3, type Group } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { packModels } from "../../../tools/optimize-models.mjs";
import { createDefaultPolicy, createSuiProposal } from "../../../packages/policy/src/index.ts";
import { SAMPLE_RECIPIENT } from "../src/lib/addresses.ts";
import { localReview } from "../src/lib/review.ts";
import type { WorldReview } from "../src/lib/store.ts";
import { buildGuardian } from "../src/world/guardianRig.ts";
import { guardianDisplay } from "../src/world/distantGuardian.ts";
import { alpineLayout, atelier, avenues, mosaic, sites } from "../src/world/courtyardLayout.ts";
import { reviewSignals, type Signal } from "../src/world/reviewSignals.ts";
import { framing, slots, DIAL, GATE } from "../src/world/layout.ts";
import { canvasResolution, sceneBudget } from "../src/world/sceneBudget.ts";

// Read the actual losslessly compressed Blender files with the same loader
// and decoder as the browser. PNG byte identity is checked in test:models.
const root=fileURLToPath(new URL("../public/",import.meta.url));
let packed:Promise<{assets:Map<string,Buffer>}> | undefined;
async function source(name:string) {
  packed??=packModels(root);
  const {assets}=await packed;
  const bytes=assets.get(name+".glb");
  assert(bytes);
  globalThis.self??=globalThis;
  const manager=new LoadingManager();
  manager.addHandler(/\.png$/i,{load(_url:string,done:(texture:Texture)=>void){ done(new Texture()); }});
  const loader=new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
  return (await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),"/models/")).scene;
}
function release(group:Group){
  group.traverse(c=>{
    if(c instanceof Mesh){c.geometry.dispose(); c.material.dispose();}
  });
}

test("all district halls are named once, the approach and station instruments remain clear",async()=>{
  const kit=await source("citadel_atelier");
  const plan=alpineLayout();
  assert.deepEqual(plan,alpineLayout());
  assert.equal(new Set(Object.values(atelier)).size,6);
  assert.equal(sites.length,6);
  assert.equal(avenues.length,5);
  assert.equal(plan.towers.length,9);
  assert.equal(plan.lamps.length,54);
  assert(plan.groves.every(part=>part.length>8));
  for(const site of sites) assert(kit.getObjectByName(atelier[site.id]));
  const {pos}=framing("gate",false,null,1.1);
  const camera=new Vector3(...pos);
  const ray=new Raycaster();
  const hall=kit.getObjectByName("ClockHall")!.clone();
  hall.position.set(...GATE); hall.updateMatrixWorld();
  const tower=kit.getObjectByName("Lookout")!;
  const bounds=new Box3().setFromObject(tower);
  const towers=plan.towers.map(m=>bounds.clone().applyMatrix4(m));
  for(let i=0;i<25;i++){
    const angle=i*Math.PI/12, radius=i?5.9:0;
    const point=new Vector3(...DIAL).add(new Vector3(radius*Math.cos(angle),radius*Math.sin(angle),.56));
    ray.set(camera,point.clone().sub(camera).normalize());
    ray.far=camera.distanceTo(point)-.001;
    assert.equal(ray.intersectObject(hall).length,0,"Window obscures the clock face");
    for(const box of towers) {
      const hit=ray.ray.intersectBox(box,new Vector3());
      assert(!hit || camera.distanceTo(hit)>ray.far,"A watchtower blocks the clock");
    }
  }
  release(kit);
});

test("mosaic is one upward-facing sheet with an independent level for crossing rings",()=>{
  const floor=mosaic();
  const pos=floor.getAttribute("position"), normal=floor.getAttribute("normal");
  assert.equal(pos.count,floor.getAttribute("color").count);
  assert(pos.count/3>1500 && pos.count/3<4500);
  const levels=new Set<string>();
  for(let i=0;i<pos.count;i++){
    assert(normal.getY(i)>.999);
    levels.add(pos.getY(i).toFixed(3));
    assert(pos.getY(i)>0 && pos.getY(i)<.11);
    assert(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getZ(i)));
  }
  assert(levels.has("0.025") && levels.has("0.042"));
  assert(floor.boundingSphere!.radius<55);
  floor.dispose();
});

for(const {agent} of slots) test(agent+" preserves the source, binds every vertex and holds its pose while paused",async()=>{
  const model=await source("yeti_"+agent.toLowerCase());
  const rig=buildGuardian(model,agent);
  const original=new Vector3(), transformed=new Vector3();
  let flexible=0;
  const resources=new Set();
  for(const part of [...rig.skin,rig.mantle]){
    const geometry=part.geometry;
    const positions=geometry.getAttribute("position");
    const ids=geometry.getAttribute("skinIndex"),weights=geometry.getAttribute("skinWeight");
    const originalMesh=model.getObjectByName(part.name) as Mesh|undefined;
    if(originalMesh){
      assert.notEqual(part.material,originalMesh.material);
      assert.notEqual(geometry,originalMesh.geometry);
      assert.equal(originalMesh.geometry.getAttribute("skinWeight"),undefined);
      assert.deepEqual(geometry.index!.array,originalMesh.geometry.index!.array);
      for(const name of ["position","normal","uv"]) {
        assert.deepEqual(geometry.getAttribute(name).array,originalMesh.geometry.getAttribute(name).array);
      }
    }
    geometry.addEventListener("dispose",()=>resources.add(geometry));
    part.material.addEventListener("dispose",()=>resources.add(part.material));
    for(let i=0;i<positions.count;i++){
      assert(ids.getX(i)<7 && ids.getY(i)<7);
      assert(weights.getX(i)>=0 && weights.getY(i)>=0);
      assert(Math.abs(1-weights.getX(i)-weights.getY(i))<1e-6);
      if(weights.getX(i)*weights.getY(i)>0) flexible++;
      original.fromBufferAttribute(positions,i);
      part.applyBoneTransform(i,transformed.copy(original));
      assert(transformed.distanceTo(original)<1e-5,"Rest pose lost its bind transform");
    }
  }
  assert(flexible>0);
  const angles=()=>[...Object.values(rig.bones),rig.halo,rig.relic].flatMap(b=>[...b.rotation.toArray(),...b.position.toArray()]);
  const first=angles();
  const states:Signal[]=["active","attention","blocked","clear","unknown"];
  for(let i=0;i<245;i++){
    rig.pose(i*.02,.02,true,true,false,.55,-.3,states[Math.floor(i/49)]!);
    rig.object.updateMatrixWorld(true);
    for(const bone of Object.values(rig.bones)) {
      assert(bone.matrixWorld.elements.every(Number.isFinite));
      assert(Math.abs(bone.rotation.z)<1.4,"Rotation accumulated over repeated frames");
    }
  }
  assert.notDeepEqual(angles(),first);
  const fixed=angles();
  for(let i=0;i<25;i++) rig.pose(244*.02,0,false,true,true,-.82,.5,"unknown");
  assert.deepEqual(angles(),fixed,"Paused pointer movement changed a pose");
  rig.pose(5,.04,true,true,true,.2,.7,"blocked");
  const blocked=angles();
  for(let i=0;i<30;i++) rig.pose(5,0,false,true,false,.2,.7,"blocked");
  assert.deepEqual(angles(),blocked,"Blocked arms must not drift while motion is paused");
  rig.object.updateMatrixWorld(true);
  let foot=0;
  for(const part of rig.skin){
    const positions=part.geometry.getAttribute("position");
    for(let i=0;i<positions.count;i++){
      original.fromBufferAttribute(positions,i);
      part.applyBoneTransform(i,transformed.copy(original));
      assert(transformed.toArray().every(Number.isFinite));
      if(original.y<.4){
        foot++;
        assert(original.distanceTo(transformed)<1e-5,"Foot left the floor");
      }
    }
  }
  assert(foot>30);
  rig.dispose();
  assert.equal(resources.size,14);
  const display=guardianDisplay(model,agent);
  let triangles=0;
  model.traverse(child=>{if(child instanceof Mesh) triangles+=child.geometry.index.count/3;});
  assert(display.far.geometry.index!.count/3<triangles*.7);
  const move=(distance:number)=>display.update(distance,0,0,false,false,false,0,0,"idle");
  move(74);
  assert.equal(display.object.children.length,1,"Distant models should not allocate bones");
  move(15);assert.equal(display.far.visible,false);
  move(40);assert.equal(display.far.visible,false);
  move(46);assert.equal(display.far.visible,true);
  move(40);assert.equal(display.far.visible,true);
  move(12);assert.equal(display.object.children.length,2,"Reuse one skeleton");
  display.dispose();
  release(model);
});

test("the route state follows the selected transfer and never invents execution",()=>{
  const selected=(phase:WorldReview["phase"],findings:WorldReview["findings"]={})=>
    reviewSignals({phase,findings,label:"Selected transfer"},undefined,false);
  for(const phase of ["DRAFT","EXPIRED","CANCELLED"] as const){
    const result=selected(phase,{SENTINEL:"clear",ROUTER:"active"});
    assert.equal(result.shield,"idle");
    assert(Object.values(result.findings).every(state=>state==="idle"));
    assert(Object.values(result.paths).every(state=>state==="rest"));
  }
  for(const [phase,route] of [
    ["ANALYSING","gate"],["POLICY_CHECK","treasury"],["SIMULATING","execution"],["SUBMITTED","archive"],
  ] as const){
    const {paths,shield}=selected(phase);
    assert.equal(shield,"scanning");
    assert.equal(paths[route],"working");
    assert.equal(Object.values(paths).filter(f=>f==="working").length,1);
  }
  for(const phase of ["AWAITING_APPROVAL","APPROVED","SIGNED"] as const){
    const {paths,findings}=selected(phase,{GLACIER:"active"});
    assert.equal(paths.execution,"waiting");
    assert.equal(paths.archive,"rest");
    assert.equal(findings.GLACIER,"unknown");
  }
  assert.equal(selected("FAILED").paths.execution,"stopped");
  assert.equal(selected("FAILED").paths.redteam,"rest");
  const blocked=selected("SIMULATING",{SENTINEL:"blocked",RIPPLE:"attention"});
  assert.equal(blocked.shield,"blocked");
  assert.equal(blocked.paths.treasury,"stopped");
  assert(!Object.values(blocked.paths).includes("working"));
  const confirmed=selected("CONFIRMED",{ARCHIVIST:"clear"});
  assert.equal(confirmed.paths.execution,"recorded");
  assert.equal(confirmed.paths.archive,"recorded");
  const paused=reviewSignals({phase:"SIMULATING",findings:{ROUTER:"active"},label:"Transfer"},undefined,true);
  assert.equal(paused.shield,"paused");
  assert(Object.values(paused.findings).every(f=>f==="unknown"));
  assert.equal(paused.paths.execution,"stopped");
});

test("local policy checks never light finality, and omitted or duplicated checks never signal clear",()=>{
  const policy=createDefaultPolicy({vaultId:"demo",owner:"0x1",allowedRecipients:[SAMPLE_RECIPIENT],allowedPackages:["0x2"]});
  const now=1_800_000_000_000;
  const proposal=createSuiProposal({agent:"GLACIER",amount:".25",recipient:SAMPLE_RECIPIENT},
    {id:"case",nonce:"sample",createdAt:now,vaultId:"demo"});
  const decision=localReview({policy,spendHistory:[],replayLog:[]},proposal,now);
  const local=reviewSignals(null,decision,false);
  assert.equal(local.shield,"allowed");
  assert.equal(local.findings.ROUTER,"attention");
  assert.equal(local.findings.GLACIER,"clear");
  assert.equal(local.paths.archive,"rest");
  const missing=decision.ruleResults.filter(check=>check.id!=="AGENT_STATUS");
  const duplicate=missing.find(check=>check.id==="AGENT_SCOPE")!;
  for(const ruleResults of [missing,[...missing,duplicate]]) {
    const state=reviewSignals(null,{...decision,ruleResults},false);
    assert.equal(state.findings.GLACIER,"unknown");
    assert.notEqual(state.shield,"allowed");
  }
  const selected=reviewSignals({phase:"POLICY_CHECK",findings:{SENTINEL:"active"},label:"Transfer"},decision,false);
  assert.equal(selected.findings.SENTINEL,"active");
  assert.equal(selected.findings.GLACIER,"idle");
});

test("quality reacts to sustained frame pressure, keeps settled labels at native resolution and ignores suspended tabs",()=>{
  const budget=sceneBudget();
  for(let i=0;i<80;i++) assert.equal(budget.update(.2,false),false);
  for(let i=0;i<80;i++) assert.equal(budget.update(3,true),false);
  let economy=false;
  for(let i=0;i<13;i++) economy=budget.update(.095,true);
  assert(economy);
  assert.equal(canvasResolution(2,economy,true),.8);
  assert.equal(canvasResolution(2,economy,false),1);
  for(let i=0;i<126;i++) economy=budget.update(.016,true);
  assert(!economy);
  assert.equal(canvasResolution(3,economy,false),1.4);
});
