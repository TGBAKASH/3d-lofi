import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import * as THREE from "three";
import { team } from "../lib/team";
import { SceneTime, useSceneFrame } from "./SceneTime";

interface Props {
  index: number;
  motion: boolean;
  full: boolean;
  ready: boolean;
  onReady: () => void;
  onFailure: () => void;
}

interface Pose {
  yaw: number;
  x: number;
  y: number;
  spin: number;
  wave: number;
  drag: { id: number; start: number; last: number; time: number } | null;
  redraw: () => void;
}

// Keep only a successfully decoded, untouched copy. The transfer lab can be
// opened, or the Summit left entirely, before the model finishes loading.
let template: THREE.Group | undefined;
async function loadModel(signal: AbortSignal) {
  const response = await fetch("/models/lofi.glb", { signal });
  if (!response.ok) throw new Error("Portrait unavailable");
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(bytes, "/models/");
  signal.throwIfAborted();
  const names = new Set<string>();
  scene.traverse(node => {
    names.add(node.name);
    if (node instanceof THREE.Mesh) names.add(node.material.name);
  });
  const expected = ["Head","Lid-1","Lid1","Iris-1","Iris1","Arm-1","Arm1","Accent","Fold"];
  if (expected.some(name => !names.has(name))) throw new Error("Incomplete portrait");
  return template = scene;
}

function makeRig(source: THREE.Group) {
  const scene = source.clone(true);
  const get = (name: string) => scene.getObjectByName(name)!;
  // The static geometry and materials can stay shared. All scarf meshes in
  // this instance share one pair of writable materials.
  const layers = new Map<string, THREE.MeshStandardMaterial>();
  scene.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const name = node.material.name;
    if (name !== "Accent" && name !== "Fold") return;
    if (!layers.has(name)) layers.set(name, node.material.clone());
    node.material = layers.get(name)!;
  });
  return {
    scene, head: get("Head"),
    eyes: [-1,1].map(side => ({
      side, lid: get("Lid"+side), pupil: get("Iris"+side), arm: get("Arm"+side),
    })),
    accent: layers.get("Accent")!, shadow: layers.get("Fold")!,
  };
}

function Guardian({ source, pose, index, full, motion, onReady, onFailure }:
    Omit<Props, "ready"> & { source: THREE.Group; pose: Pose }) {
  const rig = useMemo(() => makeRig(source), [source]);
  const { scene } = rig;
  const tint = useMemo(() => new THREE.Color(team[index]![2]), [index]);
  const previous = useRef(index);
  const turn = useRef(0);
  const zoom = useRef(full ? 1 : 0);
  const first = useRef(true);
  const { camera, size, gl, invalidate } = useThree();

  useEffect(() => () => {
    rig.accent.dispose();
    rig.shadow.dispose();
  }, [rig]);

  useLayoutEffect(() => {
    pose.redraw = invalidate;
    const surface = gl.domElement;
    surface.addEventListener("webglcontextlost", onFailure);
    return () => {
      pose.redraw = () => {};
      surface.removeEventListener("webglcontextlost", onFailure);
    };
  }, [pose, gl, invalidate, onFailure]);

  useLayoutEffect(() => {
    if (motion) turn.current += Math.sign(index - previous.current) * Math.PI * 2;
    previous.current = index;
    invalidate();
  }, [index, full, motion, invalidate]);

  useSceneFrame((time, dt, moving) => {
    const t = moving ? time : 0;
    const ease = moving && !first.current ? 1 - Math.exp(-dt * 6) : 1;
    const lerp = THREE.MathUtils.lerp;
    const z = zoom.current = lerp(zoom.current, full ? 1 : 0, ease);
    const ratio = size.width / size.height;
    // Only the stacked layout gives the portrait the full viewport width.
    const compact = size.width >= window.innerWidth;
    camera.rotation.set(0, 0, 0);
    camera.position.set(0, lerp(compact ? .5 : .86, -1.95, z),
      lerp(Math.max(8, 5.6 / ratio), Math.max(compact ? 17 : 21, 10 / ratio), z));

    if (moving && !pose.drag) pose.yaw += pose.spin * dt;
    pose.spin *= Math.exp(-dt * 5);
    pose.wave = Math.max(0, pose.wave - dt);
    const wave = moving ? Math.sin(pose.wave * Math.PI) : 0;
    scene.position.y = Math.sin(t * 1.7) * .028;
    scene.rotation.y = lerp(scene.rotation.y, pose.yaw + turn.current - .29 + .05 * Math.sin(t * .92), ease);
    rig.head.rotation.y = lerp(rig.head.rotation.y, -.03 + pose.x * .23 + .06 * Math.sin(t * .68), ease);
    rig.head.rotation.x = lerp(rig.head.rotation.x, -.045 + pose.y * .17 + .028 * Math.cos(t * 1.42) + wave * .17, ease);
    rig.head.rotation.z = .047 * Math.cos(t * .93) - wave * .24;
    rig.accent.color.lerp(tint, ease);
    rig.shadow.color.copy(rig.accent.color).multiplyScalar(.51);
    const blink = moving ? Math.pow(Math.max(0, Math.cos(t * 1.61 + 2)), 165) : 0;
    for (const { side, lid, pupil, arm } of rig.eyes) {
      lid.rotation.x = .04 + blink * 1.59 - wave * .37;
      pupil.position.x = lerp(pupil.position.x, -side * .055 + pose.x * .061, ease);
      pupil.position.y = lerp(pupil.position.y, -.025 - pose.y * .046, ease);
      arm.rotation.x = .075 * Math.sin(t * 1.35 + side);
      arm.rotation.z = side * (.22 + .03 * Math.sin(t * 1.7) + (side === 1 ? wave * 1.97 : 0));
    }
    if (first.current) {
      first.current = false;
      // Let Three draw before removing the static poster.
      queueMicrotask(onReady);
    }
  });
  return <primitive object={scene} dispose={null}/>;
}

