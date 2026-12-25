import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { EffectComposer, Bloom, Vignette } from "@react-three/postprocessing";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { CitadelScene } from "./CitadelScene";
import { GlacialSky } from "./GlacialSky";
import { DISTRICT_CAMERA } from "./layout";
import type { ShieldMode } from "./ShieldShader";
import { useCitadel, type AgentId, type District } from "../lib/store";

interface Props {
  district: District;
  onSelect: (d: District) => void;
}

class CanvasErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  state = { hasError: false, message: "" };
  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "#8fa6b8", padding: 32, textAlign: "center" }}>
          <div>
            <div style={{ fontFamily: "var(--serif)", fontSize: 18, color: "#bfe3f2", marginBottom: 8 }}>3D Viewport Unavailable</div>
            <div style={{ fontSize: 13 }}>{this.state.message || "Switch to Operations mode to use all security features."}</div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function CameraRig({ district }: { district: District }) {
  const { camera, size } = useThree();
  const compact=size.width<=1180;
  useEffect(()=>{
    if(!(camera instanceof THREE.PerspectiveCamera)) return;
    // Put the subject in the visible section above the mobile sheet.
    if(compact) camera.setViewOffset(size.width,size.height,0,size.height*.28,size.width,size.height);
    else camera.clearViewOffset();
  },[camera,compact,size.width,size.height]);
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const transitioning = useRef(true);
  const targetPos = useRef(new THREE.Vector3(...DISTRICT_CAMERA.gate!.pos));
  const targetLook = useRef(new THREE.Vector3(...DISTRICT_CAMERA.gate!.look));

  useEffect(() => {
    const c = DISTRICT_CAMERA[district] ?? DISTRICT_CAMERA.gate!;
    targetPos.current.set(...c.pos);
    targetLook.current.set(...c.look);
    if(compact){
      const center:Record<District,[number,number,number]>={
        gate:[0,7,1],tribunal:[0,5,-6],treasury:[-25,4,8],redteam:[25,4,8],archive:[-18,4,29],execution:[18,4,29],
      };
      targetLook.current.set(...center[district]);
      targetPos.current.sub(targetLook.current).multiplyScalar(1.45).add(targetLook.current);
      if(district==='gate')targetPos.current.set(1,29,38);
    }
    transitioning.current = true;
  }, [district,compact]);

  useFrame((_, delta) => {
    if (!transitioning.current || !controlsRef.current) return;
    const k = 1 - Math.pow(0.025, delta);
    camera.position.lerp(targetPos.current, k);
    controlsRef.current.target.lerp(targetLook.current, k);
    controlsRef.current.update();
    if (camera.position.distanceTo(targetPos.current) < 0.15 && controlsRef.current.target.distanceTo(targetLook.current) < 0.15) {
      transitioning.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.06}
      maxPolarAngle={Math.PI * 0.48}
      minPolarAngle={Math.PI * 0.12}
      minDistance={10}
      maxDistance={95}
      target={DISTRICT_CAMERA.gate!.look}
      onStart={() => {
        transitioning.current = false;
      }}
    />
  );
}

function Snowfall() {
  const points = useRef<THREE.Points>(null);
  const count = 900;
  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      arr[i * 3] = (Math.random() - 0.5) * 140;
      arr[i * 3 + 1] = Math.random() * 58;
      arr[i * 3 + 2] = (Math.random() - 0.5) * 140 + 12;
    }
    return arr;
  }, []);
  useFrame(({ clock }, delta) => {
    if (!points.current) return;
    const t = clock.getElapsedTime();
    const pos = points.current.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i += 1) {
      let y = pos.getY(i) - delta * (1.8 + (i % 5) * 0.25);
      let x = pos.getX(i) + Math.sin(t * 0.4 + i) * delta * 0.35;
      if (y < 0) y = 58;
      if (x > 70) x = -70;
      pos.setY(i, y);
      pos.setX(i, x);
    }
    pos.needsUpdate = true;
  });
  return (
    <points ref={points}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial color={0xe3f2fc} size={0.22} transparent opacity={0.48} depthWrite={false} />
    </points>
  );
}

