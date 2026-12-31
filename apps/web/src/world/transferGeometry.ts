import {
  BufferGeometry, CatmullRomCurve3, CylinderGeometry, Euler, ExtrudeGeometry, Group, Matrix4, Mesh,
  MeshStandardMaterial, Shape, ShapeGeometry, TorusGeometry, TubeGeometry, Vector3, type Object3D,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { buildArchitecture } from "./architecture.ts";
import { stepIndices, type StepIndex } from "./transferPath.ts";
import { framing, stations, type Point } from "./layout.ts";

// The source is a static Blender export with one mesh per material. The two
// gimbals and the central crystal are separated spatially from the pylons.
// Keep original UVs, normals and indexed triangles. Never edit cached assets.
export const pivotHeight = 4.6;
const center = new Vector3(0,pivotHeight,0);

function element(object: Object3D, name: string) {
  const mesh = object.getObjectByName(name);
  if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial) || !mesh.geometry.index) {
    throw new Error("Missing Execution instrument part");
  }
  return mesh as Mesh<BufferGeometry,MeshStandardMaterial>;
}

function separateRotor(staticPart: Mesh<BufferGeometry,MeshStandardMaterial>) {
  const geometry = staticPart.geometry;
  const position = geometry.getAttribute("position");
  const index = geometry.index!;
  const rotor: number[] = [], housing: number[] = [];
  const temp = new Vector3();
  // Moving parts are within 2.41 m of the pivot. Fixed pylons and floor
  // lighting start at 3.45 m. Reject a future export that bridges this gap.
  const moving = (i:number) => temp.fromBufferAttribute(position,i)
    .applyMatrix4(staticPart.matrixWorld).distanceToSquared(center) < 9;
  for (let i=0; i<index.count; i+=3) {
    const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2);
    const inside = moving(a);
    if (inside !== moving(b) || inside !== moving(c)) throw new Error("Execution instrument parts overlap");
    (inside ? rotor : housing).push(a,b,c);
  }
  if (!rotor.length || !housing.length) throw new Error("Incomplete Execution instrument");
  const movingPart = staticPart.clone(false);
  movingPart.geometry = geometry.clone().setIndex(rotor);
  staticPart.geometry = geometry.clone().setIndex(housing);
  staticPart.parent!.add(movingPart);
  return movingPart;
}

/** Three concentric pivots, without moving the four beacon columns, the
 * platform, or the floor lighting, even when looking down from above. */
export function buildTransferRig(source:Group) {
  const { object } = buildArchitecture(source);
  object.updateMatrixWorld(true);
  const brass = element(object, "Execution_Brass");
  const metal = element(object, "Execution_Metal");
  const glow = element(object, "Execution_Glow");
  const wheel = separateRotor(metal);
  const jewel = separateRotor(glow);
  const axis = (part: Mesh) => {
    const pivot = new Group();
    pivot.position.copy(center);
    object.add(pivot);
    pivot.attach(part);
    return pivot;
  };
  const inner = axis(brass), outer = axis(wheel), crystal = axis(jewel);
  // The small carved crystal uses a separate, faceted material. A shared
  // emissive material would wash out the cuts and light up the whole plinth.
  const glass = jewel.material = new MeshStandardMaterial({
    color:"#77caff", flatShading:true, metalness:.34, roughness:.18, emissiveIntensity:.27,
  });
  const lamps = glow.material = new MeshStandardMaterial({
    color:"#578994", flatShading:true, roughness:.42, emissiveIntensity:.52,
  });
  const bronze = brass.material = new MeshStandardMaterial({
    color:"#f4bb70", metalness:.84, roughness:.29,
  });
  object.traverse(node => {
    if (node instanceof Mesh) {
      node.castShadow = node !== jewel && node !== brass && node !== wheel;
      node.receiveShadow = true;
    }
  });
  return {
    object, inner, outer, crystal, glass, lamps,
    dispose() {
      for (const part of [wheel, metal, jewel, glow]) part.geometry.dispose();
      for (const material of [glass, lamps, bronze]) material.dispose();
    },
  };
}

