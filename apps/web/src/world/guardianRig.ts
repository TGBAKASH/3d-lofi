import {
  Bone, Box3, BufferGeometry, Color, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial,
  Skeleton, SkinnedMesh, Sphere, Uint16BufferAttribute, Vector3,
} from "three";
import { agentColors, type Point } from "./layout.ts";
import { guardianMantle } from "./guardianMantle.ts";
import { signalColor, type Signal } from "./reviewSignals.ts";
import type { AgentId } from "../lib/store.ts";

// Rest measurements are in authoring metres, matching YETI_SPECS in
// tools/blender/build_yetis.py. Each model was exported flat by material.
export const measurements:Record<AgentId,{height:number;width:number;lean:number;accent:number;phase:number}>={
  GLACIER:  {height:1.02,width:1.04,lean:.04,accent:0x215787,phase:.3},
  SENTINEL: {height:1,   width:1.14,lean:.14,accent:0xae3f37,phase:1.3},
  ROUTER:   {height:.98, width:.98, lean:.02,accent:0xa16a29,phase:2.1},
  RIPPLE:   {height:1.01,width:.94, lean:0,  accent:0x206867,phase:3.1},
  ARCHIVIST:{height:1.06,width:.94, lean:-.02,accent:0x6e444c,phase:4.1},
};
const joints=["root","torso","head","left","right","leftElbow","rightElbow"] as const;
type Joint=typeof joints[number];

/** Weld only for identifying physical pieces. The renderer keeps every
 * original corner normal, UV seam, index and triangle. */
function pieces(geometry:BufferGeometry) {
  const vertices=geometry.getAttribute("position");
  const index=geometry.getIndex();
  if (!index) throw new Error("Guardian geometry must be indexed");
  const parent=Uint32Array.from({length:vertices.count},(_,i)=>i);
  const root=(j:number):number=>{
    let p=j;
    while(parent[p]!==p) p=parent[p]!;
    while(parent[j]!==j) {const next=parent[j]!;parent[j]=p;j=next;}
    return p;
  };
  const join=(i:number,j:number)=>{ parent[root(i)]=root(j); };
  const seen=new Map<string,number>();
  for (let i=0;i<vertices.count;i++){
    const key=vertices.getX(i)+","+vertices.getY(i)+","+vertices.getZ(i);
    const prior=seen.get(key);
    if(prior!==undefined) join(i,prior);
    else seen.set(key,i);
  }
  for (let j=0;j<index.count;j+=3){
    join(index.getX(j),index.getX(j+1));
    join(index.getX(j),index.getX(j+2));
  }
  const parts=new Map<number,{indices:number[]; box:Box3}>();
  const point=new Vector3();
  for(let i=0;i<vertices.count;i++){
    const id=root(i);
    if (!parts.has(id)) parts.set(id,{indices:[],box:new Box3()});
    const part=parts.get(id)!;
    part.indices.push(i);
    part.box.expandByPoint(point.fromBufferAttribute(vertices,i));
  }
  return [...parts.values()];
}

function bindWeights(agent:AgentId,name:string,geometry:BufferGeometry) {
  const positions=geometry.getAttribute("position");
  const ids=new Uint16Array(positions.count*4);
  const weights=new Float32Array(positions.count*4);
  const {height}=measurements[agent];
  for(const {indices,box} of pieces(geometry)){
    const {x,y,z}=box.getCenter(new Vector3());
    const absolute=Math.abs(x);
    const level=y/height;
    const span=box.max.y-box.min.y;
    const shoulder=x<0?"left":"right", elbow=x<0?"leftElbow":"rightElbow";
    const staff=agent==="GLACIER" && x>1.43 && (level>2.58 || span>2.91);
    const rim=agent==="ARCHIVIST" && name==="Glow" && z<0;
    const body=name==="Body";
    let joint: Joint = "torso";
    let flexibleArm=false;
    if(staff || level<.47 || (level<1.18 && absolute<.65)) joint="root";
    else if (rim) joint="torso";
    else if (name==="Eyes" || name==="Sockets" ||
      (level>2.49 && absolute<.8 && z>-.48) || (level>2.31 && absolute<.26 && z>.36)) joint="head";
    else if(absolute>.68 && level<2.42){
      joint=level<1.74?elbow:shoulder;
      flexibleArm=body && span>1.25;
    }
    for(const i of indices){
      const localY=positions.getY(i)/height;
      const offset=4*i;
      if(flexibleArm) {
        ids[offset]=joints.indexOf(shoulder);
        ids[offset+1]=joints.indexOf(elbow);
        weights[offset]=Math.max(0,Math.min(1,(localY-1.42)/.42));
        weights[offset+1]=1-weights[offset]!;
      } else {
        ids[offset]=joints.indexOf(joint);
        weights[offset]=1;
      }
    }
  }
  geometry.setAttribute("skinIndex",new Uint16BufferAttribute(ids,4));
  geometry.setAttribute("skinWeight",new Float32BufferAttribute(weights,4));
}

