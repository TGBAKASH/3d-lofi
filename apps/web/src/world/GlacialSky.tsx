import { useMemo, useRef } from "react";
import { useSceneFrame } from "./SceneTime";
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

  useSceneFrame((time, delta, motion) => {
    if (!matRef.current) return;
    matRef.current.uniforms.uTime!.value = time;
    const target = alert ? 1 : 0;
    const cur = matRef.current.uniforms.uAlert!.value as number;
    matRef.current.uniforms.uAlert!.value = motion ? cur + (target - cur) * Math.min(1, delta * 3) : target;
  });

  const vertexShader = /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
      gl_Position.z = gl_Position.w;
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
      vec3 zenith = mix(vec3(.014,.043,.111),vec3(.098,.032,.086),uAlert);
      vec3 horizon = mix(vec3(.41,.56,.68),vec3(.64,.37,.35),uAlert);
      vec3 col = mix(horizon,zenith,smoothstep(-.10,.36,d.y));
      vec3 moonDir = normalize(vec3(.196,.199,-.97));
      float radius = length(d-moonDir);
      float halo = .22*exp(-radius*7.4) + .19*exp(-radius*24.);
      col += mix(vec3(.55,.74,1.), vec3(.94,.52,.48), uAlert)*halo;

      // Restrained Aurora Borealis curtains above horizon
      if (d.y > 0.04) {
        float azimuth = atan(d.x,-d.z);
        float wave = sin(azimuth*7.+uTime*.088)*.041 + sin(azimuth*15.-uTime*.046)*.018;
        float base = .192 + wave + .032*noise(vec2(azimuth*12.,uTime*.03));
        float strands = noise(vec2(azimuth*95.+uTime*.14,d.y*4.));
        float width = .037+.088*strands;
        float curtain = smoothstep(-.027,.009,d.y-base)*(1.-smoothstep(.0,width,d.y-base));
        float secondary = exp(-abs(d.y-base-.057)*43.);
        vec3 light = mix(vec3(.09,.64,.55),vec3(.36,.53,.88),smoothstep(base,base+.076,d.y));
        col += mix(light,vec3(.81,.20,.32),uAlert*.64)*(.33*curtain+.09*secondary)*(.48+.52*strands);

        // One analytic point in a few angular cells. A round footprint and
        // derivative-based feathering keep the stars sharp at small sizes.
        vec2 cell = vec2(azimuth,asin(clamp(d.y,-1.,1.))) * 85.;
        float random = hash(floor(cell));
        vec2 offset = fract(vec2(random*53.,random*731.))*.74+.13;
        float size = .04+.068*fract(random*471.);
        float aa = min(.105,.55*fwidth(cell.x));
        float star = 1.-smoothstep(size-aa,size+aa,length(fract(cell)-offset));
        float flicker = .82+.18*sin(uTime*.91+random*72.);
        col += vec3(.83,.9,1.) * step(.91,random)*star*flicker*smoothstep(.084,.27,d.y);
      }
      if(radius<.039){
        vec2 p = (d.xy-moonDir.xy)/.035;
        float maria = noise(p*3.5)+.44*noise(p*8.7)+.17*noise(p*23.);
        float terrain = smoothstep(.42,.99,maria);
        float rim = smoothstep(.7,1.,radius/.035);
        vec3 moon = mix(vec3(.99,.975,.91),vec3(.77,.827,.887),terrain*.67+rim*.25);
        col = mix(col,moon,1.-smoothstep(.034,.036,radius));
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  return (
    <mesh frustumCulled={false} renderOrder={100}>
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
