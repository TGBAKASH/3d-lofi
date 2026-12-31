import { BufferAttribute, BufferGeometry, Float32BufferAttribute } from "three";

export const leafWidth = 3.72;
export const leafHeight = 4.60;
export type Side = -1 | 1;
const columns = 32;
const rows = 8;

/** The spine is vertical in local XY. Integrating equal-length segments
 * along a rotating tangent keeps the page from stretching as it turns. */
export function bendLeaf(geometry: BufferGeometry, side: Side, turn: number, moving: boolean) {
  const pos = geometry.getAttribute("position");
  const n = Math.min(1,Math.max(0,turn));
  const ease = n*n*(3-2*n);
  const step = leafWidth / columns;
  for (let j = 0; j <= rows; j++) {
    const v = j/rows, y = (v-.5)*leafHeight;
    const phase = ease + .072 * Math.sin(Math.PI*ease) * (v-.5);
    const lift = Math.sin(Math.PI*phase);
    let x = side*.06*Math.cos(Math.PI*phase), z = .024 + (moving ? .026 : 0) + lift*.059;
    for (let i=0;i<=columns;i++) {
      const vertex = j*(columns+1)+i;
      pos.setXYZ(vertex,x,y,z);
      if (i === columns) continue;
      const u = (i+.5)/columns;
      const resting = .22*(1-2*u) + .012;
      const angle = Math.PI*phase + (1-2*phase)*resting + lift*(.65-u*1.19);
      x += step * side * Math.cos(angle);
      z += step * Math.sin(angle);
    }
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
}

export function createLeaf(side: Side) {
  const geometry = new BufferGeometry();
  const uv:number[] = [], indices:number[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      uv.push(side===1 ? i/columns : 1-i/columns,j/rows);
      const k = j*(columns+1)+i;
      if (j===rows || i===columns) continue;
      const l = k+columns+1;
      if (side === 1) indices.push(k,k+1,l,l,k+1,l+1);
      else indices.push(k,l,k+1,l,l+1,k+1);
    }
  }
  geometry.setAttribute("position", new BufferAttribute(new Float32Array((columns+1)*(rows+1)*3),3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  bendLeaf(geometry,side,0,false);
  return geometry;
}
