import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html, useGLTF } from "@react-three/drei";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import * as THREE from "three";
import { DISTRICTS, YETI_COUNCIL_SLOTS, type DistrictDef } from "./layout";
import { ShieldDome, type ShieldMode } from "./ShieldShader";
import { EnergyConduit } from "./ConduitShader";
import type { AgentId, District } from "../lib/store";

interface Props {
  active: District;
  onSelect: (d: District) => void;
  activeAgent?: AgentId | null;
  shieldMode: ShieldMode;
  tribunalStage: string;
  lastDecision: string | null;
  paused: boolean;
}

const AGENT_COLORS: Record<AgentId, number> = {
  GLACIER: 0x8ad0ff,
  SENTINEL: 0xff2b3e,
  ROUTER: 0xffa838,
  ARCHIVIST: 0xffd478,
  RIPPLE: 0x26e5d0,
};

function useConfiguredClone(url: string) {
  const gltf = useGLTF(url);
  return useMemo(() => {
    const obj = clone(gltf.scene) as THREE.Group;
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    return obj;
  }, [gltf.scene]);
}

function BlenderYeti({
  agent,
  position,
  facingY,
  isSpeaking,
  isBlocked,
  onClick,
}: {
  agent: AgentId;
  position: [number, number, number];
  facingY: number;
  isSpeaking: boolean;
  isBlocked: boolean;
  onClick: () => void;
}) {
  const url = `/models/yeti_${agent.toLowerCase()}.glb`;
  const model = useConfiguredClone(url);
  const groupRef = useRef<THREE.Group>(null);
  const relicRef = useRef<THREE.Object3D | null>(null);
  const haloRef = useRef<THREE.Object3D | null>(null);
  const lightRef = useRef<THREE.PointLight>(null);

  useEffect(() => {
    relicRef.current = model.getObjectByName(`${agent}_Relic`) ?? null;
    haloRef.current = model.getObjectByName(`${agent}_Halo`) ?? null;
  }, [model, agent]);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const g = groupRef.current;
    if (!g) return;

    const alertSentinel = isBlocked && agent === "SENTINEL";
    const targetY = position[1] + (isSpeaking ? 0.22 : alertSentinel ? 0.16 : 0) + Math.sin(t * 1.4 + facingY) * 0.035;
    g.position.y += (targetY - g.position.y) * Math.min(1, delta * 5);

    const targetScale = isSpeaking || alertSentinel ? 0.88 : 0.78;
    const s = g.scale.x + (targetScale - g.scale.x) * Math.min(1, delta * 5);
    g.scale.setScalar(s);

    // Subtle idle rotation; face slightly outward toward viewer when speaking
    const outAngle = facingY + Math.PI * 0.18;
    const targetRot = isSpeaking ? outAngle : facingY + Math.sin(t * 0.45 + facingY) * 0.06;
    g.rotation.y += (targetRot - g.rotation.y) * Math.min(1, delta * 3.5);

    if (relicRef.current) {
      relicRef.current.position.y = Math.sin(t * 2.4 + facingY) * 0.09;
      relicRef.current.rotation.y = t * (isSpeaking ? 1.8 : 0.65);
    }
    if (haloRef.current) {
      haloRef.current.rotation.y = -t * (isSpeaking ? 1.2 : 0.35);
    }
    if (lightRef.current) {
      const targetInt = alertSentinel ? 18 : isSpeaking ? 14 : 3.5;
      lightRef.current.intensity += (targetInt - lightRef.current.intensity) * Math.min(1, delta * 5);
    }
  });

  const color = isBlocked && agent === "SENTINEL" ? 0xff2238 : AGENT_COLORS[agent];

  return (
    <group
      ref={groupRef}
      position={position}
      rotation={[0, facingY, 0]}
      scale={0.78}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <primitive object={model} />
      <pointLight ref={lightRef} position={[0, 2.4, 0.9]} color={color} intensity={3.5} distance={9} decay={2} />
    </group>
  );
}

