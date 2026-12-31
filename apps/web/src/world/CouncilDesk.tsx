import { useEffect, useMemo, useRef } from "react";
import type { Mesh } from "three";
import type { AgentId, PolicyDecision, RuleStatus } from "../../../../packages/policy/src/index.ts";
import { useSceneFrame } from "./SceneTime";
import { inscription, usePick } from "./InstrumentKey";
import { buildCouncilDesk, FACE_RADIUS } from "./sealGeometry";
import { seats, sealMarks } from "./council";
import { sealSeat } from "./layout";
import { useCitadel } from "../lib/store";
import { reviewSignals } from "./reviewSignals";

const ink: Record<RuleStatus,string> = {
  pass:"#73e7c1", warn:"#ffd187", fail:"#ff8273", skip:"#adc1d0",
};

function mark(g: CanvasRenderingContext2D, status: RuleStatus) {
  g.fillStyle = ink[status];
  g.beginPath();
  g.arc(0,0,25,0,2*Math.PI);
  g.fill();
  g.strokeStyle = "#0a1d30";
  g.lineWidth = 7;
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  if (status === "pass") {
    g.moveTo(-12,0); g.lineTo(-4,8); g.lineTo(12,-9);
  } else if (status === "fail") {
    g.moveTo(-9,-9); g.lineTo(9,9); g.moveTo(-9,9); g.lineTo(9,-9);
  } else if (status === "warn") {
    g.moveTo(0,-12); g.lineTo(0,2); g.moveTo(0,11); g.lineTo(0,11.1);
  } else { g.moveTo(-11,0); g.lineTo(11,0); }
  g.stroke();
}

function enamel(id:AgentId, marks:string) {
  const states = marks ? marks.split(" ") as RuleStatus[] : [];
  const accent = states.length ? ink[states[0]!] : "#edcd98";
  return inscription(320,320,g => {
    g.translate(160,160);
    const enamel = g.createRadialGradient(-40,-120,5,0,0,200);
    enamel.addColorStop(0, "#305068"); enamel.addColorStop(1, "#081a2b");
    g.fillStyle=enamel; g.fillRect(-160,-160,320,320);
    g.lineWidth=7; g.strokeStyle=accent;
    g.beginPath(); g.arc(0,0,151,0,Math.PI*2); g.stroke();
    // A separate arc for every check; the lower symbols give the same
    // information without relying on hue or the shield animation.
    const count = states.length || 1;
    const segment = Math.PI*.72/count;
    g.lineWidth=13;
    for (let i=0;i<count;i++) {
      const start = -.86*Math.PI+segment*i;
      g.strokeStyle=states.length ? ink[states[i]!] : "#668294";
      g.beginPath(); g.arc(0,0,128,start+.035,start+segment-.035); g.stroke();
    }
    g.fillStyle="#fff5d8"; g.font="bold 115px sans-serif";
    g.fillText(id.slice(0,2),0,states.length?-8:4,176);
    if (!states.length) return;
    states.forEach((state,i)=>{
      const a=(i-(count-1)/2)*.61;
      g.save(); g.translate(105*Math.sin(a),105*Math.cos(a));
      mark(g,state); g.restore();
    });
  });
}

function Seal({index, marks, select}: {index:number; marks:string; select:(id: AgentId) => void}) {
  const id = seats[index]!;
  const {position, rotation} = sealSeat(index);
  const {hover, events} = usePick(() => select(id));
  const surface = useRef<Mesh>(null);
  const face = useMemo(()=>enamel(id,marks),[id,marks]);
  useEffect(()=>()=>face.dispose(),[face]);
  useSceneFrame((_,dt,motion)=>{
    const button = surface.current;
    if (!button) return;
    const offset = hover ? .12 : 0;
    button.position.z += (offset-button.position.z)*(motion ? 1-Math.exp(-22*dt) : 1);
  });
  return <group position={position} rotation={rotation} {...events}>
    <mesh ref={surface}>
      <circleGeometry args={[FACE_RADIUS,40]}/>
      <meshBasicMaterial map={face} toneMapped={false}/>
    </mesh>
    <mesh visible={false} position={[0,0,.14]}>
      <circleGeometry args={[1.56,36]}/>
    </mesh>
  </group>;
}

/** Each seal only selects an existing guardian. It cannot start a
 * review or affect the instructions, simulation, evidence or wallet. */
export function CouncilDesk({decision,select}:{decision?: PolicyDecision; select:(id: AgentId)=>void}) {
  const desk = useMemo(buildCouncilDesk,[]);
  const selected=useCitadel(s=>s.worldReview),paused=useCitadel(s=>s.policy.paused);
  const actual=selected?reviewSignals(selected,undefined,paused).findings:null;
  const marks=(id:AgentId)=>{
    if(!actual)return sealMarks(decision,id);
    return ({clear:"pass",blocked:"fail",attention:"warn",unknown:"skip",active:"warn",idle:""} as const)[actual[id]];
  };
  useEffect(()=>()=>{ desk.brass.dispose(); desk.steel.dispose(); },[desk]);
  return <group>
    <mesh geometry={desk.steel}>
      <meshStandardMaterial color="#203747" metalness={.52} roughness={.41}/>
    </mesh>
    <mesh geometry={desk.brass}>
      <meshStandardMaterial color="#e9b773" metalness={.63} roughness={.31}/>
    </mesh>
    {seats.map((id,index) => <Seal key={id} index={index} marks={marks(id)} select={select}/>)}
  </group>;
}