/** Pivot a relic about its actual local center rather than orbiting the
 * character origin. This keeps lamps attached and clears the next seat. */
function bearing(node:Mesh) {
  const pivot=new Group();
  pivot.position.copy(new Box3().setFromObject(node).getCenter(new Vector3()));
  node.position.sub(pivot.position);
  pivot.add(node);
  return pivot;
}

export function buildGuardian(source: Group, agent: AgentId) {
  const object=new Group();
  object.name="Guardian "+agent;
  const {height:h,width:w,lean}=measurements[agent];
  const locations:Record<Joint,Point>={
    root:[0,0,0], torso:[0,1.07*h,0], head:[0,2.46*h,.18+lean*1.4],
    left:[-.72*w,2.22*h,.04+lean], right:[.72*w,2.22*h,.04+lean],
    leftElbow:[-1.08*w,1.66*h,.12+lean], rightElbow:[1.08*w,1.66*h,.12+lean],
  };
  const bones={} as Record<Joint,Bone>;
  for(const joint of joints) {
    const bone=bones[joint]=new Bone();
    bone.name=joint;
    const parent = joint==="root"?null:joint==="torso"?"root":joint==="leftElbow"?"left":
      joint==="rightElbow"?"right":"torso";
    bone.position.set(...locations[joint]);
    if(parent) {
      bone.position.sub(new Vector3(...locations[parent]));
      bones[parent].add(bone);
    } else object.add(bone);
  }
  object.updateMatrixWorld(true);
  const skeleton=new Skeleton(joints.map(j=>bones[j]));
  const materials: MeshStandardMaterial[]=[], geometry:BufferGeometry[]=[];
  const skin:SkinnedMesh[]=[];
  function part(name:string){
    const mesh=source.getObjectByName(agent+"_"+name);
    if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial)) {
      throw new Error("Missing guardian part "+name);
    }
    const material=mesh.material.clone();
    materials.push(material);
    return {mesh,material};
  }
  const {mesh:relicSource,material:gem}=part("Relic");
  const {mesh:haloSource,material:band}=part("Halo");
  gem.emissiveIntensity=.52;
  gem.roughness=.24;
  gem.metalness=.38;
  gem.flatShading=true;
  band.emissiveIntensity=.68;
  const relic=bearing(new Mesh(relicSource.geometry,gem));
  const halo=bearing(new Mesh(haloSource.geometry,band));
  const anchor=relic.position.clone(), axis=halo.position.clone();
  object.add(relic,halo);
  for(const name of ["Body","Armor","Accent","Eyes","Glow","Sockets"]){
    const {mesh,material}=part(name);
    const geo=mesh.geometry.clone();
    geometry.push(geo);
    bindWeights(agent,name,geo);
    const model=new SkinnedMesh(geo,material);
    model.bind(skeleton,new Matrix4());
    model.name=agent+"_"+name;
    model.castShadow=name!=="Eyes" && name!=="Sockets";
    model.receiveShadow=true;
    // A conservative local sphere including all articulated poses. Avoid
    // recomputing skinning bounds for every frame and every ray.
    model.boundingSphere=new Sphere(new Vector3(0,1.95,0),3.04);
    if(name==="Glow") material.emissiveIntensity=.64;
    if(name==="Eyes") material.emissiveIntensity=1.12;
    if(name==="Body" && agent==="ROUTER") material.roughness=.38;
    object.add(model);
    skin.push(model);
  }
  const eyeMat=skin[3]!.material as MeshStandardMaterial;
  const crystal=skin[4]!.material as MeshStandardMaterial;
  const detailGeometry=guardianMantle(agent,h,w,lean,joints.indexOf("head"),joints.indexOf("torso"));
  const weave=new MeshStandardMaterial({vertexColors:true,metalness:.12,roughness:.59});
  const mantle=new SkinnedMesh(detailGeometry,weave);
  mantle.bind(skeleton,new Matrix4());
  mantle.name=agent+"_Mantle";
  mantle.castShadow=true;
  mantle.receiveShadow=true;
  mantle.boundingSphere=new Sphere(new Vector3(0,2.57,.32),1.62);
  object.add(mantle);
  geometry.push(detailGeometry);
  materials.push(weave);
  const baseline=crystal.emissive.clone();
  const tint = new Color(agentColors[agent]);
  let attention=0;
  let hoverX=0,hoverY=0;
  const {phase}=measurements[agent];
  const pose=(time:number,delta:number,motion:boolean,focus:boolean,hover:boolean,x:number,y:number,signal:Signal)=>{
    const active=signal==="active", alert=signal==="blocked";
    const ease=motion ? 1-Math.exp(-7*delta):0;
    attention+=((focus||hover||active?1:0)-attention)*ease;
    hoverX+=(Math.max(-1,Math.min(1,x))-hoverX)*ease;
    hoverY+=(Math.max(-1,Math.min(1,y))-hoverY)*ease;
    const breath=Math.sin(time*1.54+phase);
    const study=Math.sin(time*.84+phase);
    const detail=attention*(alert?.6:1);
    bones.torso.rotation.x=.012*breath + (alert?.047:.018)*attention;
    bones.torso.rotation.y=.022*study + hoverX*.043*detail;
    bones.left.rotation.z=-.053-.03*breath;
    bones.right.rotation.z=.053+.03*breath;
    bones.leftElbow.rotation.set(-.11,0,0);
    bones.rightElbow.rotation.set(-.09,0,0);
    bones.head.rotation.set(-.046+.027*study-.098*hoverY*detail, .056*study+.19*hoverX*detail, 0);
    relic.position.copy(anchor);
    halo.position.copy(axis);
    const angle=time*(active?1.58:1);
    switch(agent) {
      case "GLACIER":
        // Track the staff tip, then look back to the viewer.
        bones.head.rotation.y+=.16*detail*study;
        bones.head.rotation.z=.046*study;
        bones.leftElbow.rotation.x-=.36*detail;
        halo.rotation.set(.23*study,angle*.52,.16*breath);
        relic.rotation.y=-angle*.64;
        relic.position.y+=.038*(1+breath);
        break;
      case "SENTINEL":
        // Brace the forearms on a blocked request. Prism panels lock.
        bones.leftElbow.rotation.x-=alert?.56:.32*detail;
        bones.rightElbow.rotation.x-=alert?.56:.32*detail;
        bones.leftElbow.rotation.z=alert?.54:.08;
        bones.rightElbow.rotation.z=alert?-.54:-.08;
        bones.head.rotation.x+=alert?.036:0;
        halo.rotation.set(0,alert?0:.51*study,alert?Math.PI/6:.33*Math.sin(angle));
        relic.rotation.y=alert?Math.PI/4:angle*.7;
        break;
      case "ROUTER":
        // Inspect the rotating astrolabe. Counter-rotate the cut jewel.
        bones.head.rotation.y+=.19*detail;
        bones.right.rotation.z+=detail*.22;
        bones.rightElbow.rotation.x-=.93*detail;
        halo.rotation.set(angle*.74,angle*.9,.31*study);
        relic.rotation.set(0,-angle*.68,.1*study);
        break;
      case "RIPPLE":
        // Follow a balance beam. The arms counterweight one another.
        bones.leftElbow.rotation.x-=(.53+.28*study)*detail;
        bones.rightElbow.rotation.x-=(.53-.28*study)*detail;
        bones.head.rotation.z=.055*study*detail;
        halo.rotation.set(.24*study,.23*angle,.15*breath);
        relic.position.y+=.092*(1+breath);
        relic.rotation.z=.14*study;
        break;
      case "ARCHIVIST":
        // Angle the evidence tablets towards the moving gaze.
        bones.head.rotation.y+=.31*detail*study;
        bones.head.rotation.x+=.11*detail;
        bones.leftElbow.rotation.x-=.47*detail;
        bones.rightElbow.rotation.x-=.47*detail;
        relic.rotation.y=-.18*study;
        relic.rotation.z=.075*breath;
        halo.rotation.z=.115*study;
        break;
    }
    if (signal==="idle") tint.copy(baseline); else tint.setHex(signalColor[signal]);
    gem.emissive.copy(tint);
    crystal.emissive.copy(baseline).lerp(tint,.62);
    gem.emissiveIntensity=.31+.29*attention+(active?.35*(1+Math.sin(time*4)):0);
    eyeMat.emissiveIntensity=.78+.58*attention;
  };
  return {object,bones,skin,halo,relic,mantle,pose,dispose(){
    skeleton.dispose();
    geometry.forEach(g=>g.dispose());
    materials.forEach(m=>m.dispose());
  }};
}
