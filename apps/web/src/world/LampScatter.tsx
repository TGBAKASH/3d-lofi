import { useMemo } from "react";
import { AdditiveBlending, DoubleSide, Matrix4, Vector3 } from "three";
import { alpine, sites } from "./courtyardLayout";
import type { Point } from "./layout";

/** A compact volume proxy for light scattered in the air directly around
 * each flame. Its ground pool and billboard share one indexed draw. Depth
 * testing keeps the warmth behind solid architecture and the instruments. */
function illumination() {
  const vertices:number[]=[], parameters:number[]=[], indices:number[]=[];
  function quad(point:Vector3,width:number,height:number,intensity:number){
    const start=vertices.length/3;
    for(const [x,y] of [[-1,-1],[-1,1],[1,1],[1,-1]] as const){
      vertices.push(point.x,point.y,point.z);
      parameters.push(x*width,y*height,width,height, intensity);
    }
    indices.push(start,start+1,start+2,start,start+2,start+3);
  }
  function lamp(matrix:Matrix4, origin:Point, scale:number, ground?:number){
    const p=new Vector3(...origin).applyMatrix4(matrix);
    p.y+=1.31*scale;
    quad(p,1.18*scale,1.32*scale,.38);
    if(ground!==undefined){
      p.y=ground;
      quad(p,2.72*scale,2.72*scale,-.155);
    }
  }
  for(const matrix of alpine.lamps) {
    const [,,z]=new Vector3().setFromMatrixPosition(matrix).toArray();
    lamp(matrix,[0,0,0],matrix.getMaxScaleOnAxis(),z>45?.035:.095);
  }
  for(const site of sites){
    const matrix=new Matrix4().makeRotationY(site.heading).setPosition(...site.position);
    for(const sign of [-1,1]){
      if(site.id==="gate"){
        lamp(matrix,[7.16*sign,1.85,4.97],1.36);
        const pane=new Vector3(9*sign,10.54,3.37).applyMatrix4(matrix);
        quad(pane,3.46,6.62,.22);
      }
      if(site.id==="treasury") lamp(matrix,[3.26*sign,1.54,2.85],.79);
      if(site.id==="archive") lamp(matrix,[4.46*sign,2.77,4.16],1.03);
      if(site.id==="execution") lamp(matrix,[4.88*sign,2.57,1.71],.74);
    }
  }
  const shape=new Float32Array(vertices.length/3*4);
  const strengths=new Float32Array(vertices.length/3);
  for(let i=0;i<strengths.length;i++){
    shape.set(parameters.slice(i*5,i*5+4),i*4);
    strengths[i]=parameters[i*5+4]!;
  }
  return {positions:new Float32Array(vertices),strengths,shape,indices:new Uint16Array(indices)};
}

export function LampScatter(){
  const geometry=useMemo(illumination,[]);
  return <mesh renderOrder={3}>
    <bufferGeometry>
      <bufferAttribute attach="index" args={[geometry.indices,1]}/>
      <bufferAttribute attach="attributes-position" args={[geometry.positions,3]}/>
      <bufferAttribute attach="attributes-shape" args={[geometry.shape,4]}/>
      <bufferAttribute attach="attributes-strength" args={[geometry.strengths,1]}/>
    </bufferGeometry>
    <shaderMaterial side={DoubleSide} forceSinglePass transparent blending={AdditiveBlending} depthWrite={false}
      vertexShader={`
        attribute vec4 shape;
        attribute float strength;
        varying vec2 vUV;
        varying float weight;
        void main(){
          vUV=shape.xy/shape.zw;
          vec4 point=modelViewMatrix*vec4(position,1.);
          if(strength<0.) {
            point+=modelViewMatrix*vec4(shape.x,0.,shape.y,0.);
          } else {
            point.xy+=shape.xy;
            point.z+=min(.76,shape.z*.33);
          }
          weight=abs(strength)*smoothstep(1.3,3.2,-point.z)*(1.-smoothstep(60.,148.,-point.z));
          gl_Position=projectionMatrix*point;
        }
      `}
      fragmentShader={`
        varying vec2 vUV;
        varying float weight;
        void main(){
          float radius=dot(vUV,vUV);
          float glow=max(0.,1.-radius);
          gl_FragColor=vec4(1.,.55,.21,weight*glow*glow*glow);
        }
      `}/>
  </mesh>;
}
