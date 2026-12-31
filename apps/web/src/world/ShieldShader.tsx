import { useMemo, useRef } from "react";
import { useSceneFrame } from "./SceneTime";
import * as THREE from "three";

export type ShieldMode = "idle" | "scanning" | "blocked" | "approval" | "allowed" | "paused";

/**
 * Custom GLSL Hexagonal Fresnel Security Shield Dome over the central Tribunal.
 * Driven purely by real firewall/vault state:
 *   - blocked / paused: opaque-rimmed fractured crimson/amber barrier
 *   - scanning: a moving band only during an observed, in-progress step
 *   - approval and allowed: stationary amber checkpoint or teal boundary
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
      uWorking: { value: 0.0 },
      uWaiting: { value: 0.0 },
      uCrack: { value: 0.0 },
    }),
    [],
  );

  useSceneFrame((t, delta, motion) => {
    if (!matRef.current) return;
    const k = motion ? Math.min(1, delta * 4.5) : 1;
    matRef.current.uniforms.uTime!.value = t;
    (matRef.current.uniforms.uColor!.value as THREE.Color).lerp(targetColor, k);
    const curOp = matRef.current.uniforms.uOpacity!.value as number;
    matRef.current.uniforms.uOpacity!.value = curOp + (targetOpacity - curOp) * k;
    matRef.current.uniforms.uWorking!.value = mode === "scanning" ? 1 : 0;
    matRef.current.uniforms.uWaiting!.value = mode === "approval" ? 1 : 0;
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
    uniform float uWorking;
    uniform float uWaiting;
    uniform float uCrack;
    varying vec3 vNormal;
    varying vec3 vViewPos;
    varying vec3 vLocalPos;

    float hexGrid(vec2 p) {
      vec2 period=vec2(1.,1.73205);
      vec2 a=mod(p,period)-.5*period;
      vec2 b=mod(p-.5*period,period)-.5*period;
      vec2 cell=abs(dot(a,a)<dot(b,b)?a:b);
      float edge=.5-max(dot(cell,vec2(.5,.866025)),cell.x);
      float aa=min(.087,max(.004,fwidth(edge)*.68));
      return 1.-smoothstep(.016-aa,.016+aa,edge);
    }

    void main() {
      if (uOpacity < 0.01) discard;
      vec3 N = normalize(vNormal);
      vec3 V = normalize(vViewPos);
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.35);

      float hNorm = clamp((vLocalPos.y + 1.0) / 10.5, 0.0, 1.0);
      float scan = uWorking*(1.-smoothstep(.0,.13,abs(fract(hNorm-uTime*.29)-.5)));
      float checkpoint=uWaiting*(1.-smoothstep(.008,.019,abs(abs(hNorm-.31)-.035)));
      float azimuth=atan(vLocalPos.z,vLocalPos.x);
      float hex=hexGrid(vec2(azimuth*32./6.2831853,vLocalPos.y*.72));
      hex*=1.-smoothstep(.77,.98,hNorm);

      // A locked, broken pattern is distinct from a running scan.
      float fracture=abs(sin(azimuth*10.+vLocalPos.y*1.7));
      float crack=uCrack*(1.-smoothstep(.05,.16,fracture))*hex;
      float alpha = (fresnel*.79+hex*.21+scan*.36+crack*.45+checkpoint*.68)*uOpacity;
      alpha *= smoothstep(-0.3, 1.1, vLocalPos.y);

      vec3 col = uColor * (1.2 + scan * .9 + hex * .5 + crack * 1.2 + checkpoint);
      gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
    }
  `;

  return (
    <mesh position={position} visible={mode !== "idle"} renderOrder={8} raycast={()=>{}}>
      <sphereGeometry args={[radius, 48, 32, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        transparent
        depthWrite={false}
        side={THREE.FrontSide}
        blending={THREE.AdditiveBlending}
      />
    </mesh>
  );
}