function TribunalMonument({
  active,
  shieldMode,
  activeAgent,
  lastDecision,
  onSelect,
}: {
  active: boolean;
  shieldMode: ShieldMode;
  activeAgent: AgentId | null;
  lastDecision: string | null;
  onSelect: () => void;
}) {
  const model = useConfiguredClone("/models/tribunal_monolith.glb");
  const coreRef = useRef<THREE.Object3D | null>(null);
  const beamRef = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    coreRef.current = model.getObjectByName("Tribunal_Core") ?? null;
  }, [model]);

  const coreTint = useMemo(() => {
    if (shieldMode === "blocked") return new THREE.Color(0xff2238);
    if (shieldMode === "paused") return new THREE.Color(0xff6b35);
    if (shieldMode === "approval") return new THREE.Color(0xffb454);
    if (shieldMode === "allowed") return new THREE.Color(0x43e0cf);
    return new THREE.Color(0x9edcff);
  }, [shieldMode]);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    if (coreRef.current) {
      coreRef.current.rotation.y = t * (shieldMode === "scanning" ? 1.8 : 0.42);
      coreRef.current.position.y = Math.sin(t * 1.4) * 0.25;
      coreRef.current.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const mat = (c as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (mat && "emissive" in mat) {
            mat.emissive.lerp(coreTint, Math.min(1, delta * 4));
            mat.emissiveIntensity = shieldMode === "blocked" ? 2.4 + Math.sin(t * 8) * 0.8 : active ? 1.4 : 0.7;
          }
        }
      });
    }
    if (beamRef.current) {
      const m = beamRef.current.material as THREE.MeshBasicMaterial;
      m.color.lerp(coreTint, Math.min(1, delta * 4));
      m.opacity = shieldMode === "blocked" ? 0.20 + Math.sin(t * 7) * 0.06 : active ? 0.14 : 0.06;
    }
  });

  const isBlocked = shieldMode === "blocked" || lastDecision === "BLOCKED";

  return (
    <group>
      <group
        position={[0, 0, -6]}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onSelect();
        }}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = "auto";
        }}
      >
        <primitive object={model} />
        <mesh ref={beamRef} position={[0, 22, 0]}>
          <cylinderGeometry args={[0.28, 0.92, 22, 16, 1, true]} />
          <meshBasicMaterial color={0x9edcff} transparent opacity={0.08} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
        <pointLight position={[0, 10, 0]} color={coreTint} intensity={shieldMode === "blocked" ? 28 : 14} distance={28} decay={2} />
        {hover && !active && (
          <Html position={[0, 14.5, 0]} center distanceFactor={36}>
            <div className="world-label">THE TRIBUNAL</div>
          </Html>
        )}
      </group>

      {/* All 5 bespoke Blender Yeti Council Guardians standing on their Tribunal pedestals! */}
      {YETI_COUNCIL_SLOTS.map((slot) => (
        <BlenderYeti
          key={slot.agent}
          agent={slot.agent}
          position={slot.position}
          facingY={slot.facingY}
          isSpeaking={activeAgent === slot.agent}
          isBlocked={isBlocked}
          onClick={onSelect}
        />
      ))}

      {/* Custom GLSL Hexagonal Fresnel Security Shield Dome driven by REAL verdict */}
      <ShieldDome mode={shieldMode} position={[0, 2.8, -6]} radius={9.4} />
    </group>
  );
}

function DistrictMonument({
  d,
  active,
  onSelect,
}: {
  d: DistrictDef;
  active: boolean;
  onSelect: () => void;
}) {
  const model = useConfiguredClone(d.model);
  const [hover, setHover] = useState(false);
  const groupRef = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    const s = hover ? 1.03 : active ? 1.015 : 1.0;
    groupRef.current.scale.lerp(new THREE.Vector3(s, s, s), Math.min(1, delta * 8));
  });

  return (
    <group
      ref={groupRef}
      position={d.position}
      rotation={[0, d.rotationY ?? 0, 0]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect();
      }}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "auto";
      }}
    >
      <primitive object={model} />
      <pointLight position={[0, 5.2, 1.5]} color={d.color} intensity={active ? 18 : 7} distance={20} decay={2} />
      {hover && !active && (
        <Html position={[0, 9.2, 0]} center distanceFactor={36}>
          <div className="world-label">{d.label}</div>
        </Html>
      )}
    </group>
  );
}

function CitadelGate({ active, onSelect }: { active: boolean; onSelect: () => void }) {
  const model = useConfiguredClone("/models/citadel_gate.glb");
  return (
    <group
      position={[0, 0, 44]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <primitive object={model} />
      <pointLight position={[0, 14, -4]} color={0x8ad0ff} intensity={active ? 22 : 12} distance={30} decay={2} />
    </group>
  );
}

function OuterWalls() {
  const gltf = useGLTF("/models/citadel_wall_segment.glb");
  const placements = useMemo(() => {
    const out: { pos: [number, number, number]; rotY: number }[] = [];
    const r = 56;
    const segments = 22;
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r + 8;
      // Leave clean opening around The Gate at +Z (angle PI/2)
      if (Math.abs(Math.atan2(x, z - 8)) < 0.24) continue;
      out.push({ pos: [x, 0, z], rotY: -a + Math.PI / 2 });
    }
    return out;
  }, []);

  return (
    <group>
      {placements.map((p, i) => (
        <primitive key={i} object={clone(gltf.scene)} position={p.pos} rotation={[0, p.rotY, 0]} />
      ))}
    </group>
  );
}

