import { useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Group } from "three";
import type { District } from "../lib/store";
import { sites } from "./courtyardLayout";
import { useSceneFrame } from "./SceneTime";

export type Focus = {point:(id:District|null)=>void};

/** Both the architecture and its keyboard-accessible destination operate the
 * same marker. Do not attach any application action to hovering or focusing. */
export function useDistrictFocus(overview:boolean,district:District){
  const canvas=useThree(s=>s.gl.domElement);
  const [hover,point]=useState<District|null>(null);
  useEffect(()=>{
    point(null);
    if(!overview) return;
    const layer=canvas.closest(".citadel-wrap")?.querySelector<HTMLElement>(".map-beacons");
    if(!layer) return;
    const focus=(event:Event)=>{
      const id=(event.target as HTMLElement)?.closest<HTMLElement>("[data-beacon]")?.dataset.beacon;
      point(sites.find(s=>s.id===id)?.id ?? null);
    };
    const leave=()=>point(null);
    layer.addEventListener("pointerover",focus);
    layer.addEventListener("focusin",focus);
    layer.addEventListener("focusout",leave);
    layer.addEventListener("pointerleave",leave);
    return ()=>{
      layer.removeEventListener("pointerover",focus);
      layer.removeEventListener("focusin",focus);
      layer.removeEventListener("focusout",leave);
      layer.removeEventListener("pointerleave",leave);
    };
  },[canvas,overview,district]);
  useEffect(()=>{
    if(!overview || !hover) return;
    const target=canvas.closest(".citadel-wrap")?.querySelector<HTMLElement>('[data-beacon="'+hover+'"]');
    if(!target) return;
    target.dataset.worldHover="";
    return ()=>target.removeAttribute("data-world-hover");
  },[canvas,overview,hover]);
  const focus=useMemo(()=>({point}),[]);
  return {focus,hover};
}

export function DistrictFocus({id}:{id:District}){
  const ref=useRef<Group>(null);
  const site=sites.find(s=>s.id===id)!;
  const r=id==="gate"?13:id==="tribunal"?14.8:9.4;
  useSceneFrame((_,dt,motion)=>{
    if(!ref.current) return;
    const scale=ref.current.scale;
    const fade=motion ? 1-Math.exp(-16*dt):1;
    scale.setScalar(scale.x+(r-scale.x)*fade);
  });
  return <group ref={ref} position={[site.position[0],.144,site.position[2]]} scale={r*.88} rotation={[-Math.PI/2,0,0]}>
    <mesh raycast={()=>{}}>
      <ringGeometry args={[.99,1.018,72]}/>
      <meshBasicMaterial color="#fff1bd" toneMapped={false} depthWrite={false}/>
    </mesh>
    <mesh raycast={()=>{}}>
      <ringGeometry args={[1.053,1.061,72]}/>
      <meshBasicMaterial color="#ffe0a3" toneMapped={false} depthWrite={false}/>
    </mesh>
  </group>;
}
