import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { Color, type Group, type Mesh, type ShaderMaterial } from "three";
import { showTransferStep, useTransferStage } from "../lib/station";
import { inscription, usePick } from "./InstrumentKey";
import { useSceneFrame } from "./SceneTime";
import { buildStepFace, buildTransferConsole, buildTransferRig, consoleYaw, pivotHeight, stepSeat } from "./transferGeometry";
import { reviewDuration, stepIndices, stepNames, type StepIndex, type StepTone, type TransferStep } from "./transferPath";

const colors: Record<StepTone,string> = {
  idle:"#c6d8eb", pending:"#81dbfa", notice:"#ffce80", failed:"#ff9280", passed:"#7ef0c9",
};

function enamel(index:StepIndex, label:string, tone:StepTone, selected:boolean) {
  return inscription(420,240,g=>{
    const field = g.createRadialGradient(175,5,10,206,40,270);
    field.addColorStop(0, selected ? "#355c72" : "#203b54");
    field.addColorStop(1,"#061826");
    g.fillStyle=field; g.fillRect(0,0,420,240);
    g.strokeStyle = selected ? "#ffe09b" : "#547389";
    g.lineWidth = selected ? 8 : 3;
    g.beginPath();
    g.moveTo(18,34); g.lineTo(34,18); g.lineTo(386,18); g.lineTo(402,34);
    g.lineTo(402,206); g.lineTo(386,222); g.lineTo(34,222); g.lineTo(18,206);
    g.closePath(); g.stroke();
    g.fillStyle="#fff7df";
    g.font="bold 70px sans-serif"; g.fillText(stepNames[index],210,90,338);
    g.font="bold 49px sans-serif";
    const width = Math.min(269,g.measureText(label).width);
    g.fillStyle=colors[tone]; g.fillText(label,241,170,width);
    g.translate(200-width/2,169);
    g.beginPath(); g.arc(0,0,24,0,Math.PI*2); g.fill();
    g.strokeStyle="#0a2130"; g.lineWidth=6;
    g.lineCap="round"; g.lineJoin="round";
    g.beginPath();
    if (tone==="passed") { g.moveTo(-12,0); g.lineTo(-4,8); g.lineTo(12,-9); }
    else if (tone==="failed") { g.moveTo(-9,-9); g.lineTo(9,9); g.moveTo(-9,9); g.lineTo(9,-9); }
    else if (tone==="notice") { g.moveTo(0,-12); g.lineTo(0,1); g.moveTo(0,11); g.lineTo(0,11.1); }
    else if (tone==="pending") { g.moveTo(0,-12); g.lineTo(0,0); g.lineTo(10,5); }
    else { g.moveTo(-11,0); g.lineTo(11,0); }
    g.stroke();
  });
}

function Key({ index, step:{ label, tone }, selected }: {
  index:StepIndex; step:TransferStep; selected:boolean;
}) {
  const { hover,events } = usePick(()=>showTransferStep(index,true));
  const { position,rotation } = useMemo(()=>stepSeat(index),[index]);
  const face = useMemo(buildStepFace,[]);
  const plate = useMemo(()=>enamel(index,label,tone,selected),[index,label,tone,selected]);
  const key = useRef<Mesh>(null);
  useEffect(()=>()=>face.dispose(),[face]);
  useEffect(()=>()=>plate.dispose(),[plate]);
  useSceneFrame((_,dt,motion)=>{
    if (!key.current) return;
    const p = key.current.position;
    const target = hover ? .11 : selected ? -.025 : .015;
    p.z += (target-p.z) * (motion ? 1-Math.exp(-23*dt) : 1);
  });
  return <group position={position} rotation={rotation} {...events}>
    <mesh geometry={face} ref={key}>
      <meshBasicMaterial map={plate} toneMapped={false}/>
    </mesh>
    <mesh visible={false} position={[0,0,.12]}>
      <planeGeometry args={[3.06,1.9]}/>
    </mesh>
  </group>;
}

/** The arc shows the same rounded seconds as the visible dry-run report.
 * No independent timer or frame-dependent expiry. Inactive ticks stay dark. */
