import { useEffect, useMemo, useRef, useState } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { DoubleSide, Group, Vector3 } from "three";
import { turnPage, useBook } from "../lib/station";
import { useCitadel } from "../lib/store";
import { buildArchitecture } from "./architecture";
import { bendLeaf, createLeaf, type Side } from "./leaf";
import { pageTexture, type BookView } from "./ledgerArt";
import { useSceneFrame } from "./SceneTime";

function Leaf({ side, front, back, done }: { side: Side; front: BookView; back?: BookView; done?: () => void }) {
  const geometry = useMemo(() => createLeaf(side),[side]);
  const progress = useRef(0);
  const recto = useMemo(() => pageTexture(front,side),[front,side]);
  const verso = useMemo(() => back && pageTexture(back,side===1 ? -1 : 1),[back,side]);
  const uniforms = useMemo(() => ({recto:{value:recto},verso:{value:verso ?? recto}}),[recto,verso]);
  useEffect(() => () => recto.dispose(),[recto]);
  useEffect(() => () => verso?.dispose(),[verso]);
  useEffect(() => () => geometry.dispose(),[geometry]);
  useSceneFrame((_,delta,motion) => {
    if (!back || !done || progress.current === 1) return;
    progress.current = motion ? Math.min(1, progress.current + delta/.65) : 1;
    bendLeaf(geometry,side,progress.current,true);
    if (progress.current === 1) done();
  });

  return <mesh geometry={geometry}>
    <shaderMaterial side={DoubleSide} uniforms={uniforms}
      vertexShader={`
        varying vec2 tex;
        varying vec3 n;
        void main(){
          tex = uv;
          n = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }
      `}
      fragmentShader={`
        varying vec2 tex;
        varying vec3 n;
        uniform sampler2D recto;
        uniform sampler2D verso;
        void main(){
          vec3 normal = gl_FrontFacing ? n : -n;
          vec3 paper = gl_FrontFacing ? texture2D(recto, tex).rgb : texture2D(verso,vec2(1.-tex.x,tex.y)).rgb;
          float key = max(0.,dot(normalize(normal),normalize(vec3(.46,.56,1.))));
          gl_FragColor = vec4(paper*(.56+key*.48),1.);
          #include <colorspace_fragment>
        }
      `}/>
  </mesh>;
}

function Binding({ source }: {source:Group}) {
  const model = useMemo(() => buildArchitecture(source),[source]);
  useEffect(() => () => model.dispose(),[model]);
  return <primitive object={model.object} dispose={null}/>;
}

export function ArchiveBook({ source }: { source: Group }) {
  const loaded = useBook();
  const motion = useCitadel(s => s.motion);
  const verified = useCitadel(s=>s.worldReview?.source==="local"?s.worldReview:undefined);
  const { record, events, count, index, missing, filtered, unavailable } = loaded;
  // Prevent unrelated re-renders from repainting the two paper textures.
  const current = useMemo<BookView>(() => ({...loaded,verified}),[record,events,count,index,missing,filtered,unavailable,verified]);
  const [previous, setPrevious] = useState(current);
  const changing = !verified && !previous.verified && motion && previous.filtered === filtered && previous.count === count && !unavailable &&
    !!previous.record && !!record && previous.record.id !== record.id && previous.index !== index;
  const forward = previous.index < index;
  useEffect(() => {
    if (!changing && previous !== current) setPrevious(current);
  },[previous,current,changing]);
  const gl = useThree(s => s.gl);
  const cover = useRef<Group>(null);
  const [pointer,setPointer]=useState<"newer"|"older"|"open"|null>(null);
  useEffect(() => () => { gl.domElement.style.cursor = ""; },[gl]);
  function action(point:Vector3) {
    if(verified)return "open";
    const p=cover.current!.worldToLocal(point.clone());
    return p.x< -1.35 && loaded.newer ? "newer" : p.x>1.35 && loaded.older ? "older" : "open";
  }
  const select = (e:ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!cover.current || e.delta>5) return;
    if(verified){window.location.hash="verify";return;}
    turnPage(action(e.point));
  };
  return <group position={[-18,0,29]} rotation={[0,Math.atan2(12,-15),0]}>
    <group position={[0,0,4.82]}>
      <mesh position={[0,1.74,0]} castShadow>
        <cylinderGeometry args={[2.4,2.6,.68,8]}/>
        <meshStandardMaterial color="#152e40" metalness={.43} roughness={.5}/>
      </mesh>
      <mesh position={[0,2.1,0]}>
        <cylinderGeometry args={[2.32,2.37,.12,8]}/>
        <meshStandardMaterial color="#cf9556" roughness={.34} metalness={.78}/>
      </mesh>
    </group>
    <group ref={cover} position={[0,4.5,4.91]} rotation={[-.37,0,0]}
      onClick={select}
      onPointerMove={e=>{e.stopPropagation(); if(cover.current) setPointer(action(e.point));}}
      onPointerOver={e=>{e.stopPropagation();gl.domElement.style.cursor="pointer";}}
      onPointerOut={()=>{setPointer(null);gl.domElement.style.cursor="";}}>
      <Binding source={source}/>
      <Leaf side={-1} front={changing && forward ? previous : current}/>
      <Leaf side={1} front={changing && !forward ? previous : current}/>
      {changing && <Leaf key={record.id} side={forward?1:-1} front={previous} back={current} done={() => setPrevious(current)}/>}
      <mesh position={[0,-2.66,.08]} rotation={[0,0,.005]}>
        <boxGeometry args={[8.66,.19,.46]}/>
        <meshStandardMaterial color="#966136" metalness={.6} roughness={.38} emissive="#d38738"
          emissiveIntensity={pointer==="open"?.76:0}/>
      </mesh>
      {pointer && pointer!=="open" && <mesh position={[pointer==="newer"?-4.09:4.09,0,.26]} raycast={()=>{}}>
        <boxGeometry args={[.065,4.52,.08]}/>
        <meshBasicMaterial color="#fff1b4" toneMapped={false}/>
      </mesh>}
    </group>
  </group>;
}
