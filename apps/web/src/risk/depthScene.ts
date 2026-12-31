import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { MAX_DEPTH_COLUMNS as MAX, type DisplayColumn } from "./depth";

interface View { cols:DisplayColumn[]; focused:number; motion:boolean; elevation:boolean }
const zero = new THREE.Vector3(0,0,0);
const easeIn = (t:number) => t*t*(3-2*t);
const geometryWidth = 10;
const height = 3.5;
const depth = 2.48;
const color = {
  used: 0x53eace, left:0x649bc1, rail:0xb3c9d5, pedestal:0x203c56, collar:0x84acbd,
  bronze:0xff9561, base:0x132c40, dark:0x12283f, white:0xffffff,
};

/** One camera, a physical depth model and a single picker. Instanced bars
 * keep the number of draws fixed. Only input and the short transition draw. */
export function openDepthScene(canvas:HTMLCanvasElement, initial:View,
  focus:(i:number)=>void, lost:()=>void, peek:(i?:number)=>void) {
  const renderer = new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:"low-power"});
  renderer.setClearColor(0x071f33,0);
  renderer.setPixelRatio(Math.min(1.65, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const camera = new THREE.OrthographicCamera(-7,7,3,-3,.1,90);
  const scene = new THREE.Scene();
  const atmosphere = new THREE.HemisphereLight(0xe2f5ff,0x365172,1.36);
  const key = new THREE.DirectionalLight(0xf9fbff,2.05);
  key.position.set(-2,6,4);
  const rim=new THREE.DirectionalLight(0x9edbff,2.15);
  rim.position.set(5,4,-6);
  scene.add(key,rim,atmosphere);

  const staticGeo = new RoundedBoxGeometry(1,1,1,2,.055);
  const block = new RoundedBoxGeometry(1,1,1,2,.032);
  const squared = new THREE.BoxGeometry(1,1,1);
  const materials = new Set<THREE.Material>();
  const body = new THREE.MeshStandardMaterial({metalness:.34,roughness:.43});
  const glass = new THREE.MeshStandardMaterial({metalness:.17,roughness:.26});
  const bronze = new THREE.MeshStandardMaterial({metalness:.38,roughness:.22});
  const scratch = new THREE.Object3D();
  const paint = new THREE.Color();
  const instances: THREE.InstancedMesh[] = [];
  function batch(geometry:THREE.BufferGeometry,mat:THREE.Material,cap:number) {
    materials.add(mat);
    const mesh = new THREE.InstancedMesh(geometry,mat,cap);
    mesh.count=0;
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3*cap),3);
    scene.add(mesh); instances.push(mesh);
    return mesh;
  }
  function put(mesh:THREE.InstancedMesh,x:number,y:number,z:number,sx:number,sy:number,sz:number,c:number) {
    if(sx<=0||sy<=0||sz<=0) return;
    scratch.position.set(x,y,z); scratch.scale.set(sx,sy,sz); scratch.updateMatrix();
    const id=mesh.count++;
    mesh.setMatrixAt(id,scratch.matrix);
    mesh.setColorAt(id,paint.setHex(c));
  }
  const frame=batch(staticGeo,body,12), markings=batch(squared,bronze,190);
  const bars=batch(block,glass,MAX*2);
  const guides=batch(squared,new THREE.MeshBasicMaterial({transparent:true,opacity:.87}),MAX*13+20);
  const tiles=batch(staticGeo,body,MAX+8);
  const grid=batch(squared,new THREE.MeshBasicMaterial({transparent:true,opacity:.37}),MAX*8+32);
  const cursor=batch(squared,new THREE.MeshBasicMaterial(),29);
  const picker=batch(squared,new THREE.MeshBasicMaterial({visible:false}),MAX);
  // A pair of segments per price group separates the surviving quantity
  // above and below the price limit. No quantity means no painted segment.
  const strips=batch(squared,new THREE.MeshBasicMaterial(),MAX*2);

  // Inset steel bed, engraved indices and a graduated front rule.
  put(frame,0,-.43,0,11.1,.34,3.32,color.base);
  put(frame,0,-.25,0,11.04,.09,3.25,color.collar);
  put(frame,0,-.14,0,10.91,.19,3.17,color.pedestal);
  for(const side of [-1,1]) {
    put(frame,0,-.06,side*1.49,10.89,.095,.1,color.rail);
    put(frame,side*5.32,-.05,0,.16,.14,2.95,color.rail);
    put(frame,side*5.32,-.44,0,.22,.47,3.21,color.dark);
    for(const z of [-1.48,1.48]) put(markings,side*5.32,.015,z,.18,.035,.13,color.bronze);
    for(let i=0;i<=50;i++){
      put(markings,-5+i*.2,-.105,side*1.59,.016,i%5===0?.138:.057,.016,i%10===0?color.bronze:color.rail);
    }
  }
  for(let i=1;i<=4;i++) {
    put(grid,0,i*height/4,-1.45,10.48,.009,.009,color.rail);
    for(const side of [-1,1])put(grid,side*5.21,i*height/4,-1.45,.09,.024,.024,color.white);
  }
  for(const side of [-1,1]) put(grid,side*5.21,height/2,-1.45,.012,height,.012,color.rail);

  let view=initial, last=initial, from=initial.cols, current=initial.cols;
  let high=initial.elevation?1:0, startHigh=high, pending=0, complete=true, start=0;
  let width=1,pixels=1, disposed=false, onScreen=true, hovered:number|undefined;
  function boxLines(mesh:THREE.InstancedMesh,x:number,lo:number,hi:number,w:number,d:number,line:number,c:number) {
    for(const side of [-1,1]) {
      for(const z of [-1,1]){
        put(mesh,x+side*w/2,(lo+hi)/2,z*d/2,line,hi-lo,line,c);
      }
      for(const y of [lo,hi]){
        put(mesh,x,y,side*d/2,w,line,line,c);
        put(mesh,x+side*w/2,y,0,line,line,d,c);
      }
    }
  }
  function show(now:number) {
    pending=0;
    if(disposed||!onScreen||document.hidden||pixels<2||width<2)return;
    const duration = view.cols.some(col=>col.checkpoint) && startHigh===Number(view.elevation) ? 165 : 430;
    const t = complete || !view.motion ? 1 : Math.max(0,Math.min(1,(now-start)/duration));
    const u=easeIn(t);
    high=startHigh+(Number(view.elevation)-startHigh)*u;
    const aspect=width/pixels;
    camera.position.set(-5.1*(1-high),8.2+9*high,19-6*high);
    camera.lookAt(0,1.42-.35*high,0); camera.updateMatrixWorld();
    // Fit all eight extremities to the orthographic view, leaving a clean
    // margin at every card ratio. Keep price order left to right.
    let radius=0;
    for(const x of [-5.75,5.75])for(const y of [-.72,3.76])for(const z of [-1.75,1.75]){
      const v=zero.set(x,y,z).applyMatrix4(camera.matrixWorldInverse);
      radius=Math.max(radius,Math.abs(v.y),Math.abs(v.x)/aspect);
    }
    camera.top=radius;camera.bottom=-radius;
    camera.left=-radius*aspect;camera.right=radius*aspect;
    camera.updateProjectionMatrix();
    for (const mesh of [bars,guides,tiles,cursor,picker,strips]) mesh.count=0;
    const pitch=geometryWidth/view.cols.length;
    const w=pitch*.89;
    current=view.cols.map((col,i)=>{
      const a = from[i]??col;
      const blend=(n:number, end:number) => n + (end-n)*u;
      const usedHeight=blend(a.usedHeight,col.usedHeight);
      const remainingHeight=blend(a.remainingHeight,col.remainingHeight);
      const totalHeight=blend(a.totalHeight,col.totalHeight);
      const x=(i-(view.cols.length-1)/2)*pitch;
      const used=height*usedHeight,unused=height*remainingHeight;
      const top=height*totalHeight;
      const focus=i===view.focused;
      put(tiles,x,-.014,0,w*1.045,.052,depth+.18,focus?color.bronze:color.dark);
      if(col.priceBand){
        const pass=w*col.priceBand.ratio, below=w-pass;
        put(strips,x-below/2,-.013,1.555,pass,.095,.13,color.used);
        put(strips,x+pass/2,-.013,1.555,below,.095,.13,color.bronze);
      }
      put(bars,x,used/2+.02,0,w,used,depth,focus?0x77ffdf:color.used);
      put(bars,x,used+unused/2+.02,0,w,unused,depth,focus?0x95cbea:color.left);
      if(col.checkpoint) {
        // Mark only the current fill boundary, never alter a column's scale.
        const ink=col.checkpoint.exceeds?0xff9968:color.white;
        put(cursor,x,used+.018,depth/2+.04,w,.14,.04,color.dark);
        put(cursor,x,used+.018,depth/2+.068,w*.96,.075,.025,ink);
        put(cursor,x,used+.018,depth/2+.095,Math.min(w*.43,.23),.22,.028,ink);
      }
      if(top-used-unused>.01) boxLines(guides,x,used+unused+.025,top+.025,w,depth,.023,color.bronze);
      if(focus) {
        boxLines(cursor,x,.018,top+.046,w+.06,depth+.07,.016,0xf9faf6);
        put(cursor,x,.02,1.4,w*.65,.08,.145,color.white);
      } else if (hovered===i) boxLines(cursor,x,.018,top+.042,w+.05,depth+.06,.021,0xf4ca8d);
      const hitH=Math.max(top,.42);
      put(picker,x,hitH/2,0,pitch*.995,hitH,depth+.1,0xffffff);
      return {...col,usedHeight,remainingHeight,totalHeight};
    });
    for(const m of instances){m.instanceMatrix.needsUpdate=true;m.instanceColor!.needsUpdate=true;}
    picker.computeBoundingSphere();
    renderer.render(scene,camera);
    complete=t===1;
    if(!complete) draw();
  }
  function draw() {
    if(!pending && !disposed && onScreen && !document.hidden)pending=requestAnimationFrame(show);
  }
  const resize=new ResizeObserver(([entry])=>{
    if(!entry)return;
    width=entry.contentRect.width;pixels=entry.contentRect.height;
    if(width>1&&pixels>1){renderer.setSize(width,pixels,false);draw();}
  });
  resize.observe(canvas);
  const intersection=new IntersectionObserver(([entry])=>{onScreen=!!entry?.isIntersecting; if(onScreen)draw();});
  intersection.observe(canvas);
  const select = new THREE.Raycaster();
  function pick(e:PointerEvent) {
    const box=canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    select.setFromCamera(new THREE.Vector2( (e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2),camera);
    return select.intersectObject(picker,false)[0]?.instanceId;
  }
  function hover(id?:number) {
    if (hovered===id) return;
    hovered=id;
    peek(id);
    draw();
  }
  function move(e:PointerEvent) {
    if (e.isPrimary && e.pointerType!=="touch" && !e.buttons) hover(pick(e));
  }
  const leave=()=>hover();
  function pointer(e:PointerEvent) {
    if(!e.isPrimary || e.button!==0)return;
    const id=pick(e);
    leave();
    if(id!==undefined)focus(id);
  }
  const visibility=()=>{ if(!document.hidden)draw(); };
  document.addEventListener("visibilitychange",visibility);
  canvas.addEventListener("pointerup",pointer);
  canvas.addEventListener("pointermove",move);
  canvas.addEventListener("pointerleave",leave);
  canvas.addEventListener("pointercancel",leave);
  canvas.addEventListener("webglcontextlost",lost);
  return {
    update(next:View){
      if (last.cols!==next.cols||last.elevation!==next.elevation) {
        leave();
        from=current.length===next.cols.length?current:next.cols;
        complete=!next.motion;
        start=performance.now();startHigh=high;
      }
      last=view=next;draw();
    },
    close(){
      disposed=true;cancelAnimationFrame(pending);
      document.removeEventListener("visibilitychange",visibility);
      canvas.removeEventListener("pointerup",pointer);
      canvas.removeEventListener("pointermove",move);
      canvas.removeEventListener("pointerleave",leave);
      canvas.removeEventListener("pointercancel",leave);
      canvas.removeEventListener("webglcontextlost",lost);
      resize.disconnect();intersection.disconnect();
      for(const m of instances)m.dispose();
      for(const g of [staticGeo,block,squared])g.dispose();
      for(const m of materials)m.dispose();
      renderer.dispose();
    },
  };
}