function ExpiryScale({seconds}: {seconds?: number}) {
  const uniforms = useMemo(()=>({ left:{value:0}, ink:{value:new Color()} }),[]);
  const material = useRef<ShaderMaterial & { uniforms: typeof uniforms }>(null);
  const invalidate = useThree(s=>s.invalidate);
  useLayoutEffect(()=>{
    // Fiber copies the uniforms when mounting the shader. Update the live
    // material so the dial also advances when animation is paused.
    if (!material.current) return;
    material.current.uniforms.left.value = (seconds ?? 0)/reviewDuration;
    material.current.uniforms.ink.value.set(seconds && seconds <= 30 ? colors.notice : colors.pending);
    invalidate();
  },[seconds,invalidate]);
  return <mesh position={[0,pivotHeight,.096]}>
    <ringGeometry args={[2.815,3.185,96,1,0,Math.PI]}/>
    <shaderMaterial ref={material} uniforms={uniforms} vertexShader={`
      varying vec2 plate;
      void main() {
        plate = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `} fragmentShader={`
      varying vec2 plate;
      uniform float left;
      uniform vec3 ink;
      void main() {
        float x = 1.-atan(max(plate.y,0.),plate.x)/3.14159265;
        float tick = fract(x*24.);
        float glow = smoothstep(.025,.095,min(tick,1.-tick));
        vec3 recess = mix(vec3(.036,.071,.103),ink,1.-step(left,x));
        gl_FragColor = vec4(mix(vec3(.009,.018,.028),recess,glow),1.);
        #include <colorspace_fragment>
      }
    `}/>
  </mesh>;
}

/** The gimbal points to the inspection selection. The central gemstone
 * always follows the actual stage. Viewing a passed step cannot turn a
 * stopped transfer green, and no 3D action invokes the wallet. */
export function ExecutionInstrument({source}: {source:Group}) {
  const invalidate = useThree(s=>s.invalidate);
  const rig = useMemo(()=>buildTransferRig(source),[source]);
  const frame = useMemo(buildTransferConsole,[]);
  const stage = useTransferStage();
  const selected = stage?.selected ?? 0;
  const { steps, initial } = stage?.reading ?? {};
  const tone = steps?.[initial ?? 0].tone ?? "idle";
  const tint = useMemo(()=>new Color(tone === "idle" ? "#6ebee3" : colors[tone]),[tone]);
  useEffect(()=>()=>rig.dispose(),[rig]);
  useEffect(()=>()=>{ frame.steel.dispose(); frame.brass.dispose(); },[frame]);
  useLayoutEffect(()=>{
    rig.glass.color.copy(tint);
    rig.glass.emissive.copy(tint);
    rig.lamps.emissive.copy(tint);
    invalidate();
  },[rig,tint,selected,invalidate]);

  useSceneFrame((t,dt,motion)=>{
    const turn = (selected-1)*.72;
    const ease = motion ? 1-Math.exp(-9*dt) : 1;
    rig.outer.rotation.y += (turn - rig.outer.rotation.y)*ease;
    rig.inner.rotation.y += (-turn*.9 - rig.inner.rotation.y)*ease;
    rig.inner.rotation.x = .18*Math.sin(t*.91);
    rig.outer.rotation.z = .16*Math.cos(t*.74);
    rig.crystal.rotation.y = t*.38;
    rig.glass.emissiveIntensity = .22 + (tone==="pending" ? .12*Math.sin(t*4.2) : 0);
  });

  return <group>
    <primitive object={rig.object} dispose={null}/>
    <group rotation={[0,consoleYaw,0]}>
      <mesh geometry={frame.steel}>
        <meshStandardMaterial color="#1a334a" metalness={.58} roughness={.42}/>
      </mesh>
      <mesh geometry={frame.brass}>
        <meshStandardMaterial color="#d7904b" metalness={.66} roughness={.45}/>
      </mesh>
      <ExpiryScale seconds={stage?.seconds}/>
      {steps && stepIndices.map(i=><Key key={i} index={i} step={steps[i]} selected={selected===i}/>)}
    </group>
  </group>;
}
