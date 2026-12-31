import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { agentColors, COUNCIL, GATE, slots, stations, TERRACE, type Point } from "./layout";
import { buildArchitecture, buildInstances } from "./architecture";
import { finishArchitecture } from "./alpineMaterials";
import { avenues, sites } from "./courtyardLayout";
import { DistrictHall, OuterCourt } from "./Atelier";
import { DistrictFocus, useDistrictFocus, type Focus } from "./DistrictFocus";
import { FurnaceSparks, GateBanners } from "./Weather";
import { guardianDisplay } from "./distantGuardian";
import { signalColor, type Signal, type Signals } from "./reviewSignals";
import { ShieldDome, type ShieldMode } from "./ShieldShader";
import { EnergyConduit } from "./ConduitShader";
import { useSceneFrame } from "./SceneTime";
import { GateDial } from "./GateDial";
import { ArchiveBook } from "./ArchiveBook";
import { WorldLabels } from "./WorldLabels";
import { TreasuryGauge } from "./TreasuryGauge";
import { ExampleRack } from "./ExampleRack";
import { CouncilDesk } from "./CouncilDesk";
import { ExecutionInstrument } from "./ExecutionInstrument";
import type { AgentId, District, PolicyDecision } from "../lib/store";

interface Props {
  district: District;
  overview: boolean;
  onSelect: (id: District) => void;
  onGuardian: (agent: AgentId) => void;
  guardian: AgentId | null;
  signals: Signals;
  decision?: PolicyDecision;
  sources: Record<string, THREE.Group>;
}

