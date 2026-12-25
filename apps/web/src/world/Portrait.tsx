import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useLoader } from '@react-three/fiber';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';

export const team = [
  ['GLACIER', 'Proposal lead', '#ff581a'],
  ['SENTINEL', 'Policy inspector', '#e51d48'],
  ['ROUTER', 'Route analyst', '#ffb100'],
  ['RIPPLE', 'Independent reviewer', '#00ac92'],
  ['ARCHIVIST', 'Evidence keeper', '#7951ff'],
] as const;

interface Pose {
  yaw: number;
  x: number;
  y: number;
  spin: number;
  dragging: boolean;
  wave: number;
}
interface Props {
  index: number;
  motion: boolean;
  full: boolean;
  pose: Pose;
}
function Guardian({index, motion, full, pose, ready}: Props & {ready: () => void}) {
  const {scene} = useLoader(GLTFLoader, '/models/lofi.glb');
  const rig = useMemo(() => {
    const get = (name:string) => scene.getObjectByName(name)!;
    const layers = new Map<string, THREE.MeshStandardMaterial>();
    scene.traverse(o => {
      if(o instanceof THREE.Mesh) layers.set(o.material.name, o.material);
    });
    return {
      head:get('Head'),
      eyes:[-1,1].map(s=>({lid:get('Lid'+s), pupil:get('Iris'+s), side:s, arm:get('Arm'+s)})),
      accent: layers.get('Accent')!,
      shadow: layers.get('Fold')!,
    };
  },[scene]);
  const tint = useMemo(()=>new THREE.Color(team[index]![2]),[index]);
  const previous = useRef(index);
  const turn = useRef(0);
  const zoom = useRef(0);
  useEffect(()=>{
    turn.current += Math.sign(index-previous.current)*Math.PI*2;
    previous.current=index;
    ready();
  },[index,ready]);
  useFrame(({camera,clock,size},delta)=>{
    const dt=Math.min(delta,.1);
    const t=motion ? clock.elapsedTime : 0;
    const ease=motion ? 1-Math.exp(-dt*6) : 1;
    const lerp=THREE.MathUtils.lerp;
    zoom.current=lerp(zoom.current,full?1:0,ease);
    const z=zoom.current;
    const ratio=size.width/size.height;
    camera.rotation.set(0,0,0);
    const compact=window.innerWidth<=720 || window.innerWidth<=window.innerHeight;
    camera.position.set(0,lerp(compact?.5:.86,-1.95,z),lerp(Math.max(8,5.6/ratio),Math.max(compact?17:21,10/ratio),z));
    if (motion && !pose.dragging) pose.yaw+=pose.spin*dt;
    pose.spin*=Math.exp(-dt*5);
    pose.wave=Math.max(0,pose.wave-dt);
    const wave=motion?Math.sin(pose.wave*Math.PI):0;
    scene.position.y=Math.sin(t*1.7)*.028;
    scene.rotation.y=lerp(scene.rotation.y,pose.yaw+turn.current-.29+.05*Math.sin(t*.92),ease);
    rig.head.rotation.y=lerp(rig.head.rotation.y,-.03+pose.x*.23+.06*Math.sin(t*.68),ease);
    rig.head.rotation.x=lerp(rig.head.rotation.x,-.045+pose.y*.17+.028*Math.cos(t*1.42)+wave*.17,ease);
    rig.head.rotation.z=.047*Math.cos(t*.93)-wave*.24;
    rig.accent.color.lerp(tint,ease);
    rig.shadow.color.copy(rig.accent.color).multiplyScalar(.51);
    const blink = motion ? Math.pow(Math.max(0,Math.cos(t*1.61+2)),165) : 0;
    for(const {side,lid,pupil,arm} of rig.eyes){
      lid.rotation.x=.04+blink*1.59-wave*.37;
      pupil.position.x=lerp(pupil.position.x,-side*.055+pose.x*.061,ease);
      pupil.position.y=lerp(pupil.position.y,-.025-pose.y*.046,ease);
      arm.rotation.x=.075*Math.sin(t*1.35+side);
      arm.rotation.z=side*(.22+.03*Math.sin(t*1.7)+(side===1?wave*1.97:0));
    }
  });
  return <primitive object={scene} dispose={null}/>;
}

