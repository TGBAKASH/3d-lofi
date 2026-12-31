import { memo, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useStation } from "../lib/station";
import type { District } from "../lib/store";
import { useSceneFrame } from "./SceneTime";
import { alpine, atelier, mosaic } from "./courtyardLayout";
import { buildArchitecture, buildInstances } from "./architecture";
import { LampScatter } from "./LampScatter";

type Kit = { source:THREE.Group };
type SetPiece = Kit & { name:string; placements?:THREE.Matrix4[] };

/** Named Blender parts share immutable loaded meshes. Illuminated panes keep
 * their painted color instead of multiplying it by moon and environment light. */
function preparePart({source,name,placements}: SetPiece) {
  const original=source.getObjectByName(name)!;
  const {object,dispose}=placements?buildInstances(original,placements):buildArchitecture(original);
  const glaze=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false});
  object.traverse(child=>{
    if (!(child instanceof THREE.Mesh)) return;
    const lit=child.name.endsWith("_Light");
    if (lit) child.material=glaze;
    child.castShadow = !lit && !placements && name!=="MintWheel";
    child.receiveShadow = !lit;
  });
  return {object,dispose(){ dispose(); glaze.dispose(); }};
}

const Element = memo(function Element({source,name,placements}:SetPiece){
  const part=useMemo(()=>preparePart({source,name,placements}),[source,name,placements]);
  useEffect(()=>()=>part.dispose(),[part]);
  return <primitive object={part.object} dispose={null}/>;
});

function Wheel({source}:Kit) {
  const group=useRef<THREE.Group>(null);
  const section=useStation(s=>s.vaultSection);
  useSceneFrame((_,dt,motion)=>{
    if (!group.current) return;
    const pivot=group.current.rotation;
    // A directional detent for each selected vault section. It can never set
    // policy or suggest verification of the separate on-chain balance.
    const target=-section*Math.PI/2;
    const distance=target-pivot.z;
    pivot.z+=Math.atan2(Math.sin(distance),Math.cos(distance))*(motion?1-Math.exp(-10*dt):1);
  });
  return <group position={[0,4.62,-.46]} rotation={[-.115,0,0]}>
    <group ref={group}><Element source={source} name="MintWheel"/></group>
  </group>;
}

export const DistrictHall=memo(function DistrictHall({source,id}:{source:THREE.Group;id:District}) {
  return <group>
    <Element source={source} name={atelier[id]}/>
    {id==="treasury" && <Wheel source={source}/>}
  </group>;
});

/** Keep fine branches in close views. At map altitude the branch notches
 * cover less than a pixel, so use the same crown profile in three tiers. */
function distantTree() {
  const vertices:number[]=[],colors:number[]=[];
  for (const [y,r,h] of [[.9,1.37,1.97],[2.04,.98,1.84],[3.27,.67,2.68]] as const) {
    for (let i=0;i<5;i++){
      const a=i*Math.PI*2/5+y, b=(i+1)*Math.PI*2/5+y;
      vertices.push(Math.sin(a)*r,y,Math.cos(a)*r, Math.sin(b)*r,y,Math.cos(b)*r, 0,y+h,0);
      const top=new THREE.Color(i%2===0?0xc8e3f3:0x91abba).toArray();
      colors.push(.08,.14,.18,.13,.27,.29,...top);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute("color",new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.8,side:THREE.DoubleSide});
  return new THREE.Mesh(geometry,material);
}

function Grove({source, placements}:{source:THREE.Group;placements:THREE.Matrix4[]}) {
  const near=useMemo(()=>preparePart({source,name:"Spruce",placements}),[source,placements]);
  const distant=useMemo(()=>{
    const tree=distantTree();
    const part=buildInstances(tree,placements);
    return {object:part.object, dispose(){ part.dispose(); tree.geometry.dispose(); tree.material.dispose(); }};
  },[placements]);
  useEffect(()=>()=>{ near.dispose(); distant.dispose(); },[near,distant]);
  const center=useMemo(()=>new THREE.Box3().setFromObject(near.object).getCenter(new THREE.Vector3()),[near]);
  useFrame(({camera,gl})=>{
    const distance=camera.position.distanceTo(center);
    const limit=gl.domElement.dataset.quality==="economy"?52:79;
    const detailed=distance<(near.object.visible?limit:limit-7);
    near.object.visible=detailed;
    distant.object.visible=!detailed;
  },-1);
  return <group>
    <primitive object={near.object} dispose={null}/>
    <primitive object={distant.object} dispose={null}/>
  </group>;
}

export const OuterCourt=memo(function OuterCourt({source}:Kit) {
  const surface=useMemo(mosaic,[]);
  useEffect(()=>()=>surface.dispose(),[surface]);
  return <group>
    <mesh geometry={surface} receiveShadow>
      <meshStandardMaterial vertexColors roughness={.66} metalness={.36}/>
    </mesh>
    <Element source={source} name="Lookout" placements={alpine.towers}/>
    <Element source={source} name="PathLight" placements={alpine.lamps}/>
    <LampScatter/>
    {alpine.groves.map((placements,i)=><Grove key={i} source={source} placements={placements}/>)}
  </group>;
});