function Snow() {
  const points = useRef<THREE.Points>(null);
  const data = useMemo(() => Float32Array.from({ length:1200 }, () => Math.random() * 12 - 6), []);
  useSceneFrame((t, delta) => {
    const pos = points.current!.geometry.attributes.position!;
    const dt = Math.min(delta, .05);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) - dt * (.42 + i % 7 * .124);
      pos.setY(i, y < -6 ? 6 : y);
      pos.setX(i, pos.getX(i) + Math.sin(t + i) * dt * .17);
    }
    pos.needsUpdate = true;
  });
  return <points ref={points}>
    <bufferGeometry><bufferAttribute attach="attributes-position" args={[data,3]}/></bufferGeometry>
    <pointsMaterial size={.026} transparent opacity={.72} depthWrite={false}/>
  </points>;
}

export const Portrait = memo(function Portrait({ ready, motion, onFailure, ...props }: Props) {
  const [source, setSource] = useState(template);
  const [hidden, setHidden] = useState(document.hidden);
  const moving = motion && !hidden;
  const pose = useRef<Pose>({ yaw:0, x:0, y:0, spin:0, wave:0, drag:null, redraw:() => {} }).current;

  useEffect(() => {
    if (source) return;
    const load = new AbortController();
    // A Strict Mode rehearsal mount should never start another download.
    queueMicrotask(() => {
      if (!load.signal.aborted) loadModel(load.signal).then(setSource).catch(() => {
        if (!load.signal.aborted) onFailure();
      });
    });
    return () => load.abort();
  }, [source, onFailure]);

  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useLayoutEffect(() => {
    if (!moving) {
      pose.x = pose.y = pose.spin = pose.wave = 0;
      pose.drag = null;
      return;
    }
    const follow = (e: PointerEvent) => {
      pose.x = e.clientX / window.innerWidth * 2 - 1;
      pose.y = e.clientY / window.innerHeight * 2 - 1;
    };
    window.addEventListener("pointermove", follow);
    return () => window.removeEventListener("pointermove", follow);
  }, [moving, pose]);

  function cancel(id: number) {
    if (pose.drag?.id === id) {
      pose.drag = null;
      pose.spin = 0;
    }
  }
  return <div className={"portrait" + (ready ? " loaded" : "")} tabIndex={ready ? 0 : -1}
    role="group" aria-hidden={!ready} aria-label={team[props.index]![0] + " model"}
    aria-description={"Drag or use left and right arrows to rotate. Home resets the view." + (moving ? " Press Enter to wave." : "")}
    onPointerDown={e => {
      if (!ready || !e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      pose.drag = { id:e.pointerId, start:e.clientX, last:e.clientX, time:e.timeStamp };
      pose.spin = 0;
    }}
    onPointerMove={e => {
      const d = pose.drag;
      if (!d || d.id !== e.pointerId) return;
      const change = (e.clientX - d.last) * .01;
      pose.yaw += change;
      if (moving) pose.spin = THREE.MathUtils.clamp(change * 1000 / Math.max(12, e.timeStamp - d.time), -6, 6);
      d.last = e.clientX;
      d.time = e.timeStamp;
      pose.redraw();
    }}
    onPointerUp={e => {
      const d = pose.drag;
      if (!d || d.id !== e.pointerId) return;
      if (moving && Math.abs(e.clientX - d.start) < 4) pose.wave = 1;
      if (e.timeStamp - d.time > 70) pose.spin = 0;
      pose.drag = null;
    }}
    onPointerCancel={e => cancel(e.pointerId)}
    onLostPointerCapture={e => cancel(e.pointerId)}
    onKeyDown={e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") pose.yaw -= .4;
      else if (e.key === "ArrowRight") pose.yaw += .4;
      else if (e.key === "Home") pose.yaw = pose.spin = 0;
      else if (moving && e.key === "Enter") pose.wave = 1;
      else return;
      e.preventDefault();
      pose.redraw();
    }}>
    {source && <Canvas flat frameloop="demand" camera={{ position:[0,.48,7.6], fov:34 }} dpr={[1,1.5]}
      gl={{ alpha:true, antialias:true, preserveDrawingBuffer:import.meta.env.VITE_POSTER === "true" }}>
      <hemisphereLight args={["#f7fbff","#93b1dc",2.02]}/>
      <directionalLight position={[-5,7,4]} intensity={1.84} color="#fff8eb"/>
      <directionalLight position={[3,2,-3]} intensity={2.6} color="#b9ecff"/>
      <SceneTime motion={moving}>
        <Guardian {...props} source={source} pose={pose} motion={moving} onFailure={onFailure}/>
        {moving && <Snow/>}
      </SceneTime>
    </Canvas>}
  </div>;
});
