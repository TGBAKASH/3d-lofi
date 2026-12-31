import { BufferGeometry, Color, Float32BufferAttribute, Uint16BufferAttribute } from "three";
import type { AgentId } from "../lib/store.ts";
import type { Point } from "./layout.ts";

interface Livery {
  fur:number;
  furShadow:number;
  trim:number;
  cloth:number;
  eyes:number;
  brow:number;
}

const palette:Record<AgentId,Livery>={
  GLACIER:  {fur:0xe6f5ff,furShadow:0x86a8c5,trim:0xeac389,cloth:0x215387,eyes:0x69e4ff,brow:.01},
  SENTINEL: {fur:0x556270,furShadow:0x25304a,trim:0xe7a984,cloth:0xa32934,eyes:0xff4f42,brow:.068},
  ROUTER:   {fur:0xacbec8,furShadow:0x506778,trim:0xf4bb55,cloth:0x785334,eyes:0xffb13a,brow:.032},
  RIPPLE:   {fur:0x8be2dd,furShadow:0x318f9d,trim:0xebddac,cloth:0x164d60,eyes:0x5cffdb,brow:-.01},
  ARCHIVIST:{fur:0xf3e4c3,furShadow:0xb89069,trim:0xfad784,cloth:0x80394b,eyes:0xffca72,brow:-.025},
};

/** Portrait detail follows the original head and torso bones. A single
 * vertex-colour batch holds the tapered fur clumps, fitted mask and cowl.
 * All heights, widths and tailoring are in the local Blender rest pose. */
