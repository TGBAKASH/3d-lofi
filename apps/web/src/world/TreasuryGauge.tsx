import { useEffect, useMemo } from "react";
import { Color } from "three";
import { useLocalWindow } from "../lib/rehearsal";
import { focusSection, useStation, vaultSections, showVaultSection } from "../lib/station";
import { useCitadel } from "../lib/store";
import { sui } from "../lib/vaultPolicy";
import { InstrumentKey, inscription, usePick } from "./InstrumentKey";

// Four keys stand proud of the existing armoured door. Only the ring and
// hub report an amount. The source label changes with the selected journal.
const latches = [[0,2.69],[3.24,0],[0,-2.69],[-3.24,0]] as const;
const vertex = `
  varying vec2 plate;
  void main(){
    plate=position.xy;
    gl_Position=projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;
const fragment = `
  varying vec2 plate;
  uniform float fraction;
  uniform vec3 tint;
  uniform vec3 shade;
  void main() {
    float phase = fract(atan(plate.x,plate.y)/6.28318530718+1.);
    float section = fract(phase*48.);
    float edge = min(section,1.-section);
    float r = length(plate);
    float gap = smoothstep(.045,.085,edge);
    float chamfer = smoothstep(1.78,1.815,r)*(1.-smoothstep(2.085,2.12,r));
    float amount = 1.-step(fraction,phase);
    vec3 surface = mix(shade,tint,amount);
    vec3 lit = surface * (.78+.22*section) + vec3(.07)*(1.-chamfer);
    gl_FragColor=vec4(mix(vec3(.008,.013,.02),lit,gap),1.);
    #include <colorspace_fragment>
  }
`;

function Gauge() {
  const local = useLocalWindow();
  const selected=useCitadel(s=>s.worldReview?.source==="local"?s.worldReview:undefined);
  const { hover,events } = usePick(()=>selected?focusSection("verified-capacity"):showVaultSection(0));
  const unavailable=selected?!!selected.stale||!selected.available||selected.availableFraction===undefined:local.unavailable;
  const paused=selected?!!selected.pause:local.paused;
  const source=selected?"JOURNAL":"LOCAL 24H";
  const status = unavailable ? "UNKNOWN" : paused ? "PAUSED" : "SUI LEFT";
  const digits = unavailable || paused ? "—" : selected?selected.available!.replace(/ SUI$/,""):sui(local.left);
  const color = unavailable ? "#a8b4bf" : paused ? "#ffb575" : digits==="0" ? "#ff9172" : "#8eeadd";
  const fraction = unavailable || paused ? 0 : selected?selected.availableFraction!:1-local.used;
  const uniforms = useMemo(()=>({
    fraction: {value:fraction},
    tint: {value:new Color(color)},
    shade: {value:new Color(unavailable?"#4d606d":paused?"#ad6735":"#495969")},
  }),[color,fraction,unavailable,paused]);
  const map = useMemo(()=>inscription(512,512,g=>{
    const bg=g.createRadialGradient(182,95,16,256,256,256);
    bg.addColorStop(0,"#2a5268"); bg.addColorStop(1,"#081a2c");
    g.fillStyle=bg; g.fillRect(0,0,512,512);
    for (const r of [208,221,238]) {
      g.lineWidth=r===221 ? 6 : 2;
      g.strokeStyle=r===221 ? "#caa269" : "#7a99a8";
      g.beginPath(); g.arc(256,256,r,0,Math.PI*2); g.stroke();
    }
    g.save(); g.translate(256,256);
    for (let i=0;i<24;i++) {
      g.fillStyle = i%3===0 ? "#ecd9a5" : "#6b8797";
      g.fillRect(-3,-201,6,i%3===0?15:6); g.rotate(Math.PI/12);
    }
    g.restore();
    g.fillStyle="#dbedf7"; g.font="bold 36px monospace"; g.fillText(source,256,146);
    g.fillStyle="#fffaf0"; g.font="bold 142px sans-serif"; g.fillText(digits,256,260,368);
    g.fillStyle=color; g.font="bold 44px monospace"; g.fillText(status,256,364,296);
  }),[digits,color,status,source]);
  useEffect(()=>()=>map.dispose(),[map]);
  return <>
    <mesh position={[0,0,-.29]} rotation={[Math.PI/2,0,0]}>
      <cylinderGeometry args={[2.43,2.55,.57,64]}/>
      <meshStandardMaterial color="#193146" metalness={.5} roughness={.57}/>
    </mesh>
    <mesh position={[0,0,.08]}>
      <ringGeometry args={[1.78,2.12,128]}/>
      <shaderMaterial uniforms={uniforms} vertexShader={vertex} fragmentShader={fragment}/>
    </mesh>
    {[1.68,2.21,2.36].map((r,i)=><mesh key={r} position={[0,0,i===0 ? .16 : .055]}>
      <torusGeometry args={[r,i===0 ? .085 : .055,8,96]}/>
      <meshStandardMaterial color={hover && !i ? "#ffe0a0" : "#c4945b"} roughness={.32} metalness={.75}/>
    </mesh>)}
    <mesh position={[0,0,.065]} rotation={[Math.PI/2,0,0]}>
      <cylinderGeometry args={[1.59,1.76,.24,48]}/>
      <meshStandardMaterial color="#7c6047" roughness={.4} metalness={.8}/>
    </mesh>
    <mesh position={[0,0,.19]} {...events}>
      <circleGeometry args={[1.595,72]}/>
      <meshBasicMaterial map={map} toneMapped={false}/>
    </mesh>
  </>;
}

export function TreasuryGauge() {
  const section = useStation(s=>s.vaultSection);
  return <group position={[0,4.62,-.10]} rotation={[-.115,0,0]}>
    <Gauge/>
    {vaultSections.map(({id,short},i) => {
      const [x,y] = latches[i]!;
      return <group key={id}>
        <mesh position={[x*.91,y*.91,-.15]}>
          <boxGeometry args={[x?1.68:1.48,.68,.68]}/>
          <meshStandardMaterial color="#405366" metalness={.6} roughness={.45}/>
        </mesh>
        <InstrumentKey x={x} y={y} z={.41} width={2.04} height={1.0}
          label={short} line={"0"+(i+1)} active={i===section} select={()=>showVaultSection(i)}/>
      </group>;
    })}
  </group>;
}
