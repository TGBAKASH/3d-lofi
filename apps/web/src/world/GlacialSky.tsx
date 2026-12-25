import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

/**
 * Cold Arctic twilight sky dome with subtle shimmering aurora borealis curtains.
 * Keeps the Glacial Noir mood disciplined — deep slate-navy zenith, frosty horizon,
 * restrained pale cyan/teal aurora ribbons.
 */
export function GlacialSky({ alert = false }: { alert?: boolean }) {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAlert: { value: 0 },
    }),
    [],
  );

  useFrame(({ clock }, delta) => {
    if (!matRef.current) return;
    matRef.current.uniforms.uTime!.value = clock.getElapsedTime();
    const target = alert ? 1 : 0;
    const cur = matRef.current.uniforms.uAlert!.value as number;
    matRef.current.uniforms.uAlert!.value = cur + (target - cur) * Math.min(1, delta * 3.0);
  });

  const vertexShader = /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uAlert;
    varying vec3 vDir;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);

      vec3 zenith = mix(vec3(0.018, 0.030, 0.052), vec3(0.065, 0.018, 0.028), uAlert);
      vec3 horizon = mix(vec3(0.070, 0.118, 0.165), vec3(0.145, 0.042, 0.056), uAlert);
      vec3 col = mix(horizon, zenith, smoothstep(0.45, 0.92, h));

      // Subtle moon/glacial atmospheric glow off-axis
      vec3 moonDir = normalize(vec3(0.38, 0.30, -0.87));
      float moonGlow = pow(max(dot(d, moonDir), 0.0), 10.0) * 0.24;
      float moonDisc = smoothstep(0.9990, 0.9995, dot(d, moonDir));
      col += mix(vec3(0.45, 0.68, 0.88), vec3(0.85, 0.45, 0.50), uAlert) * moonGlow;
      col += vec3(0.86, 0.94, 1.0) * moonDisc * 1.1;

      // Restrained Aurora Borealis curtains above horizon
      if (d.y > 0.04) {
        vec2 uv = d.xz / (d.y + 0.28);
        float ribbon1 = noise(vec2(uv.x * 0.9 + uTime * 0.03, uv.y * 0.6 - uTime * 0.015));
        float ribbon2 = noise(vec2(uv.x * 1.6 - uTime * 0.022, uv.y * 1.1 + 4.2));
        float band = exp(-pow((d.y - 0.34 - ribbon1 * 0.14) * 5.2, 2.0));
        float curtain = smoothstep(0.36, 0.82, ribbon1 * 0.6 + ribbon2 * 0.4) * band;
        vec3 auroraCol = mix(vec3(0.14, 0.62, 0.68), vec3(0.42, 0.78, 0.94), ribbon2);
        auroraCol = mix(auroraCol, vec3(0.75, 0.18, 0.26), uAlert * 0.8);
        col += auroraCol * curtain * 0.28;
      }

      // Crisp subtle starfield
      if (d.y > 0.06) {
        vec2 sg = floor(d.xz / (d.y + 0.15) * 140.0);
        float st = hash(sg);
        if (st > 0.996) {
          float twinkle = 0.6 + 0.4 * sin(uTime * 1.8 + st * 900.0);
          col += vec3(0.78, 0.88, 1.0) * twinkle * smoothstep(0.06, 0.32, d.y) * 0.65;
        }
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  return (
    <mesh scale={[-1, 1, 1]}>
      <sphereGeometry args={[240, 48, 28]} />
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        side={THREE.BackSide}
        depthWrite={false}
      />
    </mesh>
  );
}
