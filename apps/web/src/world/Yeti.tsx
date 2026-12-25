import { useRef, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export type YetiAgentId = "GLACIER" | "SENTINEL" | "ROUTER" | "ARCHIVIST" | "RIPPLE";

interface YetiProps {
  agent: YetiAgentId;
  position?: [number, number, number];
  rotation?: number;
  scale?: number;
  active?: boolean;
  alert?: "none" | "warning" | "blocked";
}

const LOOK: Record<YetiAgentId, { body: number; glow: number; accent: number; eye: number }> = {
  GLACIER: { body: 0xd8e6f0, glow: 0x9cc9e6, accent: 0x3d6f96, eye: 0xbfe9ff },
  SENTINEL: { body: 0x22282e, glow: 0xff3b4d, accent: 0x171b20, eye: 0xff5566 },
  ROUTER: { body: 0x9aa2a8, glow: 0xffb454, accent: 0x4b535a, eye: 0xffcf80 },
  ARCHIVIST: { body: 0xd8c9a8, glow: 0xffe6b0, accent: 0x6b5a3c, eye: 0xfff0c8 },
  RIPPLE: { body: 0x7fd9cd, glow: 0x43e0cf, accent: 0x1f6e66, eye: 0xc8fff8 },
};

/**
 * A stylized Yeti built from primitives: chunky torso, horned head, heavy
 * arms, ice-crystal back spikes, and a per-agent lantern. The design reads
 * clearly from a distance and carries each agent's colour identity.
 */
export function Yeti({ agent, position = [0, 0, 0], rotation = 0, scale = 1, active = false, alert = "none" }: YetiProps) {
  const look = LOOK[agent];
  const group = useRef<THREE.Group>(null);
  const lantern = useRef<THREE.Mesh>(null);
  const eyeMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: alert === "blocked" ? 0xff2233 : alert === "warning" ? 0xffb454 : look.eye,
        emissive: alert === "blocked" ? 0xff2233 : alert === "warning" ? 0xffb454 : look.eye,
        emissiveIntensity: alert === "none" ? 1.4 : 3.0,
        roughness: 0.3,
      }),
    [alert, look.eye],
  );
  const bodyMat = useMemo(() => new THREE.MeshStandardMaterial({ color: look.body, roughness: 0.82, metalness: 0.12 }), [look.body]);
  const accentMat = useMemo(() => new THREE.MeshStandardMaterial({ color: look.accent, roughness: 0.45, metalness: 0.55 }), [look.accent]);
  const glowMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: look.glow,
        emissive: look.glow,
        emissiveIntensity: alert === "blocked" ? 3.2 : 1.6,
        roughness: 0.25,
        transparent: true,
        opacity: 0.92,
      }),
    [look.glow, alert],
  );

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (group.current) {
      group.current.position.y = position[1] + Math.sin(t * 1.1 + position[0] * 0.4) * (active ? 0.09 : 0.04);
      group.current.rotation.y = rotation + Math.sin(t * 0.35) * (active ? 0.22 : 0.08);
    }
    if (lantern.current) {
      lantern.current.rotation.y = t * 1.4;
      (lantern.current.material as THREE.MeshStandardMaterial).emissiveIntensity =
        (alert === "blocked" ? 3.5 : 1.4) + Math.sin(t * 3.1) * 0.5;
    }
  });

  const s = scale;
  return (
    <group ref={group} position={position} scale={s}>
      {/* legs */}
      <mesh position={[-0.55, 0.55, 0]} material={bodyMat} castShadow>
        <capsuleGeometry args={[0.42, 0.5, 6, 10]} />
      </mesh>
      <mesh position={[0.55, 0.55, 0]} material={bodyMat} castShadow>
        <capsuleGeometry args={[0.42, 0.5, 6, 10]} />
      </mesh>
      {/* torso */}
      <mesh position={[0, 1.75, 0]} material={bodyMat} castShadow>
        <capsuleGeometry args={[0.95, 1.0, 8, 16]} />
      </mesh>
      {/* chest plate / ice crystal */}
      <mesh position={[0, 1.95, 0.78]} material={glowMat}>
        <octahedronGeometry args={[0.42, 0]} />
      </mesh>
      {/* shoulders */}
      <mesh position={[-1.15, 2.25, 0]} material={bodyMat} castShadow>
        <sphereGeometry args={[0.55, 14, 12]} />
      </mesh>
      <mesh position={[1.15, 2.25, 0]} material={bodyMat} castShadow>
        <sphereGeometry args={[0.55, 14, 12]} />
      </mesh>
      {/* arms */}
      <mesh position={[-1.35, 1.5, 0.15]} rotation={[0, 0, 0.28]} material={bodyMat} castShadow>
        <capsuleGeometry args={[0.34, 1.2, 6, 10]} />
      </mesh>
      <mesh position={[1.35, 1.5, 0.15]} rotation={[0, 0, -0.28]} material={bodyMat} castShadow>
        <capsuleGeometry args={[0.34, 1.2, 6, 10]} />
      </mesh>
      {/* head */}
      <mesh position={[0, 3.3, 0.05]} material={bodyMat} castShadow>
        <icosahedronGeometry args={[0.82, 2]} />
      </mesh>
      {/* brow */}
      <mesh position={[0, 3.55, 0.62]} rotation={[0.18, 0, 0]} material={accentMat}>
        <boxGeometry args={[1.1, 0.16, 0.28]} />
      </mesh>
      {/* eyes */}
      <mesh position={[-0.3, 3.35, 0.66]} material={eyeMat}>
        <sphereGeometry args={[0.11, 10, 10]} />
      </mesh>
      <mesh position={[0.3, 3.35, 0.66]} material={eyeMat}>
        <sphereGeometry args={[0.11, 10, 10]} />
      </mesh>
      {/* jaws / tusks */}
      <mesh position={[-0.34, 3.03, 0.62]} rotation={[0, 0, -0.2]} material={glowMat}>
        <coneGeometry args={[0.1, 0.3, 6]} />
      </mesh>
      <mesh position={[0.34, 3.03, 0.62]} rotation={[0, 0, 0.2]} material={glowMat}>
        <coneGeometry args={[0.1, 0.3, 6]} />
      </mesh>
      {/* horns */}
      <mesh position={[-0.72, 3.85, 0]} rotation={[0, 0, 0.5]} material={accentMat}>
        <coneGeometry args={[0.16, 0.75, 7]} />
      </mesh>
      <mesh position={[0.72, 3.85, 0]} rotation={[0, 0, -0.5]} material={accentMat}>
        <coneGeometry args={[0.16, 0.75, 7]} />
      </mesh>
      {/* crystalline spines along the back */}
      {[2.5, 2.0, 1.5].map((y, i) => (
        <mesh key={i} position={[0, y, -0.92]} rotation={[-0.55, 0, 0]} material={glowMat}>
          <coneGeometry args={[0.22 - i * 0.04, 0.8 - i * 0.1, 5]} />
        </mesh>
      ))}
      {/* floating lantern */}
      <mesh ref={lantern} position={[1.75, 2.9, 0.4]} material={glowMat}>
        <octahedronGeometry args={[0.26, 0]} />
      </mesh>
      <pointLight
        position={[0, 3.0, 0.8]}
        color={alert === "blocked" ? 0xff3b4d : look.glow}
        intensity={active ? 10 : 4}
        distance={10}
        decay={2}
      />
    </group>
  );
}