// Face the keys toward the district camera, independently of the angular
// offset in the original station export. The user can still orbit freely.
const station = stations.find(s=>s.id === "execution")!;
const { pos } = framing("execution",false,null,1);
export const consoleYaw = Math.atan2(pos[0] - station.position[0], pos[2] - station.position[2]) - station.rotationY;

export function stepSeat(i: StepIndex) {
  const x = (i-1)*3.2;
  const position: Point = [x,3.24,4.84 - .052*x*x];
  const rotation = new Euler(-.45,-x*.066,0,"YXZ");
  const transform = new Matrix4().makeRotationFromEuler(rotation).setPosition(...position);
  return {position, rotation, transform};
}

const width=2.73, height=1.56;
function contour(pad:number) {
  const x = width/2 + pad, y = height/2 + pad, corner = .17 + pad*.5;
  const face = new Shape();
  face.moveTo(-x+corner,-y);
  face.lineTo(x-corner,-y); face.lineTo(x,-y+corner);
  face.lineTo(x,y-corner); face.lineTo(x-corner,y);
  face.lineTo(-x+corner,y); face.lineTo(-x,y-corner);
  face.lineTo(-x,-y+corner); face.closePath();
  return face;
}

export function buildStepFace() {
  const face = new ShapeGeometry(contour(0));
  const uv = face.getAttribute("uv");
  for (let i=0; i<uv.count; i++) uv.setXY(i,.5+uv.getX(i)/width,.5+uv.getY(i)/height);
  return face;
}

function batch(parts:BufferGeometry[]) {
  const triangles = parts.map(part=>part.index ? part.toNonIndexed() : part);
  const merged = mergeGeometries(triangles);
  for (const part of new Set([...triangles, ...parts])) part.dispose();
  return merged;
}

/** A two-draw brass and steel console with a shared rail, milled bezels,
 * countersunk pins and three saddles grounded in the octagonal terrace. */
export function buildTransferConsole() {
  const steel:BufferGeometry[] = [], brass:BufferGeometry[] = [];
  // A half-circle scale over the gimbals. The end columns sit on the
  // terrace and remain clear of the 2.41 m swept envelope of both rings.
  steel.push(new TorusGeometry(3,.27,10,72,Math.PI).translate(0,pivotHeight,-.19));
  for (const radius of [2.8,3.2]) {
    brass.push(new TorusGeometry(radius,.052,6,72,Math.PI).translate(0,pivotHeight,.057));
  }
  for (const x of [-3,3]) {
    steel.push(new CylinderGeometry(.24,.30,3.28,10).translate(x,2.96,-.19));
    brass.push(new CylinderGeometry(.29,.32,.16,10).translate(x,4.63,-.19));
  }
  const rail = new CatmullRomCurve3(stepIndices.map(i => {
    const [x,,z] = stepSeat(i).position;
    return new Vector3(x,1.96,z-.33);
  }));
  steel.push(new TubeGeometry(rail,24,.17,10));
  brass.push(new TubeGeometry(rail,24,.063,8).translate(0,0,.16));
  const plate = (pad:number, depth:number, front:number) => new ExtrudeGeometry(contour(pad),{
    depth, bevelSegments:1, bevelSize:.035, bevelThickness:.035,
  }).translate(0,0,front-depth-.035);
  for (const i of stepIndices) {
    const {position:[x,,z], transform} = stepSeat(i);
    steel.push(new CylinderGeometry(.41,.62,1.91,8).translate(x,2.12,z-.34));
    brass.push(new CylinderGeometry(.51,.54,.14,8).translate(x,2.11,z-.34));
    steel.push(plate(.16,.38,-.17).applyMatrix4(transform));
    brass.push(plate(.105,.14,-.045).applyMatrix4(transform));
    for (const dx of [-1,1]) for (const dy of [-1,1]) {
      steel.push(new CylinderGeometry(.039,.043,.043,8).rotateX(Math.PI/2)
        .translate(dx*1.34,dy*.725,-.029).applyMatrix4(transform));
    }
  }
  return { steel:batch(steel), brass:batch(brass) };
}
