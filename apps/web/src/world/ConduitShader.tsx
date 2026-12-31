import { useEffect, useMemo, useRef } from "react";
import type { Flow } from "./reviewSignals";
import { useSceneFrame } from "./SceneTime";
import * as THREE from "three";

/**
 * Glowing energy conduit running along the Citadel courtyard stone floor
 * between two district nodes. Pulses flow directionally and interrupt
 * visually in crimson when blocked.
 */
export function EnergyConduit({
  from,
  to,
  color = 0x8fb4c9,
  active = false,
  flow = "rest",
}: {
  from: [number, number, number];
  to: [number, number, number];
  color?: number;
  active?: boolean;
  flow?: Flow;
}) {
  const blocked=flow==="stopped";
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const geo = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 0.14;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    return new THREE.TubeGeometry(curve, 36, active ? 0.14 : 0.085, 8, false);
  }, [from, to, active]);

  useEffect(()=>()=>geo.dispose(),[geo]);
  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uActive: { value: active ? 1 : .25 },
      uBlocked: { value: blocked ? 1 : 0 },
      uSpeed: { value: 0 },
    }),
    [],
  );

  const target = useMemo(() => new THREE.Color(blocked ? 0xf46b5b :
    flow==="recorded"?0x4aeedb:flow==="waiting"?0xffb34d:flow==="working"?0xb9eaff:color), [blocked, flow, color]);
  useSceneFrame((time, delta, motion) => {
    if (!matRef.current) return;
    matRef.current.uniforms.uTime!.value = time;
    (matRef.current.uniforms.uColor!.value as THREE.Color).lerp(target, motion ? Math.min(1, delta * 5) : 1);
    matRef.current.uniforms.uActive!.value = flow!=="rest" ? 1.0 : active ? .48 : .18;
    matRef.current.uniforms.uBlocked!.value = blocked ? 1.0 : 0.0;
    matRef.current.uniforms.uSpeed!.value = flow==="working"?1:0;
  });

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    uniform float uActive;
    uniform float uBlocked;
    uniform float uSpeed;
    varying vec2 vUv;

    void main() {
      float pulse = mix(0.43, pow(0.5 + 0.5 * sin(vUv.x * 16.0 - uTime * 3.8), 4.0), uSpeed);
      // When blocked, fracture the beam halfway along its path!
      float cutoff = mix(1.0, 1.0 - smoothstep(0.44, 0.52, vUv.x), uBlocked);
      float intensity = (0.35 + pulse * 1.45) * uActive * cutoff;
      if (uBlocked > 0.5 && abs(vUv.x - 0.48) < 0.05) {
        intensity += 1.2;
      }
      vec3 col = uColor * intensity;
      gl_FragColor = vec4(col, clamp(intensity * 0.85, 0.08, 0.96));
    }
  `;

  return (
    <mesh geometry={geo} renderOrder={4}>
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </mesh>
  );
}
