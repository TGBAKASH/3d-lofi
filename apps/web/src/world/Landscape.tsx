import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useSceneFrame } from "./SceneTime";
import { frostFinish } from "./alpineMaterials";

/** A small local high dynamic range studio map for the snow, bronze and ice.
 * The horizon is cool, with a broad warm softbox on the sun-facing side. */
function reflectionMap() {
  const w = 128, h = 64;
  const pixels = new Uint16Array(w*h*4);
  for (let j = 0; j < h; ++j) {
    const v = ((j+.5)/h - .5) * Math.PI;
    for (let i = 0; i < w; ++i) {
      const u = ((i+.5)/w - .5) * Math.PI*2;
      const sky = Math.max(0, Math.sin(v));
      const mist = Math.exp(-Math.pow((v-.06)*4.5, 2));
      const key = 4.3 * Math.exp(-Math.pow((u-.8)*2.9,2) - Math.pow((v-.72)*4.3,2));
      const rim = 2.2 * Math.exp(-Math.pow((u+2.4)*3.9,2) - Math.pow((v-.45)*4.3,2));
      const light = [
        .08 + sky*.64 + mist*.51 + key + rim*.36,
        .12 + sky*.84 + mist*.71 + key*.9 + rim*.8,
        .18 + sky + mist*.92 + key*.72 + rim,
      ];
      const base = (j*w+i)*4;
      for (let k = 0; k < 3; ++k) pixels[base+k] = THREE.DataUtils.toHalfFloat(light[k]!);
      pixels[base+3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const env = new THREE.DataTexture(pixels,w,h,THREE.RGBAFormat,THREE.HalfFloatType);
  env.mapping = THREE.EquirectangularReflectionMapping;
  env.needsUpdate = true;
  return env;
}

export function Lighting({view,portrait}:{view:string;portrait:boolean}) {
  const { gl, invalidate } = useThree();
  const last=useRef(0);
  const flying=useRef(false);
  useEffect(() => { gl.shadowMap.needsUpdate = true; invalidate(); }, [gl,invalidate,view]);
  // Doors, models and fittings are static between district visits. Refresh
  // the expensive shadow pass at arrival, then at a modest cadence while
  // inspecting an articulated guardian. Paused maps never poll for updates.
  useSceneFrame((time,_,motion)=>{
    const moving=gl.domElement.hasAttribute("data-camera-moving");
    const interval=gl.domElement.dataset.quality==="economy"?.75:.145;
    if((flying.current && !moving) || (portrait && motion && !moving && time-last.current>interval)){
      gl.shadowMap.needsUpdate=true;
      last.current=time;
    }
    flying.current=moving;
  });
  const env = useMemo(reflectionMap, []);
  useEffect(() => () => env.dispose(), [env]);
  return <>
    <primitive object={env} attach="environment"/>
    <hemisphereLight args={[0xb6ddff, 0x26394e, .64]}/>
    <directionalLight position={[38, 44, 27]} color="#ffddbb" intensity={1.94}
      castShadow shadow-mapSize={[1536,1536]} shadow-camera-left={-59} shadow-camera-right={59}
      shadow-camera-top={58} shadow-camera-bottom={-58} shadow-camera-near={.1} shadow-camera-far={159}
      shadow-bias={-.00035} shadow-normalBias={.046}/>
    <directionalLight position={[-25, 19, -34]} intensity={2.35} color="#79b8ff"/>
  </>;
}

export function Courtyard({ textures }: { textures: THREE.Texture[] }) {
  const tiles = useMemo(() => textures.map((texture,i) => {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    if (i%3 === 0) texture.colorSpace = THREE.SRGBColorSpace;
    texture.repeat.setScalar(i < 3 ? 13 : 27);
    texture.anisotropy = 4;
    return texture;
  }), [textures]);
  const [albedo, rough, normal, snow, frost, depth] = tiles;
  const powder=useMemo(()=>{
    const material=new THREE.MeshStandardMaterial({map:snow,roughnessMap:frost,normalMap:depth,color:0x90afc8});
    frostFinish(material);
    return material;
  },[snow,frost,depth]);
  useEffect(()=>()=>powder.dispose(),[powder]);
  return <group>
    <mesh position={[0, -.02, 8]} scale={[1,.84,1]} rotation={[-Math.PI/2,0,0]} receiveShadow>
      <circleGeometry args={[51,96]}/>
      <meshStandardMaterial map={albedo} roughnessMap={rough} normalMap={normal} normalScale={[.76,.76]}
        roughness={.85} metalness={.12} color="#a2b6c7"/>
    </mesh>
    <mesh position={[0,-.36,8]} rotation={[-Math.PI/2,0,0]} receiveShadow material={powder}>
      <circleGeometry args={[462,96]}/>
    </mesh>
    <mesh position={[0,-.19,57]} receiveShadow>
      <boxGeometry args={[10.8,.36,22]}/><meshStandardMaterial color="#233b52" map={albedo} roughness={.82}/>
    </mesh>
    {[-1,1].map(s => <group key={s} position={[s*5.4,0,57]}>
      <mesh castShadow><boxGeometry args={[.64,.96,22]}/><meshStandardMaterial color="#405466" roughness={.62} map={albedo}/></mesh>
      <mesh position={[0,.5,0]}><boxGeometry args={[.095,.04,22]}/><meshBasicMaterial color="#c5dded"/></mesh>
    </group>)}
  </group>;
}

/** Seeded, wind-driven flakes. Positions remain in a static buffer. */
export function Snow() {
  const count=useThree(s=>s.size.height<260?560:s.size.width<520?990:1850);
  const ref = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ uTime: { value:0 } }), []);
  const particles = useMemo(() => {
    let s = 816;
    const random = () => (s = (s*16807) % 2147483647) / 2147483647;
    const data = new Float32Array(3*1850);
    for (let i=0; i<data.length; i+=3) {
      data[i] = (random()-.5)*138;
      data[i+1] = random()*57;
      data[i+2] = (random()-.5)*150 + 17;
    }
    return data;
  }, []);
  useSceneFrame(t => { if (ref.current) ref.current.uniforms.uTime!.value = t; });
  return <points frustumCulled={false}>
    <bufferGeometry drawRange={{start:0,count}}><bufferAttribute attach="attributes-position" args={[particles,3]}/></bufferGeometry>
    <shaderMaterial ref={ref} uniforms={uniforms} transparent depthWrite={false}
      vertexShader={`
        uniform float uTime;
        varying float fade;
        void main() {
          vec3 p = position;
          float s = fract(position.x * 17.1);
          p.y = mod(position.y - uTime*(.85+s), 57.);
          p.x += sin(uTime*.42 + p.z*1.2 + s) * 1.8 + sin(uTime*.28+p.y*.05)*3.4;
          p.z += sin(uTime*.21+position.y*.56+s)*1.3;
          vec4 mv = modelViewMatrix * vec4(p,1.);
          fade = smoothstep(.5,3.,p.y) * smoothstep(2.,8.,-mv.z) * (1. - smoothstep(48.,92.,-mv.z));
          gl_PointSize = clamp((60. + 51.*s) / max(1.,-mv.z), 1., 5.);
          gl_Position = projectionMatrix * mv;
        }
      `}
      fragmentShader={`
        varying float fade;
        void main() {
          float a = (1. - smoothstep(.05,.5,length(gl_PointCoord-.5))) * fade * .52;
          gl_FragColor = vec4(.9,.96,1.,a);
        }
      `}/>
  </points>;
}
