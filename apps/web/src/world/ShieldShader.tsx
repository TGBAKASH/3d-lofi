import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export type ShieldMode = "idle" | "scanning" | "blocked" | "approval" | "allowed" | "paused";

/**
 * Custom GLSL Hexagonal Fresnel Security Shield Dome over the central Tribunal.
 * Driven purely by real firewall/vault state:
 *   - blocked / paused: opaque-rimmed fractured crimson/amber barrier
 *   - scanning: crisp ice-blue scan wave sweeping vertically during live simulation
 *   - allowed: soft retreating teal pulse
 */
export function ShieldDome({
  mode,
  position = [0, 2.8, -6],
  radius = 9.2,
}: {
  mode: ShieldMode;
  position?: [number, number, number];
  radius?: number;
}) {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const targetColor = useMemo(() => {
    if (mode === "blocked") return new THREE.Color(0xff2d44);
    if (mode === "paused") return new THREE.Color(0xff6b35);
    if (mode === "approval") return new THREE.Color(0xffb454);
    if (mode === "allowed") return new THREE.Color(0x43e0cf);
    if (mode === "scanning") return new THREE.Color(0x88cfff);
    return new THREE.Color(0x6fa8c8);
  }, [mode]);

  const targetOpacity =
    mode === "blocked" ? 0.85 : mode === "paused" ? 0.72 : mode === "scanning" ? 0.5 : mode === "approval" ? 0.42 : mode === "allowed" ? 0.28 : 0.0;

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x6fa8c8) },
      uOpacity: { value: 0.0 },
      uPulseSpeed: { value: 2.0 },
      uCrack: { value: 0.0 },
    }),
    [],
  );

  useFrame(({ clock }, delta) => {
    if (!matRef.current) return;
    const t = clock.getElapsedTime();
    const k = Math.min(1, delta * 4.5);
    matRef.current.uniforms.uTime!.value = t;
    (matRef.current.uniforms.uColor!.value as THREE.Color).lerp(targetColor, k);
    const curOp = matRef.current.uniforms.uOpacity!.value as number;
    matRef.current.uniforms.uOpacity!.value = curOp + (targetOpacity - curOp) * k;
    matRef.current.uniforms.uPulseSpeed!.value = mode === "blocked" || mode === "scanning" ? 5.2 : 1.6;
    const crackT = mode === "blocked" ? 1.0 : 0.0;
    const curC = matRef.current.uniforms.uCrack!.value as number;
    matRef.current.uniforms.uCrack!.value = curC + (crackT - curC) * k;
  });

  const vertexShader = /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vViewPos;
    varying vec3 vLocalPos;
    void main() {
      vLocalPos = position;
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vViewPos = -mvPos.xyz;
      vNormal = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uPulseSpeed;
    uniform float uCrack;
    varying vec3 vNormal;
    varying vec3 vViewPos;
    varying vec3 vLocalPos;

    float hexGrid(vec2 p) {
      vec2 q = vec2(p.x * 1.1547, p.y + p.x * 0.57735);
      vec2 pi = floor(q);
      vec2 pf = fract(q);
      float v = mod(pi.x + pi.y, 3.0);
      float ca = step(1.0, v);
      float cb = step(2.0, v);
      vec2 ma = step(pf.xy, pf.yx);
      float e = dot(ma, 1.0 - pf.yx + ca * (pf.x + pf.y - 1.0) + cb * (pf.yx - 2.0 * pf.xy));
      return smoothstep(0.08, 0.0, e);
    }

    void main() {
      if (uOpacity < 0.01) discard;
      vec3 N = normalize(vNormal);
      vec3 V = normalize(vViewPos);
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.35);

      float hNorm = clamp((vLocalPos.y + 1.0) / 10.5, 0.0, 1.0);
      float scan = smoothstep(0.14, 0.0, abs(fract(hNorm - uTime * 0.22 * uPulseSpeed * 0.35) - 0.5));
      float hex = hexGrid(vec2(atan(vLocalPos.z, vLocalPos.x) * 6.0, vLocalPos.y * 0.95));

      // Diagonal fracture pulse when blocked
      float crack = uCrack * smoothstep(0.06, 0.0, abs(sin(vLocalPos.x * 1.9 + vLocalPos.y * 1.4 - uTime * 2.5))) * 0.9;
      float alpha = (fresnel * 0.85 + hex * 0.36 + scan * 0.42 + crack * 0.65) * uOpacity;
      alpha *= smoothstep(-0.3, 1.1, vLocalPos.y);

      vec3 col = uColor * (1.2 + scan * 0.9 + hex * 0.5 + crack * 1.2);
      gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
    }
  `;

  return (
    <mesh position={position} renderOrder={8}>
      <sphereGeometry args={[radius, 48, 32, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        blending={THREE.AdditiveBlending}
      />
    </mesh>
  );
}
