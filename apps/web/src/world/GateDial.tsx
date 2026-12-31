import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute,
  Group, LinearFilter, Mesh, SRGBColorSpace, Vector3,
} from "three";
import { DAY, type DecisionKind } from "../../../../packages/policy/src/index.ts";
import { sui, timeLabel } from "../WindowChart";
import { adjacentRequest, usePlan, useProjection, useStages } from "../lib/rehearsal";
import { DAY_ARC, dialBands, dialColor, pickTime, type Band } from "./dial";
import { DIAL } from "./layout";
import { buildArchitecture } from "./architecture";

const strictColor = 0x70e6de;
const flexibleColor = 0xffbd5e;
type Tracks = [number | null, number | null];

function dialMesh(bands: Band[], tracks?: Tracks) {
  const vertices: number[] = [], colors: number[] = [];
  const color = new Color();
  function wedge(a: number, b: number, inner: number, outer: number, tint: number) {
    color.setHex(tint);
    function point(angle: number, r: number) {
      vertices.push(Math.sin(angle)*r, Math.cos(angle)*r, .02);
      colors.push(color.r, color.g, color.b);
    }
    point(a, inner); point(a, outer); point(b, outer);
    point(a, inner); point(b, outer); point(b, inner);
  }
  for (const { start, end, result } of bands) {
    const n = Math.max(1, Math.ceil(180 * (end - start) / DAY));
    const a = start / DAY * DAY_ARC, step = (end - start) / DAY * DAY_ARC / n;
    for (let i = 0; i < n; i++) wedge(a + i*step, a + (i+1)*step, 4.82, 5.28, dialColor[result]);
  }
  if (tracks) {
    // One physical track per ordering. A missing fit never gets a marker.
    tracks.forEach((duration, index) => {
      const r = index ? 4.94 : 5.34;
      const angle = duration === null ? 0 : duration / DAY * DAY_ARC;
      const tint = index ? flexibleColor : strictColor;
      for (let i=0; i<192; i++) {
        const a = DAY_ARC * i / 192;
        const b = DAY_ARC * (i+1) / 192;
        if (a < angle) wedge(a, Math.min(angle,b), r-.125,r+.125, tint);
        if (b > angle) wedge(Math.max(angle,a), b, r-.125,r+.125, 0x324e61);
      }
    });
  }
  for (let i = 0; i < 96; i++) {
    const a = DAY_ARC*i/96, width = i%4 ? .003 : .009;
    wedge(a-width, a+width, i%4 ? 4.52 : i%12 ? 4.28 : 4, 4.66, i%4 ? 0x618398 : 0xe0edf6);
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  geo.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return geo;
}

function clockFace(amount: string, time: string, result: DecisionKind, request?: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 768;
  const g = canvas.getContext("2d")!;
  const c = 384;
  const bg = g.createRadialGradient(c, c*.74, 0, c, c, c);
  bg.addColorStop(0, "#1d3b53");
  bg.addColorStop(.66, "#0f2539");
  bg.addColorStop(1, "#081626");
  g.fillStyle = bg;
  g.fillRect(0, 0, 768, 768);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.strokeStyle = "#516a7c";
  g.lineWidth = 2;
  for (const r of [175, 182, 264, 316]) {
    g.beginPath(); g.arc(c,c,r,0,DAY_ARC); g.stroke();
  }
  g.font = "bold 43px monospace";
  for (let h = 0; h < 24; h+=3) {
    const a = h / 24 * DAY_ARC;
    g.fillStyle = h%6 ? "#99b4c7" : "#e9f4ff";
    g.fillText(h === 0 ? "0" : String(h), c+225*Math.sin(a), c-225*Math.cos(a));
  }
  g.fillStyle = request ? "#b8d5ea" : "#" + dialColor[result].toString(16);
  g.font = "bold 34px monospace";
  g.fillText(request ? "REQUEST" : time, c, c-78, 242);
  g.fillStyle = "white";
  g.font = "bold 88px sans-serif";
  g.fillText(request ? "#"+request : amount, c, c+1, 299);
  g.font = "bold 29px monospace";
  g.fillStyle = "#bfd7e9";
  g.fillText(request ? amount + " SUI" : amount === "—" ? "CHECK PLAN" : "SUI LEFT", c, c+82, 265);
  if (request) {
    g.lineCap = "round";
    g.lineWidth = 9;
    g.strokeStyle = "#e2f1fa";
    for (const side of [-1,1]) {
      g.beginPath();
      g.moveTo(c + side*108,c-23);
      g.lineTo(c + side*132,c);
      g.lineTo(c + side*108,c+23);
      g.stroke();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 4;
  return texture;
}

function ClockCase({ source, angle }: { source: Group; angle: number }) {
  const { object, west, east } = useMemo(() => {
    const { object } = buildArchitecture(source);
    const west = object.getObjectByName("ClockRotorWest")!;
    const east = object.getObjectByName("ClockRotorEast")!;
    return { object, west, east };
  }, [source]);
  const invalidate = useThree(s => s.invalidate);
  useLayoutEffect(() => {
    west.rotation.z = angle;
    east.rotation.z = -angle;
    invalidate();
  }, [angle, east, west, invalidate]);
  return <primitive object={object} dispose={null}/>;
}

export function GateDial({ source }: { source: Group }) {
  const { selected, setOffset, jumpTo, staged } = usePlan();
  const { plan, row, now, offset } = useProjection();
  const { comparison } = useStages(staged);
  const strict = comparison?.strict.rows[selected]?.at;
  const flexible = comparison?.flexible.rows[selected]?.at;
  const tracks: Tracks | undefined = comparison && [
    strict == null ? null : strict - comparison.now, flexible == null ? null : flexible - comparison.now,
  ];
  const face = useRef<Group>(null);
  const hint=useRef<Mesh>(null);
  const { gl, invalidate } = useThree();
  const status = row?.decision.decision ?? "INSUFFICIENT_INFORMATION";
  const amount = row ? sui(comparison ? row.amount : row.before) : "—";
  const time = comparison ? "" : timeLabel(offset);
  const request = comparison ? selected + 1 : undefined;
  const texture = useMemo(() => clockFace(amount, time, status, request), [amount, time, status, request]);
  const bands = comparison ? [] : dialBands(plan?.frames ?? [], selected);
  const signature = JSON.stringify({bands,tracks});
  const geometry = useMemo(() => {
    const { bands, tracks } = JSON.parse(signature);
    return dialMesh(bands,tracks);
  }, [signature]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => () => { gl.domElement.style.cursor = ""; }, [gl]);

  function point(event:ThreeEvent<PointerEvent>){
    event.stopPropagation();
    if(!plan || !hint.current || !face.current) return;
    const p=face.current.worldToLocal(event.point.clone());
    const center=Math.hypot(p.x,p.y)<2.6;
    if(comparison) {
      hint.current.position.set(p.x<0?-1.67:1.67,0,.27);
      hint.current.scale.setScalar(.52);
    } else if(center) {
      hint.current.position.set(0,0,.25);
      hint.current.scale.setScalar(2.68);
    } else {
      const angle=pickTime(p.x,p.y,plan.frames.map(frame=>frame.at-now))/DAY*DAY_ARC;
      hint.current.position.set(Math.sin(angle)*5.08,Math.cos(angle)*5.08,.28);
      hint.current.scale.setScalar(.35);
    }
    hint.current.visible=true;
    gl.domElement.style.cursor="pointer";
    invalidate();
  }

  function select(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    if (event.delta > 5 || !plan || !face.current) return;
    const p = face.current.worldToLocal(new Vector3().copy(event.point));
    if (comparison) {
      adjacentRequest(p.x < 0 ? -1 : 1);
      return;
    }
    if (Math.hypot(p.x,p.y) < 2.6) {
      const first = plan.frames.find(f => f.rows[selected]?.counted);
      jumpTo(!offset && first ? first.at : now, now);
    } else {
      const choice = pickTime(p.x, p.y, plan.frames.map(f => f.at - now));
      if (plan.frames.some(f => f.at === now + choice)) jumpTo(now + choice, now);
      else setOffset(choice);
    }
  }

  return <group ref={face} position={DIAL}>
    <ClockCase source={source} angle={tracks ? ((tracks[0] ?? 0) - (tracks[1] ?? 0)) / DAY * DAY_ARC : offset/DAY*DAY_ARC}/>
    <mesh position={[0,0,-.32]} rotation={[Math.PI/2,0,0]} castShadow receiveShadow>
      <cylinderGeometry args={[5.79, 5.76, .45, 80]}/>
      <meshStandardMaterial color="#263c51" roughness={.43} metalness={.65}/>
    </mesh>
    <mesh>
      <circleGeometry args={[5.63,96]}/>
      <meshBasicMaterial map={texture} toneMapped={false}/>
    </mesh>
    <mesh geometry={geometry}><meshBasicMaterial vertexColors side={DoubleSide} toneMapped={false}/></mesh>
    <mesh>
      <torusGeometry args={[5.59,.081,8,96]}/>
      <meshStandardMaterial color="#ddbc82" metalness={.8} roughness={.33}/>
    </mesh>
    {tracks ? tracks.map((value, index) => value !== null &&
      <group key={index} rotation={[0,0,-value/DAY*DAY_ARC]}>
        <group position={[0,index ? 4.94 : 5.34,.23]}>
          <mesh rotation={[Math.PI/2,0,0]}>
            <cylinderGeometry args={[.29,.29,.14,16]}/>
            <meshStandardMaterial color="#1d3044" metalness={.5} roughness={.4}/>
          </mesh>
          <mesh position={[0,0,.09]} scale={index ? [.19,.19,.17] : [.245,.24,.2]}>
            {index ? <sphereGeometry args={[1,16,12]}/> : <octahedronGeometry/>}
            <meshBasicMaterial color={index ? flexibleColor : strictColor} toneMapped={false}/>
          </mesh>
        </group>
      </group>) : <group rotation={[0,0,-offset/DAY*DAY_ARC]} position={[0,0,.23]}>
      <mesh position={[0,4.25,0]}><boxGeometry args={[.13,2.12,.2]}/><meshBasicMaterial color="#fffde9" toneMapped={false}/></mesh>
      <mesh position={[0,5.45,0]} scale={[.29,.57,.23]}>
        <octahedronGeometry/><meshStandardMaterial color="#ffe9ad" emissive="#ffd38a" emissiveIntensity={.65}/>
      </mesh>
    </group>}
    <mesh ref={hint} visible={false} raycast={()=>{}}>
      <ringGeometry args={[.947,1,64]}/>
      <meshBasicMaterial color="#ffdda1" toneMapped={false} depthWrite={false}/>
    </mesh>
    <mesh position={[0,0,.56]} onClick={select} onPointerMove={point} onPointerOver={point}
      onPointerOut={() => {
        gl.domElement.style.cursor = "";
        if(hint.current) hint.current.visible=false;
        invalidate();
      }}>
      <circleGeometry args={[6,48]}/>
      <meshBasicMaterial colorWrite={false} depthWrite={false}/>
    </mesh>
  </group>;
}