function CourtyardGround() {
  const [albedo, rough, normal] = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const load = (p: string, srgb = false) => {
      const t = loader.load(p);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(14, 14);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return [
      load("/textures/snow_albedo.png", true),
      load("/textures/snow_rough.png"),
      load("/textures/snow_normal.png"),
    ];
  }, []);

  const [stoneA, stoneR, stoneN] = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const load = (p: string, srgb = false) => {
      const t = loader.load(p);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(12, 12);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return [
      load("/textures/basalt_albedo.png", true),
      load("/textures/basalt_rough.png"),
      load("/textures/basalt_normal.png"),
    ];
  }, []);

  return (
    <group>
      {/* Inner basalt paved fortress courtyard */}
      <mesh position={[0, -0.02, 10]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[57, 64]} />
        <meshStandardMaterial
          map={stoneA}
          roughnessMap={stoneR}
          normalMap={stoneN}
          normalScale={new THREE.Vector2(0.85, 0.85)}
          roughness={0.82}
          metalness={0.08}
          color={0x8094a6}
        />
      </mesh>
      {/* Outer glacial snowfield extending to mountains */}
      <mesh position={[0, -0.18, 10]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <ringGeometry args={[55, 195, 64]} />
        <meshStandardMaterial
          map={albedo}
          roughnessMap={rough}
          normalMap={normal}
          normalScale={new THREE.Vector2(0.65, 0.65)}
          roughness={0.86}
          color={0x6d8aa0}
        />
      </mesh>
    </group>
  );
}

export function CitadelCanvas({ district, onSelect }: Props) {
  const paused = useCitadel((s) => s.policy.paused);
  const tribunal = useCitadel((s) => s.tribunal);

  const stageToAgent: Record<string, AgentId | null> = {
    glacier: "GLACIER",
    sentinel: "SENTINEL",
    router: "ROUTER",
    ripple: "RIPPLE",
    archivist: "ARCHIVIST",
  };
  const activeAgent = stageToAgent[tribunal.stage] ?? null;
  const lastDecision = tribunal.decision?.decision ?? null;

  const shieldMode: ShieldMode = paused
    ? "paused"
    : tribunal.stage === "router"
      ? "scanning"
      : lastDecision === "BLOCKED" || lastDecision === "SIMULATION_FAILED"
        ? "blocked"
        : lastDecision === "NEEDS_HUMAN_APPROVAL"
          ? "approval"
          : lastDecision === "ALLOWED"
            ? "allowed"
            : "idle";

  return (
    <CanvasErrorBoundary>
      <Canvas
        shadows
        dpr={[1, 1.4]}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        camera={{ position: DISTRICT_CAMERA.gate!.pos, fov: 44, near: 0.2, far: 480 }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.08;
        }}
      >
        <color attach="background" args={[0x070d14]} />
        <GlacialSky alert={shieldMode === "blocked" || paused} />
        <fog attach="fog" args={[0x0c1622, 62, 185]} />

        {/* Crisp procedural studio reflections for titanium, brass, obsidian & glacier ice */}
        <Environment resolution={128} frames={1} environmentIntensity={0.65}>
          <Lightformer form="ring" intensity={2.2} position={[0, 18, 0]} rotation={[Math.PI / 2, 0, 0]} scale={26} color="#a9d4f5" />
          <Lightformer form="rect" intensity={1.8} position={[20, 10, 16]} rotation={[0, -Math.PI / 3, 0]} scale={[20, 8, 1]} color="#d8eefc" />
          <Lightformer form="rect" intensity={1.1} position={[-22, 8, -14]} rotation={[0, Math.PI / 3, 0]} scale={[18, 8, 1]} color="#3a7aa8" />
        </Environment>

        {/* Glacial Noir three-point atmospheric lighting */}
        <hemisphereLight args={[0x9ec8e8, 0x0b121a, 0.72]} />
        <directionalLight
          position={[32, 54, 28]}
          intensity={1.65}
          color={0xdbeeff}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-65}
          shadow-camera-right={65}
          shadow-camera-top={65}
          shadow-camera-bottom={-65}
          shadow-camera-near={5}
          shadow-camera-far={160}
          shadow-bias={-0.0005}
        />
        <directionalLight position={[-42, 28, -32]} intensity={0.75} color={0x5c96c2} />
        <directionalLight position={[0, 18, 60]} intensity={0.4} color={0xa2cde8} />

        <Suspense fallback={null}>
          <CourtyardGround />
          <CitadelScene
            active={district}
            onSelect={onSelect}
            activeAgent={activeAgent}
            shieldMode={shieldMode}
            tribunalStage={tribunal.stage}
            lastDecision={lastDecision}
            paused={paused}
          />
          <Snowfall />
          <EffectComposer>
            <Bloom intensity={0.48} luminanceThreshold={0.75} mipmapBlur />
            <Vignette eskil={false} offset={0.25} darkness={0.62} />
          </EffectComposer>
        </Suspense>

        <CameraRig district={district} />
      </Canvas>
    </CanvasErrorBoundary>
  );
}
