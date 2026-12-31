import { BufferGeometry, Float32BufferAttribute, Matrix4, Vector3, Color } from "three";
import { COUNCIL, GATE, framing, stations, type Point } from "./layout.ts";
import type { District } from "../lib/store.ts";

export const atelier: Record<District, string> = {
  gate:"ClockHall", tribunal:"Cloister", treasury:"TreasuryMint", execution:"Astrolabe",
  redteam:"Foundry", archive:"Scriptorium",
};

/** Keep the original instrument orientations. The ledger and execution
 * instruments face their cameras independently of the old export yaw. */
export const sites = [
  {id:"gate" as const, position:GATE, heading:0},
  {id:"tribunal" as const, position:COUNCIL, heading:0},
  ...stations.map(({id,position,rotationY})=>{
    const {pos}=framing(id,false,null,1);
    const heading = id==="execution" || id==="archive"
      ? Math.atan2(pos[0]-position[0],pos[2]-position[2]) : rotationY;
    return {id,position,heading};
  }),
];

export const avenues: { id: Exclude<District,"tribunal">; start: Point; end: Point; color: number }[] = [
  {id:"gate", start:[0,.17,39], end:[0,.17,6.6], color:0x94dafe},
  {id:"treasury", start:[-18,.16,6], end:[-8,.16,-2], color:0x8fd0f0},
  {id:"redteam", start:[8,.16,-2], end:[18,.16,6], color:0xee735b},
  {id:"archive", start:[-5,.16,2], end:[-14,.16,23], color:0xffb454},
  {id:"execution", start:[5,.16,2], end:[14,.16,23], color:0x43e0cf},
];

function placement(x:number,y:number,z:number,yaw:number,scale:number) {
  return new Matrix4().makeRotationY(yaw).scale(new Vector3(scale,scale,scale)).setPosition(x,y,z);
}
export function alpineLayout() {
  // Stable positions on every mount, including the no-motion and recovery views.
  let seed=92434;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  const towers: Matrix4[] = [], lamps: Matrix4[] = [];
  const groves: Matrix4[][] = [[],[],[],[]];
  // The south meridian is the gatehouse approach and must remain open.
  for (let i=1;i<10;i++) {
    const a=i*Math.PI/5;
    towers.push(placement(55.6*Math.sin(a),-.3,8+55.6*Math.cos(a),a,.93+random()*.44));
  }
  for (const side of [-1,1]) {
    for (let i=0;i<5;i++) {
      lamps.push(placement(side*5.34,.46,49+i*4.4,0,.93));
    }
    for (let i=0;i<6;i++) lamps.push(placement(side*2.06,0,8.9+i*5.08,0,.86));
  }
  for (const site of stations) {
    const [x,,z]=site.position;
    for (let i=0;i<8;i++) {
      const yaw=i*Math.PI/4;
      lamps.push(placement(x+Math.sin(yaw)*8.76,.03,z+Math.cos(yaw)*8.76,yaw,.81));
    }
  }
  for (let i=0;i<84;i++) {
    const a=(.04+.92*(i+.4*random())/84)*Math.PI*2;
    const radius=43+random()*9;
    const x=Math.sin(a)*radius, z=8+Math.cos(a)*radius;
    if (Math.abs(x)<18 && z>23) continue;
    if (stations.some(s=>Math.hypot(x-s.position[0],z-s.position[2])<10)) continue;
    groves[Math.floor(i/21)]!.push(placement(x,-.42,z,random()*6,.56+random()*1.13));
  }
  // Between outer buttresses, leaving the six camera corridors clear.
  for (const side of [-1,1]) {
    for (let i=0;i<10;i++) {
      const x=side*(21+random()*12), z=-8-random()*10;
      groves[side===1?1:2]!.push(placement(x,-.12,z,random()*6,.65+random()*.66));
    }
  }
  return {towers,lamps,groves};
}

export const alpine = alpineLayout();

/** A single sheet of ground inlays, with an interrupted outer compass ring,
 * radial pathways, dark recessed channels and brass sill plates. */
export function mosaic() {
  const vertices:number[]=[], colors:number[]=[];
  const pigment=new Color();
  function quad(x:number,z:number,i:number,k:number,w:number,h:number,tone:number,y:number) {
    pigment.setHex(tone);
    for (const [u,v] of [[-1,-1],[-1,1],[1,1],[-1,-1],[1,1],[1,-1]] as const) {
      vertices.push(x+i*w*u-k*h*v,y,z+k*w*u+i*h*v);
      colors.push(...pigment.toArray());
    }
  }
  function circle(x:number,z:number,r:number,w:number,color:number,n:number=96,phase=0,gap=0,y=.025) {
    for(let t=0;t<n;t++){
      const a=(t+phase)*Math.PI*2/n;
      const ca=Math.cos(a), sa=Math.sin(a);
      quad(x+r*ca,z+r*sa,ca,sa,w,r*Math.tan(Math.PI/n)*(1-gap),color,y);
    }
  }
  for (const [r,tone,size] of [[38.8,0x142b37,.44],[39.65,0xbf9760,.11],[40.2,0x8598a2,.12],
      [33.75,0x6a7e85,.19],[34.5,0xab8753,.05],[15.4,0x243b4e,.68],[16.4,0xceab72,.09]] as const) {
    circle(0,8,r,size,tone,120,0,.055);
  }
  for(let j=0;j<96;j++){
    const t=j*Math.PI/48, ca=Math.cos(t), sa=Math.sin(t);
    const major=j%8===0;
    quad(37.56*ca,8+37.56*sa,ca,sa,major?1.11:.45,major?.28:.14,major?0xcba36c:0x79929d,.05);
  }
  for (const {start,end,id} of avenues) {
    const x=(start[0]+end[0])/2,z=(start[2]+end[2])/2;
    const dx=end[0]-start[0],dz=end[2]-start[2];
    const length=Math.hypot(dx,dz),i=dx/length,k=dz/length;
    const width=id==="gate"?1.94:1.24;
    quad(x,z,i,k,length/2+.4,width,0x263c50,.056);
    quad(x,z,i,k,length/2+.4,.44,0x101b27,.067);
    for(const side of [-1,1]){
      for (const [offset,w,tint] of [[width,.13,0x788e9a],[width-.22,.036,0xe1b87d],[.48,.055,0xbb925e]] as const){
        quad(x-k*offset*side,z+i*offset*side,i,k,length/2,w,tint,.075);
      }
    }
  }
  for(const {id,position:[x,,z]} of sites){
    if(id==="gate")continue;
    const rad=id==="tribunal"?14.1:8.7;
    circle(x,z,rad,.55,0x1c3448,40,.5,.025,.042);
    circle(x,z,rad-.78,.105,0xc18d57,40,.5,0,.042);
    circle(x,z,rad+.7,.078,0x74848d,40,.5,0,.042);
    for(let i=0;i<16;i++) {
      const t=i*Math.PI/8, ca=Math.cos(t),sa=Math.sin(t);
      quad(x+ca*rad,z+sa*rad,ca,sa,.43,.19,i%2===1?0xa1b4bc:0xcd9956,.076);
    }
  }
  const geo=new BufferGeometry();
  geo.setAttribute("position",new Float32BufferAttribute(vertices,3));
  geo.setAttribute("color",new Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
