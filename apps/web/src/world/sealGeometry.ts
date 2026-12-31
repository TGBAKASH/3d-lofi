import {
  CatmullRomCurve3, CylinderGeometry, Euler, LatheGeometry, Matrix4, TubeGeometry, Vector2, Vector3,
  type BufferGeometry,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { sealSeat } from "./layout.ts";
import { seats } from "./council.ts";

export const FACE_RADIUS = 1.28;

function join(parts: BufferGeometry[]) {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** Two material batches form a curved lectern, with bevelled bronze
 * collars and five recessed sockets for the individual enamel faces. */
export function buildCouncilDesk() {
  const steel: BufferGeometry[] = [], brass: BufferGeometry[] = [];
  const rail = new CatmullRomCurve3(seats.map((_,index) => {
    const [x,y,z] = sealSeat(index).position;
    return new Vector3(x, y-1.28, z-1.54);
  }));
  steel.push(new TubeGeometry(rail,32,.37,10));
  brass.push(new TubeGeometry(rail,32,.12,8).translate(0,-.23,.26));
  for (const i of seats.keys()) {
    const { position:[x,y,z], rotation } = sealSeat(i);
    const profile = new Euler(...rotation);
    // The feet land on the snow course of the outer plinth. The outer
    // pair extend a little lower to clear the edge of the octagon.
    steel.push(new CylinderGeometry(.48,.74,2.83,8).translate(x,y-1.89,z-.53));
    brass.push(new CylinderGeometry(.61,.65,.21,8).translate(x,y-1.58,z-.53));
    steel.push(new CylinderGeometry(.46,.46,1.1,8).rotateX(Math.PI/2).translate(x,y-1.28,z-1.04));
    const turned = (points: number[][]) => new LatheGeometry(
      points.map(([r,h]) => new Vector2(r,h)), 40,
    ).rotateX(Math.PI/2).applyMatrix4(
      // Compose rotation before translation, keeping the axis normal
      // to the reading surface on each side of the arc.
      new Matrix4().makeRotationFromEuler(profile).setPosition(x,y,z),
    );
    steel.push(turned([[0,-.84],[1.1,-.84],[1.48,-.55],[1.48,-.2],[1.31,-.016],[0,-.016]]));
    brass.push(turned([[1.46,-.26],[1.55,-.19],[1.56,-.09],[1.48,.03],[1.38,.072],
      [1.32,.012],[1.28,.04],[1.257,.04],[1.257,-.027],[1.46,-.26]]));
    for (let n=0;n<12;n++) {
      const a = n*Math.PI/6;
      steel.push(new CylinderGeometry(.04,.053,.035,6).rotateX(Math.PI/2)
        .translate(1.395*Math.sin(a),1.395*Math.cos(a),.074)
        .applyMatrix4(new Matrix4().makeRotationFromEuler(profile).setPosition(x,y,z)));
    }
  }
  return {steel: join(steel), brass: join(brass)};
}
