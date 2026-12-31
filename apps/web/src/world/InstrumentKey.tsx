import { useEffect, useMemo, useRef, useState } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { CanvasTexture, Group, Shape, ShapeGeometry, SRGBColorSpace } from "three";
import { useSceneFrame } from "./SceneTime";
import type { Point } from "./layout";

/** Draw an inscription once. The map is never uploaded or serialized. */
export function inscription(width:number, height:number, paint:(g:CanvasRenderingContext2D) => void) {
  const face = document.createElement("canvas");
  face.width = width; face.height = height;
  const g = face.getContext("2d")!;
  g.textAlign="center"; g.textBaseline="middle";
  paint(g);
  const map = new CanvasTexture(face);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function usePick(choose:()=>void) {
  const canvas = useThree(s => s.gl.domElement);
  const [hover,setHover] = useState(false);
  useEffect(() => {
    if (!hover) return;
    canvas.style.cursor = "pointer";
    return () => { canvas.style.cursor = ""; };
  },[canvas,hover]);
  const events = {
    onClick: (e:ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (e.delta < 5) choose();
    },
    onPointerOver: (e:ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); },
    onPointerOut: () => setHover(false),
  };
  return { hover,events };
}

function blank(w:number,h:number) {
  const c = Math.min(w,h)*.19;
  const s = new Shape();
  const x = w/2, y = h/2;
  s.moveTo(c-x, -y);
  s.lineTo(x-c,-y); s.lineTo(x,c-y);
  s.lineTo(x,y-c); s.lineTo(x-c,y);
  s.lineTo(c-x,y); s.lineTo(-x,y-c);
  s.lineTo(-x,c-y); s.closePath();
  return s;
}

type KeyProps = {
  x:number; y:number; z:number;
  width:number; height:number;
  active:boolean;
  select:()=>void;
  label:string;
  line?:string;
  mark?:"match"|"different";
  rotation?:Point;
};
const milling = {depth:.18,bevelSegments:2,bevelThickness:.045,bevelSize:.048};

export function InstrumentKey({x,y,z,width,height,active,select,label,line,mark,rotation}: KeyProps) {
  const {hover,events} = usePick(select);
  const key = useRef<Group>(null);
  const casing = useMemo(() => blank(width-.1,height-.1),[width,height]);
  const enamel = useMemo(() => {
    const w=width-.15, h=height-.15;
    const geo = new ShapeGeometry(blank(w,h));
    const uv=geo.getAttribute("uv");
    for (let i=0; i<uv.count; i++) uv.setXY(i,.5+uv.getX(i)/w,.5+uv.getY(i)/h);
    return geo;
  },[width,height]);
  const filled = active || hover;
  const map = useMemo(() => {
    const w=400, h=Math.round((height-.15)*w/(width-.15));
    const ink=filled ? "#122e41" : "#f5f2dc";
    const accent=filled ? "#825121" : "#e7c080";
    return inscription(w,h,g => {
      const bg=g.createLinearGradient(0,0,0,h);
      bg.addColorStop(0, filled?"#ffefbe":"#2c495f");
      bg.addColorStop(.45,filled?"#edc882":"#122c40");
      bg.addColorStop(1,filled?"#d49b59":"#0a1b2a");
      g.fillStyle=bg;
      g.fillRect(0,0,w,h);
      g.strokeStyle=filled ? "#ac7740" : "#61829c";
      g.lineWidth=4;
      g.strokeRect(15,11,w-30,h-22);
      const scale = Math.min(w*.43, line ? h*.48 : h*.5);
      g.fillStyle=ink;
      g.font="bold "+Math.min(scale,label.length>3 ? 69 : 180)+"px sans-serif";
      g.fillText(label,w/2,h*(line ? .64 : .52),w-60);
      if (line) {
        g.font="bold "+Math.min(57,h*.25)+"px monospace";
        g.fillStyle=accent;
        g.fillText(line,w/2,h*.25,w-48);
      }
      if (mark) {
        const match = mark==="match";
        g.save();
        g.translate(w*.5,h*.825);
        g.beginPath();
        g.fillStyle=match?"#61e2c2":"#ff9764";
        g.arc(0,0,29,0,Math.PI*2); g.fill();
        g.strokeStyle="#0c2d3f";g.lineWidth=8;g.lineCap="round";
        g.beginPath();
        if (match) { g.moveTo(-13,0);g.lineTo(-4,10);g.lineTo(13,-11); }
        else { g.moveTo(0,-15);g.lineTo(0,2);g.moveTo(0,13);g.lineTo(0,14); }
        g.stroke(); g.restore();
      }
    });
  },[width,height,filled,label,line,mark]);
  useEffect(() => () => map.dispose(),[map]);
  useEffect(() => () => enamel.dispose(),[enamel]);
  useSceneFrame((_,dt,motion) => {
    const n = key.current;
    if (!n) return;
    const goal = active ? -.08 : hover ? .10 : 0;
    n.position.z += (goal-n.position.z)*(motion ? 1-Math.exp(-19*dt) : 1);
  });
  return <group position={[x,y,z]} rotation={rotation}>
    <group ref={key} {...events}>
      <mesh position={[0,0,-.18]}>
        <extrudeGeometry args={[casing,milling]}/>
        <meshStandardMaterial color={filled ? "#f2c28a" : "#b48854"} roughness={.32} metalness={.72}/>
      </mesh>
      <mesh geometry={enamel} position={[0,0,.05]}>
        <meshBasicMaterial map={map} toneMapped={false}/>
      </mesh>
    </group>
  </group>;
}
