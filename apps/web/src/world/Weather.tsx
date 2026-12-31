import { useMemo, useRef } from "react";
import { AdditiveBlending, DoubleSide, type ShaderMaterial } from "three";
import { useSceneFrame } from "./SceneTime";

/** Cloth is pegged along the top bar. Each side has its own phase, but
 * travels with the same wind as the snow. A woven hem follows the cloth
 * UVs, and the diamond echoes the ornaments over the Gate clock. */
function pennants() {
  const points:number[]=[],coords:number[]=[],indices:number[]=[];
  const columns=8, rows=19;
  for(const side of [-1,1]){
    const base=points.length/3;
    for(let j=0;j<=rows;j++){
      const v=j/rows;
      for(let i=0;i<=columns;i++){
        const u=i/columns, x=u-.5;
        const bar=j<2;
        const xp=side*(11.75+x*(bar?2.26:1.66));
        points.push(xp,13.67-6.58*v+Math.abs(x)*2*v**8,3.62);
        coords.push(u,v);
        if(i<columns && j<rows) {
          const p=base+j*(columns+1)+i;
          indices.push(p,p+1,p+columns+1,p+1,p+columns+2,p+columns+1);
        }
      }
    }
  }
  return {positions:new Float32Array(points),uvs:new Float32Array(coords),indices:new Uint16Array(indices)};
}

export function GateBanners(){
  const flags=useMemo(pennants,[]);
  const material=useRef<ShaderMaterial>(null);
  const uniforms=useMemo(()=>({uBannerTime:{value:0}}),[]);
  useSceneFrame(t=>{if(material.current)material.current.uniforms.uBannerTime!.value=t;});
  return <mesh raycast={()=>{}}>
    <bufferGeometry>
      <bufferAttribute attach="index" args={[flags.indices,1]}/>
      <bufferAttribute attach="attributes-position" args={[flags.positions,3]}/>
      <bufferAttribute attach="attributes-uv" args={[flags.uvs,2]}/>
    </bufferGeometry>
    <shaderMaterial ref={material} side={DoubleSide} uniforms={uniforms}
      vertexShader={`
        uniform float uBannerTime;
        varying vec2 local;
        varying float fold;
        void main(){
          vec3 p=position;
          float freeEnd=smoothstep(.06,1.,uv.y);
          float gust=sin(uBannerTime*1.14-uv.y*6.+p.x*.82);
          float ripple=cos(uBannerTime*1.71-uv.y*10.+uv.x*8.+p.x*.43);
          p.x+=freeEnd*(.31+.41*gust);
          p.z+=freeEnd*(.36+.21*gust+.1*ripple);
          p.z+=.055*sin(uv.x*13.);
          p.y+=.14*freeEnd*(gust+.4*ripple);
          local=uv;
          fold=.84+.13*gust+.082*ripple+.083*sin(uv.x*13.);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }
      `}
      fragmentShader={`
        varying vec2 local;
        varying float fold;
        void main(){
          vec2 p=local;
          vec3 cloth=vec3(.032,.203,.281);
          vec3 thread=vec3(.98,.696,.38);
          float edge=min(p.x,1.-p.x);
          float seam=min(abs(edge-.08),abs(p.y-.931));
          float feather=max(.006,fwidth(seam)*.64);
          float trim=1.-smoothstep(.017-feather,.017+feather,seam);
          trim=max(trim,1.-step(.056,p.y));
          trim=max(trim,1.-step(.012,abs(p.y-.115)));
          vec2 symbol=vec2(abs(p.x-.5),abs(p.y-.448)*3.8);
          float diamond=symbol.x+symbol.y;
          float threadAA=.64*fwidth(diamond);
          trim=max(trim,1.-smoothstep(.041-threadAA,.041+threadAA,abs(diamond-.248)));
          trim=max(trim,1.-smoothstep(.093-threadAA,.093+threadAA,diamond));
          trim=max(trim,step(.48,p.y)*(1.-step(.75,p.y))*(1.-smoothstep(.003,.027,symbol.x)));
          vec3 rgb=mix(cloth,thread,trim);
          gl_FragColor=vec4(rgb*fold,1.);
        }
      `}/>
  </mesh>;
}

/** Furnace sparks are local ambient heat in the Red-Team room. They
 * rise only out of the vents. Results appear on the numbered keys. */
export function FurnaceSparks(){
  const material=useRef<ShaderMaterial>(null);
  const uniforms=useMemo(()=>({uFurnaceTime:{value:0}}),[]);
  const embers=useMemo(()=>{
    const points:number[]=[];
    for(const sign of [-1,1]){
      for(let row=0;row<3;row++){
        for(let i=0;i<20;i++){
          const angle=i*2.4;
          points.push(sign*(4.88+row*.91)+.29*Math.sin(angle),9.35-row*1.23,-2.03+row*1.76+.29*Math.cos(angle));
        }
      }
    }
    return new Float32Array(points);
  },[]);
  useSceneFrame(t=>{if(material.current)material.current.uniforms.uFurnaceTime!.value=t;});
  return <points frustumCulled={false} raycast={()=>{}}>
    <bufferGeometry><bufferAttribute attach="attributes-position" args={[embers,3]}/></bufferGeometry>
    <shaderMaterial ref={material} transparent depthWrite={false} blending={AdditiveBlending} uniforms={uniforms}
      vertexShader={`
        uniform float uFurnaceTime;
        varying float heat;
        void main(){
          float random=fract(position.x*35.81+position.z*5.6);
          float t=fract(random+uFurnaceTime*(.22+.19*fract(random*117.)));
          vec3 p=position;
          p.y+=t*(2.8+random);
          p.x+=t*(.84+sin(t*3.+random*49.+uFurnaceTime));
          p.z+=t*(.38*cos(random*5.+t*6.));
          heat=(1.-t)*(.53+.37*sin(t*9.+random*60.));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
          gl_PointSize=1.8+2.8*heat;
        }
      `}
      fragmentShader={`
        varying float heat;
        void main(){
          vec2 p=(gl_PointCoord-.5)*vec2(1.5,.81);
          gl_FragColor=vec4(1.,.51,.17,heat*(1.-smoothstep(.09,.5,length(p))));
        }
      `}/>
  </points>;
}