export function guardianMantle(id:AgentId,height:number,width:number,lean:number,head:number,chest:number){
  const {fur,furShadow,trim,cloth,eyes,brow}=palette[id];
  const mask=0x122033;
  const vertices:number[]=[], colors:number[]=[], bones:number[]=[], weights:number[]=[];
  const pigment=new Color();
  let bone=head;
  function face(a:Point,b:Point,c:Point,tint:number,light=1){
    pigment.setHex(tint).multiplyScalar(light);
    for(const p of [a,b,c]){
      vertices.push(...p);
      colors.push(pigment.r,pigment.g,pigment.b);
      bones.push(bone,0,0,0); weights.push(1,0,0,0);
    }
  }
  const headY=2.74*height,headZ=.18+lean*1.4;
  // A raised, bevel-edged polygon. Author in frontal elevation, positive
  // relief towards the viewer. Rewind mirrored outlines before lofting.
  function facet(tint:number, outline:Point[],rise:number,back:number,brightness=1){
    const area=outline.reduce((a,p,i)=>{
      const q=outline[(i+1)%outline.length]!;
      return a+p[0]*q[1]-p[1]*q[0];
    },0);
    if(area<0) outline.reverse();
    const center:Point=[0,0,rise];
    for(const p of outline) {
      p[1]+=headY; p[2]+=headZ;
      center[0]+=p[0]/outline.length;
      center[1]+=p[1]/outline.length;
      center[2]+=p[2]/outline.length;
    }
    for(const [i,a] of outline.entries()){
      const b=outline[(i+1)%outline.length]!;
      face(a,b,center,tint,brightness);
      if(!back) continue;
      const p:Point=[a[0]*.92,a[1],a[2]-back];
      const q:Point=[b[0]*.92,b[1],b[2]-back];
      face(p,q,b,tint,.62*brightness);
      face(p,b,a,tint,.62*brightness);
    }
  }
  // Tapered crown, temple and jaw locks. Varied lengths read from the
  // silhouette as well as in profile with the head turned toward the cursor.
  const beard=id==="ARCHIVIST"?.18:id==="GLACIER"?.095:.025;
  for(const s of [-1,1]){
    for(let i=0;i<4;i++){
      const x=.12+i*.072, y=.41-.022*i;
      const leanOut=.03+.027*i;
      const z=.27-i*.031;
      facet(i%2 ? fur : furShadow,[
        [s*(x-.13),y-.16,z+.1],[s*(x+.08),y-.16,z-.01],
        [s*(x+.1),y+.014,z-.13],[s*(x+leanOut),y+.135+.032*(i%2),z-.14],
        [s*(x-.067),y+.018,z+.02],
      ],.068,.18);
    }
    for(let i=0;i<4;i++){
      const x=.35-.044*i,y=.135-i*.105,z=.245+i*.046;
      facet(i%2 ? furShadow:fur,[
        [s*(x-.1),y+.07,z+.095],[s*(x+.062),y+.085,z],
        [s*(x+.205-i*.018),y-.075-i*.033,z-.074],
        [s*(x+.028),y-.14,z+.04],[s*(x-.097),y-.072,z+.12],
      ],.083,.19);
    }
    for(let i=0;i<3;i++){
      const x=.052+.084*i,y=-.165+.02*i,z=.478-i*.022;
      facet(i%2 ? furShadow:fur,[
        [s*(x-.083),y+.023,z],[s*(x+.07),y+.065,z-.018],
        [s*(x+.087),y-.05,z-.009],[s*(x+.025+i*.035),y-.24-beard+.025*i,z-.046],
        [s*(x-.065),y-.07,z],
      ],.082,.16);
    }
    // A broad charcoal eye socket conceals the simplified far-view eyes.
    // The narrow inset lens sits proud of the sculpted brow, even on turns.
    facet(mask,[
      [s*.012,.082,.58],[s*.12,.17,.571],[s*.335,.157+brow,.433],
      [s*.31,-.015+brow*.5,.452],[s*.175,-.075,.514],[s*.076,-.03,.548],
    ],.063,.095);
    const slope=brow*.57;
    const lower=id==="SENTINEL"?.028:.006;
    facet(eyes,[
      [s*.077,.065,.602],[s*.124,.095,.607],[s*.236,.088+slope,.575],
      [s*.21,lower+slope,.568],[s*.136,lower,.601],[s*.092,.028,.606],
    ],.016,.015,2.3);
    if(id!=="SENTINEL"){
      facet(0x0d2230,[
        [s*.127,.051,.625],[s*.152,.092,.626],[s*.175,.05,.617],[s*.149,.012,.624],
      ],.004,0);
      facet(0xfff8dd,[
        [s*.111,.078,.632],[s*.127,.09,.634],[s*.142,.07,.633],[s*.122,.057,.633],
      ],.002,0,3);
    }
    facet(fur,[
      [s*.015,.132,.602],[s*.089,.237,.55],[s*.262,.248+brow,.423],
      [s*.389,.194+brow,.322],[s*.26,.124+brow,.526],[s*.116,.113,.603],
    ],.107,.071);
    facet(furShadow,[
      [s*.29,.075,.503],[s*.4,.159,.32],[s*.476,-.088,.318],
      [s*.286,-.124,.47],[s*.226,-.06,.535],
    ],.047,.092);
    // Forward cheeks, paired tusks and a tapered bridge.
    facet(fur,[
      [s*.019,-.086,.535],[s*.113,-.057,.552],[s*.248,-.085,.506],
      [s*.193,-.19,.542],[s*.032,-.194,.538],
    ],.069,.11);
    facet(0xfff2d2,[
      [s*.148,-.212,.545],[s*.186,-.143,.587],
      [s*.221,-.062,.591],[s*.232,-.176,.546],[s*.206,-.224,.533],
    ],.032,.04);
    if((id==="ROUTER" && s===1) || id==="ARCHIVIST"){
      const r=id==="ROUTER"?.116:.104;
      const lens=(a:number,k:number):Point=>[
        s*(.152+Math.cos(a)*k), .049+Math.sin(a)*k, .63-Math.cos(a)*.03,
      ];
      for(let i=0;i<14;i++){
        const a=i*Math.PI/7,b=a+Math.PI/7;
        facet(trim,[lens(a,r),lens(b,r),lens(b,r-.02),lens(a,r-.02)],.009,.023);
      }
    }
  }
  facet(0x223045,[
    [-.107,-.05,.611],[-.059,.019,.601],[.059,.019,.601],[.107,-.05,.611],
    [.069,-.106,.616],[0,-.131,.611],[-.069,-.106,.616],
  ],.074,.086);
  facet(mask,[[-.146,-.167,.572],[0,-.149,.62],[.146,-.167,.572],[0,-.179,.607]],.01,.015);
  facet(cloth,[[-.095,.293,.47],[0,.427,.394],[.095,.293,.47],[0,.164,.614]],.079,.095);
  facet(trim,[[-.045,.301,.528],[0,.373,.474],[.045,.301,.528],[0,.226,.602]],.03,.02);
  // A heavy wool collar with two woven stripes follows the torso, not the
  // jaw. The front dips at the sternum, clear of the evidence crystal.
  bone=chest;
  const yoke=(angle:number,level:number,offset:number):Point=>{
    const front=Math.cos(angle);
    const x=(.697+offset+.052*(1-level))*Math.sin(angle)*width;
    const y=(2.372+.235*level)*height-.198*Math.max(0,front)**3+.035*Math.sin(angle*2);
    const z=.105+lean+(.602+offset+.049*(1-level))*front;
    return [x,y,z];
  };
  const bands=[
    [0,-.026,cloth],[.07,.021,cloth],[.142,.036,trim],[.213,.032,cloth],
    [.445,.056,cloth],[.56,.037,cloth],[.7,.035,cloth],[.9,.032,cloth],[1,-.01,cloth],[1.01,-.25,cloth],
  ] as const;
  for(let i=0;i<28;i++){
    const a=i*Math.PI/14, b=a+Math.PI/14;
    for(let k=1;k<bands.length;k++){
      const [low,m,tint]=bands[k-1]!, [high,n]=bands[k]!;
      const p=yoke(a,low,m),q=yoke(b,low,m),r=yoke(b,high,n),s=yoke(a,high,n);
      const shade=k===5 || k===6 ? .62:1;
      face(p,q,r,tint,shade);face(p,r,s,tint,shade);
    }
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute("position",new Float32BufferAttribute(vertices,3));
  geometry.setAttribute("color",new Float32BufferAttribute(colors,3));
  geometry.setAttribute("skinIndex",new Uint16BufferAttribute(bones,4));
  geometry.setAttribute("skinWeight",new Float32BufferAttribute(weights,4));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