function useModel(source: THREE.Group) {
  const model = useMemo(() => {
    const asset = buildArchitecture(source);
    asset.object.traverse(c => {
      if (c instanceof THREE.Mesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    const cleanup=finishArchitecture(asset.object);
    return {object:asset.object,dispose(){ cleanup(); asset.dispose(); }};
  }, [source]);
  useEffect(() => () => model.dispose(), [model]);
  return model.object;
}

function Target({ children, choose, enabled = true, focus, id }: {
  children: ReactNode; choose: () => void; enabled?: boolean; focus?:Focus; id?:District;
}) {
  const gl = useThree(s => s.gl);
  const hover = useRef(false);
  useEffect(() => () => { if (hover.current) gl.domElement.style.cursor = ""; }, [gl, enabled]);
  return <group
    onPointerOver={enabled ? (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hover.current = true;
      if(id) focus?.point(id);
      gl.domElement.style.cursor = "pointer";
    } : undefined}
    onPointerOut={enabled ? () => { hover.current = false; if(id) focus?.point(null); gl.domElement.style.cursor = ""; } : undefined}
    onClick={enabled ? e => { e.stopPropagation(); if (e.delta < 5) choose(); } : undefined}
  >{children}</group>;
}

function Guardian({ slot, source, active, choose, finding }: {
  slot: typeof slots[number]; source: THREE.Group; active: boolean; choose: () => void; finding: Signal;
}) {
  const { agent, position, yaw } = slot;
  const rig=useMemo(()=>guardianDisplay(source,agent),[source,agent]);
  useEffect(()=>()=>rig.dispose(),[rig]);
  const [hover,setHover]=useState(false);
  const pointer=useThree(s=>s.pointer);
  const camera=useThree(s=>s.camera);
  const center=useMemo(()=>new THREE.Vector3(...position).add(new THREE.Vector3(0,1.6,0)),[position]);
  const color = finding==="idle"?agentColors[agent]:signalColor[finding];
  useSceneFrame((t,delta,motion) => {
    rig.update(camera.position.distanceTo(center),t,delta,motion,active,hover,
      motion&&active?pointer.x:0,motion&&active?pointer.y:0,finding);
  });
  return <group position={position} rotation={[0,yaw,0]}>
    <mesh position={[0,-.27,0]} castShadow receiveShadow>
      <cylinderGeometry args={[1.18,1.32,.34,8]}/>
      <meshStandardMaterial color="#304353" roughness={.58} metalness={.42}/>
    </mesh>
    <mesh position={[0,-.05,0]} receiveShadow>
      <cylinderGeometry args={[1.1,1.17,.1,8]}/>
      <meshStandardMaterial color="#998164" metalness={.6} roughness={.45}/>
    </mesh>
    <mesh position={[0,-.11,0]} rotation={[Math.PI/2,0,0]}>
      <torusGeometry args={[1.18,active||hover||finding==="blocked"?.073:.042,5,8]}/>
      <meshBasicMaterial color={color} toneMapped={false}/>
    </mesh>
    <primitive object={rig.object} scale={.86} dispose={null}/>
    <Target choose={choose}>
      <mesh position={[0,1.56,0]} visible={false} scale={[1.32,1,.83]}
        onPointerOver={()=>setHover(true)} onPointerOut={()=>setHover(false)}>
        <capsuleGeometry args={[.87,1.37,4,8]}/>
      </mesh>
    </Target>
    {active && <pointLight position={[-1.9,3.42,1.36]} color="#ffdfa6" intensity={7.6} distance={5.3} decay={2}/>}
  </group>;
}

const shieldColors: Record<ShieldMode, number> = {
  idle: 0xa9ddff, allowed: 0x53ebcf, approval: 0xffba55, blocked: 0xfb625a, paused: 0xf87f46, scanning: 0xb9ecff,
};

function Council({ source, shield, choose, focused, focus }: {
  source: THREE.Group; shield: ShieldMode; choose: () => void; focused: boolean; focus?:Focus;
}) {
  const model = useModel(source);
  const core = useMemo(() => {
    const mesh = model.getObjectByName("Tribunal_Core") as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    const original = source.getObjectByName("Tribunal_Core") as typeof mesh;
    mesh.material = original.material.clone();
    return mesh;
  }, [model, source]);
  useEffect(() => () => core.material.dispose(), [core]);
  const tint = shieldColors[shield];
  useSceneFrame(t => {
    core.rotation.y = t*.3;
    core.position.y = Math.sin(t*1.32)*.16;
    core.material.emissive.setHex(tint);
    core.material.emissiveIntensity = .74 + Math.sin(t*1.32)*.08;
  });
  return <Target choose={choose} focus={focus} id="tribunal">
    <group position={COUNCIL}>
      <primitive object={model} dispose={null}/>
      <pointLight position={[0,8.2,0]} color={tint} distance={16} decay={2} intensity={21}/>
      {!focused && <ShieldDome mode={shield} position={[0,TERRACE,0]} radius={9.45}/>}
    </group>
  </Target>;
}

function Monument({ source, position, rotation = 0, active, color }: {
  source: THREE.Group; position: Point; rotation?: number; active: boolean; color: number;
}) {
  const obj = useModel(source);
  return <group position={position} rotation={[0,rotation,0]}>
    <primitive object={obj} dispose={null}/>
    {active && <pointLight position={[0,5.3,4.8]} color={color} intensity={21} distance={18} decay={2}/>}
  </group>;
}

function matrix(x:number,y:number,z:number,yaw:number,sx=1,sy=sx) {
  return new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(sx,sy,sx)).setPosition(x,y,z);
}
const wall = Array.from({length:22},(_,i) => {
  const a = i/22*Math.PI*2;
  return Math.abs(Math.atan2(Math.cos(a),Math.sin(a))) < .28 ? null :
    matrix(Math.cos(a)*56, -.4, Math.sin(a)*56+8, Math.PI/2-a, 1.1,.74);
}).filter((p): p is THREE.Matrix4 => !!p);
const peaks = Array.from({length:18},(_,i) => {
  const a = i * Math.PI/9, r = (Math.sin(a)>.85?146:100) + 9*Math.cos(a*5), height = .84+.24*Math.sin(a*4);
  return matrix(r*Math.cos(a), -3, r*Math.sin(a)+5, i*1.34, .78, height);
});
const crystals = [
  matrix(-13.5,0,-14,.4,1.15),matrix(14.5,0,-13,2,1.25),matrix(-35,0,18,1.1,1.4),
  matrix(36,0,-2,3.2,1.35),matrix(-28,0,38,.8),matrix(28,0,38,2.5,1.05),
  matrix(-15,0,45,.9,1.25),matrix(15,0,45,1.7,1.34),
];

const Scenery = memo(function Scenery({ source, placements }: {
  source: THREE.Group; placements: THREE.Matrix4[];
}) {
  const batch = useMemo(() => buildInstances(source, placements), [source, placements]);
  const cleanup=useMemo(()=>finishArchitecture(batch.object),[batch]);
  useEffect(() => () => { cleanup(); batch.dispose(); }, [batch,cleanup]);
  return <primitive object={batch.object} dispose={null}/>;
});

export function CitadelScene({district, overview, onSelect, onGuardian, guardian, signals, sources, decision}: Props) {
  const focused = !overview && district === "tribunal" && !!guardian;
  const {focus,hover}=useDistrictFocus(overview,district);
  const {shield}=signals;
  return <group>
    <Scenery source={sources.alpine_peak!} placements={peaks}/>
    <Scenery source={sources.ice_crystal_cluster!} placements={crystals}/>
    <Scenery source={sources.citadel_wall_segment!} placements={wall}/>
    <OuterCourt source={sources.citadel_atelier!}/>
    {hover && (overview || hover!==district) && <DistrictFocus key={hover} id={hover}/>}
    {sites.map(({id,position,heading})=><group key={"hall-"+id} position={position} rotation={[0,heading,0]}>
      <Target choose={()=>onSelect(id)} enabled={overview || district!==id} id={id} focus={focus}>
        <DistrictHall id={id} source={sources.citadel_atelier!}/>
      </Target>
      {id==="gate" && district===id && !overview && <GateBanners/>}
      {id==="redteam" && district===id && !overview && <FurnaceSparks/>}
    </group>)}
    <Target choose={() => onSelect("gate")} enabled={district !== "gate" || overview} id="gate" focus={focus}>
      <Monument source={sources.citadel_gate!} position={GATE} active={district === "gate"} color={0xc5eeff}/>
    </Target>
    {!overview && district === "gate" && <GateDial source={sources.gate_clock!}/>}
    {!overview && district === "archive" && <ArchiveBook source={sources.archive_ledger!}/>}
    <Council source={sources.tribunal_monolith!} shield={shield} choose={() => onSelect("tribunal")} focused={focused} focus={focus}/>
    {!overview && district === "tribunal" && !focused && <CouncilDesk decision={decision} select={onGuardian}/>}
    {slots.map(slot => <Guardian key={slot.agent} source={sources["yeti_"+slot.agent.toLowerCase()]!}
      slot={slot} active={focused && guardian===slot.agent} choose={() => onGuardian(slot.agent)} finding={signals.findings[slot.agent]}/>)}
    {stations.map(s => <group key={s.id} position={s.position} rotation={[0,s.rotationY,0]}>
      {!overview && district === "execution" && s.id === "execution" ?
        <ExecutionInstrument source={sources.station_execution!}/> :
      <Target choose={() => onSelect(s.id)} id={s.id} focus={focus}>
        <Monument source={sources["station_"+s.id]!} position={[0,0,0]}
          active={s.id===district} color={s.color}/>
      </Target>}
      {!overview && district===s.id && s.id==="treasury" && <TreasuryGauge/>}
      {!overview && district===s.id && s.id==="redteam" && <ExampleRack/>}
    </group>)}
    {avenues.map(p => <EnergyConduit key={p.id} from={p.start} to={p.end} color={p.color}
      active={overview || district===p.id} flow={signals.paths[p.id]}/>)}
    {overview && <WorldLabels/>}
  </group>;
}