function MountainRing() {
  const peakGltf = useGLTF("/models/alpine_peak.glb");
  const iceGltf = useGLTF("/models/ice_crystal_cluster.glb");

  const peaks = useMemo(
    () => [
      { pos: [-82, -2, -55] as [number, number, number], s: 1.9, r: 0.4 },
      { pos: [-26, -2, -88] as [number, number, number], s: 2.35, r: 1.2 },
      { pos: [38, -2, -84] as [number, number, number], s: 2.05, r: 2.1 },
      { pos: [88, -2, -46] as [number, number, number], s: 1.85, r: 0.9 },
      { pos: [-96, -2, 20] as [number, number, number], s: 1.7, r: 3.1 },
      { pos: [98, -2, 22] as [number, number, number], s: 1.65, r: 4.0 },
      { pos: [-68, -2, 76] as [number, number, number], s: 1.45, r: 1.9 },
      { pos: [70, -2, 78] as [number, number, number], s: 1.5, r: 2.8 },
    ],
    [],
  );

  const crystals = useMemo(
    () => [
      { pos: [-13.5, 0, -14] as [number, number, number], s: 1.15, r: 0.4 },
      { pos: [14.5, 0, -13] as [number, number, number], s: 1.25, r: 2.0 },
      { pos: [-35, 0, 18] as [number, number, number], s: 1.4, r: 1.1 },
      { pos: [36, 0, -2] as [number, number, number], s: 1.35, r: 3.2 },
      { pos: [-28, 0, 38] as [number, number, number], s: 1.0, r: 0.8 },
      { pos: [28, 0, 38] as [number, number, number], s: 1.05, r: 2.5 },
      { pos: [-14, 0, 44] as [number, number, number], s: 0.95, r: 1.7 },
      { pos: [14, 0, 44] as [number, number, number], s: 0.9, r: 3.8 },
    ],
    [],
  );

  return (
    <group>
      {peaks.map((p, i) => (
        <primitive key={`pk-${i}`} object={clone(peakGltf.scene)} position={p.pos} scale={[p.s*.32,p.s*.56,p.s*.32]} rotation={[0, p.r, 0]} />
      ))}
      {crystals.map((c, i) => (
        <primitive key={`cr-${i}`} object={clone(iceGltf.scene)} position={c.pos} scale={c.s} rotation={[0, c.r, 0]} />
      ))}
    </group>
  );
}

export function CitadelScene({ active, onSelect, activeAgent = null, shieldMode, tribunalStage, lastDecision, paused }: Props) {
  const blocked = shieldMode === "blocked" || lastDecision === "BLOCKED";
  const allowed = lastDecision === "ALLOWED" || lastDecision === "NEEDS_HUMAN_APPROVAL";
  const scanning = tribunalStage !== "idle" && tribunalStage !== "verdict";

  return (
    <group>
      <MountainRing />
      <OuterWalls />
      <CitadelGate active={active === "gate"} onSelect={() => onSelect("gate")} />
      <TribunalMonument
        active={active === "tribunal"}
        shieldMode={shieldMode}
        activeAgent={activeAgent}
        lastDecision={lastDecision}
        onSelect={() => onSelect("tribunal")}
      />
      {DISTRICTS.filter((d) => d.id !== "tribunal").map((d) => (
        <DistrictMonument key={d.id} d={d} active={active === d.id} onSelect={() => onSelect(d.id)} />
      ))}

      {/* State-driven energy conduits linking the Tribunal monolith to every district! */}
      <EnergyConduit from={[0, 0.3, 40]} to={[0, 0.3, 4]} color={0x8fd0f0} active={!paused} flowSpeed={1.0} />
      <EnergyConduit from={[-18, 0.3, 6]} to={[-8, 0.3, -2]} color={0x8fd0f0} active={active === "treasury" || scanning} flowSpeed={1.2} />
      <EnergyConduit from={[8, 0.3, -2]} to={[18, 0.3, 6]} color={0xff3b4d} active={active === "redteam" || blocked} blocked={blocked} flowSpeed={1.6} />
      <EnergyConduit from={[-5, 0.3, 2]} to={[-14, 0.3, 23]} color={0xffb454} active={active === "archive" || tribunalStage === "archivist" || tribunalStage === "verdict"} flowSpeed={1.1} />
      <EnergyConduit from={[5, 0.3, 2]} to={[14, 0.3, 23]} color={0x43e0cf} active={active === "execution" || allowed} blocked={blocked} flowSpeed={allowed ? 1.8 : 0.9} />
    </group>
  );
}