function Snow(){
  const points=useRef<THREE.Points>(null);
  const data=useMemo(()=>Float32Array.from({length:1200},()=>Math.random()*12-6),[]);
  useFrame(({clock},delta)=>{
    const pos=points.current!.geometry.attributes.position!;
    for(let i=0;i<pos.count;i++){
      const y=pos.getY(i)-Math.min(delta,.05)*(.42+i%7*.124);
      pos.setY(i,y< -6?6:y);
      pos.setX(i,pos.getX(i)+Math.sin(clock.elapsedTime+i)*delta*.17);
    }
    pos.needsUpdate=true;
  });
  return <points ref={points}><bufferGeometry><bufferAttribute attach="attributes-position" args={[data,3]}/></bufferGeometry>
    <pointsMaterial size={.026} transparent opacity={.72} depthWrite={false}/></points>;
}
class Fallback extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?null:this.props.children;}
}
export function Portrait(props:Omit<Props,'pose'>){
  const [ready,setReady]=useState(false);
  const markReady=useMemo(()=>()=>setReady(true),[]);
  const pose=useRef<Pose>({yaw:0,x:0,y:0,spin:0,wave:0,dragging:false}).current;
  const drag=useRef<{start:number;last:number;time:number}|null>(null);
  useEffect(()=>{
    function follow(e:PointerEvent){
      if(!props.motion)return;
      pose.x=e.clientX/window.innerWidth*2-1;
      pose.y=e.clientY/window.innerHeight*2-1;
    }
    if(!props.motion){pose.x=0;pose.y=0;pose.spin=0;}
    window.addEventListener('pointermove',follow);
    return ()=>window.removeEventListener('pointermove',follow);
  },[props.motion,pose]);
  return <div className={'portrait'+(ready?' loaded':'')} tabIndex={0} role="group" aria-label="Lofi model. Drag or press left and right to rotate. Press Enter to wave."
    onPointerDown={e=>{
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={start:e.clientX,last:e.clientX,time:e.timeStamp};
      pose.spin=0;
      pose.dragging=true;
    }}
    onPointerMove={e=>{
      const d=drag.current;
      if(!d)return;
      const change=(e.clientX-d.last)*.01;
      pose.yaw+=change;
      pose.spin=THREE.MathUtils.clamp(change*1000/Math.max(12,e.timeStamp-d.time),-6,6);
      d.last=e.clientX;
      d.time=e.timeStamp;
    }}
    onPointerUp={e=>{
      if(drag.current && Math.abs(e.clientX-drag.current.start)<4)pose.wave=1;
      if(drag.current && e.timeStamp-drag.current.time>70)pose.spin=0;
      pose.dragging=false;
      drag.current=null;
    }} onLostPointerCapture={()=>{pose.dragging=false;drag.current=null;}}
    onKeyDown={e=>{
      if(e.key==='ArrowLeft')pose.yaw-=.4;
      if(e.key==='ArrowRight')pose.yaw+=.4;
      if(e.key==='Enter')pose.wave=1;
      if(e.key==='Home')pose.yaw=pose.spin=0;
    }}>
    <Fallback><Canvas flat camera={{position:[0,.48,7.6],fov:34}} dpr={[1,1.6]} gl={{alpha:true,antialias:true, preserveDrawingBuffer:import.meta.env.VITE_POSTER === "true"}}>
      <hemisphereLight args={['#f7fbff','#93b1dc',2.02]}/>
      <directionalLight position={[-5,7,4]} intensity={1.84} color="#fff8eb"/>
      <directionalLight position={[3,2,-3]} intensity={2.6} color="#b9ecff"/>
      <Suspense fallback={null}><Guardian {...props} pose={pose} ready={markReady}/></Suspense>
      {props.motion && <Snow/>}
    </Canvas></Fallback>
  </div>;
}
