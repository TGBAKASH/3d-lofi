import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
  Vector3,
} from "three";
import { buildGuardian } from "./guardianRig.ts";
import type { Signal } from "./reviewSignals.ts";
import type { AgentId } from "../lib/store.ts";

/** Preserve the artist's silhouette. The far view collapses sub-pixel
 * features within material boundaries. Keep colour at each vertex, remap
 * triangles once and render the whole guardian with a single draw. */
export function distantGuardian(source:Group) {
  const positions:number[]=[], colors:number[]=[], indices:number[]=[];
  const p=new Vector3(), tint=new Color();
  source.traverse(child=>{
    if(!(child instanceof Mesh) || !(child.material instanceof MeshStandardMaterial)) return;
    const geometry:BufferGeometry=child.geometry;
    const vertex=geometry.getAttribute("position"), index=geometry.getIndex();
    if(!index) throw new Error("Expected indexed guardian mesh");
    const scale=child.name.endsWith("_Body")?6:child.name.endsWith("_Armor")?8:13;
    const local=new Map<number,number>();
    const clusters:{id:number;x:number;y:number;z:number;count:number}[]=[];
    const remap=new Uint32Array(vertex.count);
    tint.copy(child.material.color).lerp(child.material.emissive,.11);
    for(let i=0;i<vertex.count;i++){
      p.fromBufferAttribute(vertex,i);
      // Models fit in [-3,5] m, leaving room for signed cell coordinates.
      const key=Math.round(p.x*scale)+256*Math.round(p.y*scale)+65536*Math.round(p.z*scale);
      let bucket=local.get(key);
      if(bucket===undefined){
        bucket=clusters.length;
        local.set(key,bucket);
        clusters.push({id:positions.length/3+bucket,x:0,y:0,z:0,count:0});
      }
      const item=clusters[bucket]!;
      item.x+=p.x; item.y+=p.y; item.z+=p.z; item.count++;
      remap[i]=item.id;
    }
    for(const cell of clusters){
      positions.push(cell.x/cell.count,cell.y/cell.count,cell.z/cell.count);
      colors.push(tint.r,tint.g,tint.b);
    }
    for(let j=0;j<index.count;j+=3){
      const a=remap[index.getX(j)]!, b=remap[index.getX(j+1)]!, c=remap[index.getX(j+2)]!;
      if(a!==b && a!==c && b!==c) indices.push(a,b,c);
    }
  });
  const geometry=new BufferGeometry();
  geometry.setAttribute("position",new Float32BufferAttribute(positions,3));
  geometry.setAttribute("color",new Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const material=new MeshStandardMaterial({vertexColors:true,roughness:.67,metalness:.14});
  const mesh=new Mesh(geometry,material);
  mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
}

/** Compile a full skeleton only on approach. Hysteresis prevents small
 * zoom adjustments near the transition repeatedly switching meshes.
 * A shared hit target covers both levels and avoids skinned raycasts. */
export function guardianDisplay(source:Group,id:AgentId){
  const object=new Group();
  const far=distantGuardian(source);
  const skip=()=>{};
  far.raycast=skip;
  object.add(far);
  let near:ReturnType<typeof buildGuardian>|undefined;
  function update(distance:number,time:number,dt:number,motion:boolean,focus:boolean,hover:boolean,x:number,y:number,signal:Signal){
    const detailed=focus || hover || distance<(far.visible?39:44);
    far.visible=!detailed;
    if(detailed && !near){
      near=buildGuardian(source,id);
      near.object.traverse(child=>{ if(child instanceof Mesh) child.raycast=skip; });
      object.add(near.object);
    }
    if(!near) return;
    near.object.visible=detailed;
    if(!detailed) return;
    near.mantle.visible=focus || distance<(near.mantle.visible?23:20);
    near.pose(time,dt,motion,focus,hover,x,y,signal);
  }
  return {object,far,update,dispose(){
    near?.dispose();
    far.material.dispose();
    far.geometry.dispose();
  }};
}
