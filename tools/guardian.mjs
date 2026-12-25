// Build the articulated portrait with no runtime mesh generation.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { writeFile } from 'node:fs/promises';

let seed = 120;
function rand() {
  seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
  return seed / 4294967296;
}
const V = T.Vector3;
const root = new T.Group();
function group(parent,name,x=0,y=0,z=0){
  const g=new T.Group();
  g.name=name;
  parent.add(g);
  g.position.set(x,y,z);
  return g;
}
function mat(color, roughness=.66, metalness=0){
  return new T.MeshStandardMaterial({color,roughness,metalness});
}
const white=mat(0xf6fbff), blue=mat(0x5596cf),lip=mat(0x5392ce), deep=mat(0x214877),
  muzzle=mat(0xe0ecf1), black=mat(0x061222,.22), dark=mat(0x14253c),
  steel=mat(0x8ca7c3,.28,.68), orange=mat(0xff5421), shade=mat(0xc6320e);
orange.name='Accent'; shade.name='Fold';
const shine=mat(0xffffff);
shine.emissive.set(0xffffff);
function mesh(g,geo,m,x=0,y=0,z=0){
  const o=new T.Mesh(geo,m);
  g.add(o);
  o.position.set(x,y,z);
  return o;
}
const sphere=new T.SphereGeometry(1,32,20);
function oval(g,m,x,y,z,a,b,c){
  const o=mesh(g,sphere,m,x,y,z);
  o.scale.set(a,b,c);
  return o;
}
function box(g,m,x,y,z,a,b,c,r){
  return mesh(g,new RoundedBoxGeometry(a,b,c,3,r),m,x,y,z);
}
function line(g,m,coords,r){
  const path=new T.CatmullRomCurve3(coords.map(p=>new V(...p)));
  return mesh(g,new T.TubeGeometry(path,32,r,10,false),m);
}
// Curved locks with individually shaded roots, combed down along the surface.
const fur=mat(0xffffff);
fur.vertexColors=true;
fur.side=T.DoubleSide;
function coat(g,x,y,z,a,b,c,count,length,trim=false){
  oval(g,white,x,y,z,a,b,c);
  const positions=[], normals=[], colors=[], indices=[];
  for(let i=0;i<count;i++){
    const h=rand()*2-1, angle=rand()*2*Math.PI, radius=Math.sqrt(1-h*h);
    const u=Math.sin(angle)*radius, v=Math.cos(angle)*radius;
    if(trim && v>.49 && Math.abs(u)<.78 && h<.69 && h>-.72)continue;
    const p=new V(x+a*u,y+b*h,z+c*v);
    const n=new V(u/a,h/b,v/c).normalize();
    const tangent=new V(v,0,-u).normalize();
    const tuft=Math.sin(angle*18+h*11)*.14+rand()*.27;
    const down=new V(u*.41+tuft,h>.74&&trim?.17:-.83,v*.24-.13).normalize();
    const len=length*(.38+rand()*.85);
    const width=(rand()**3*.065+.019)*length/.25;
    const base=positions.length/3;
    const tint=.8+rand()*.21;
    for(let k=0;k<3;k++){
      const t=k*.5;
      const center=p.clone().addScaledVector(n,len*(.87*t-.29*t*t)-.017).addScaledVector(down,len*t*t);
      for(let side=-1;side<=1;side+=2){
        const vert=center.clone().addScaledVector(tangent,side*width*(1-t));
        const normal=n.clone().addScaledVector(tangent,side*.22).normalize();
        positions.push(...vert.toArray());
        normals.push(...normal.toArray());
        const l=tint*(.74+.26*Math.sqrt(t));
        colors.push(l*(.77+t*.23),l*(.9+t*.1),Math.min(1,l+.13));
      }
    }
    indices.push(base,base+1,base+2,base+1,base+3,base+2,base+2,base+3,base+4);
  }
  const geo=new T.BufferGeometry();
  for(const [name,data] of Object.entries({position:positions,normal:normals,color:colors})){
    geo.setAttribute(name,new T.Float32BufferAttribute(data,3));
  }
  geo.setIndex(indices);
  mesh(g,geo,fur);
}
const head=group(root,'Head',0,1.1,.1);
coat(head,0,0,0,1.05,1.12,.92,9200,.22,true);
coat(head,0,-.7,.29,.94,.51,.72,3300,.205);
box(head,muzzle,0,-.17,.69,1.56,1.54,.86,.395);
box(head,blue,0,.237,.782,1.63,.866,.82,.364);
for(const s of [-1,1]){
  const ear=group(head,'Ear'+s,s*1.026,.145,.19);
  ear.rotation.y=s*.53;
  oval(ear,blue,0,0,0,.266,.326,.18);
  oval(ear,deep,0,0,.115,.169,.23,.08);
  oval(ear,blue,-s*.04,-.066,.173,.11,.156,.053);
  const horn=group(head,'Horn'+s,s*.77,.83,.04);
  horn.rotation.z=-s*.63;
  mesh(horn,new T.ConeGeometry(.14,.43,32),blue,0,.123,0);
  oval(horn,blue,0,.306,0,.026,.04,.026);
  const socket=group(head,'Socket'+s,.363*s,.235,1.106);
  socket.rotation.y=.24*s;
  oval(socket,deep,0,0,0,.413,.35,.137);
  const eye=group(socket,'Eye'+s);
  oval(eye,white,0,0,.028,.382,.288,.149);
  const iris=group(eye,'Iris'+s,-s*.06,0,.138);
  oval(iris,black,0,0,0,.213,.232,.089);
  oval(iris,shine,-.064,.046,.085,.034,.034,.012);
  oval(iris,shine,.069,-.058,.083,.015,.015,.01);
  const lid=group(socket,'Lid'+s,0,.04,0);
  lid.rotation.z=.087*s;
  const upper=mesh(lid,new T.SphereGeometry(1,48,24,0,Math.PI*2,0,Math.PI/2),blue);
  upper.scale.set(.408,.309,.271);
  const edge=Array.from({length:13},(_,i)=>[.407*Math.cos(i*Math.PI/12),0,.272*Math.sin(i*Math.PI/12)]);
  line(lid,deep,edge,.022);
  line(socket,lip,edge.map(([x,,z])=>[x*.92,-.104-.11*z/.27,z*.53]),.041);
  oval(head,lip,s*.092,-.064,1.2,.102,.079,.095);
  oval(head,deep,s*.096,-.087,1.28,.038,.021,.026).rotation.z=s*.36;
}
oval(head,blue,0,.005,1.212,.106,.159,.099);
const mouth=[[-.66,-.335,.989],[-.49,-.373,1.086],[-.22,-.321,1.14],[0,-.323,1.146],[.22,-.321,1.14],[.49,-.373,1.086],[.66,-.335,.989]];
for(const s of [-1,1]){
  const coords=mouth.map(([x,y,z])=>[x,y+s*.06,z]);
  line(head,lip,coords,.082);
  for(const i of [0,6])oval(head,lip,...coords[i],.082,.082,.082);
}
line(head,deep,mouth.map(([x,y,z])=>[x,y,z+.078]),.018);
coat(root,0,-1.61,-.16,1.56,1.86,.86,4800,.24);
for(const s of [-1,1]){
  const arm=group(root,'Arm'+s,s*1.41,-.93,-.1);
  arm.rotation.z=s*.22;
  coat(arm,0,-.87,0,.56,1.38,.623,3100,.257);
  coat(arm,0,-2.43,0,.455,1.14,.5,1100,.21);
  oval(arm,blue,0,-3.52,0,.35,.456,.39);
  for(let i=-1;i<=2;i++)oval(arm,blue,0,-3.79,.159*i-.071,.216,.315,.099);
  oval(arm,blue,-s*.21,-3.49,.24,.18,.328,.164);
  coat(root,s*.664,-4.14,-.15,.595,1.971,.654,1400,.209);
  oval(root,blue,s*.694,-6,.111,.503,.29,.824);
  for(let i=-2;i<=2;i++)oval(root,blue,s*.694+i*.175,-6.063,.786-.054*i*i,.119,.161,.213);
}
// Expedition collar with rolled seams, ripstop piping and harness.
for(let i=0;i<3;i++){
  const ring=mesh(root,new T.TorusGeometry(1.024,.245,20,88),i===1?shade:orange,0,-.37+i*.166,.016);
  ring.rotation.set(1.39+i*.065,.158-i*.137,0);
  ring.scale.y=.848;
}
for(const s of [-1,1]){
  const strap=group(root,'Strap'+s,s*1.29,-1.16,.522);
  strap.rotation.z=-s*.219;
  strap.rotation.y=s*.31;
  box(strap,dark,0,0,0,.404,1.88,.244,.1);
  for(const edge of [-1,1])box(strap,black,edge*.16,0,.113,.032,1.73,.023,.011);
  box(strap,steel,0,.051,.145,.48,.394,.113,.05);
  box(strap,black,0,.051,.19,.404,.303,.081,.035);
  box(strap,orange,0,.051,.23,.31,.111,.028,.01);
  for(let j=0;j<5;j++)box(strap,steel,0,-.239-j*.073,.124,.25,.01,.008,.003);
}
const badge=group(root,'Badge',0,-.57,1.053);
mesh(badge,new T.CylinderGeometry(.252,.252,.092,48),steel).rotation.x=Math.PI/2;
mesh(badge,new T.CylinderGeometry(.226,.226,.095,48),dark,0,0,.01).rotation.x=Math.PI/2;
line(badge,shine,[[-.125,-.035,.07],[-.09,.052,.07],[0,.177,.07],[.09,.052,.07],[.125,-.035,.07],[.087,-.119,.07],[0,-.146,.07],[-.087,-.119,.07],[-.125,-.035,.07]],.016);
line(badge,shine,[[-.051,.1,.07],[-.05,.03,.07],[.07,-.042,.07],[.083,-.12,.07]],.016);
globalThis.FileReader=class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer(); this.onloadend();}
};
const bytes=await new GLTFExporter().parseAsync(root,{binary:true});
await writeFile('apps/web/public/models/lofi.glb',new Uint8Array(bytes));
