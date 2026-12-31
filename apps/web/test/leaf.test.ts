import { test } from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { createLeaf, bendLeaf, leafHeight, leafWidth } from "../src/world/leaf.ts";

const EPS = 1e-6;
for (const side of [-1,1] as const) {
  test("a turning leaf keeps its length, lighting normals, clearance and culling bounds on side "+side, () => {
    const g = createLeaf(side);
    const position = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    const a = new Vector3(), b = new Vector3();
    let columns = 1;
    while (uv.getY(columns) === 0) columns++;
    assert(columns > 16);
    assert.equal(g.index!.count/3, 2 * (columns-1) * (position.count/columns-1));
    for (let i=0;i<=40;i++) {
      bendLeaf(g,side,i/40,true);
      const normal = g.getAttribute("normal");
      const sphere = g.boundingSphere!;
      let high = 0;
      for (let j=0;j<position.count;j++) {
        a.fromBufferAttribute(position,j);
        assert(a.distanceTo(sphere.center) <= sphere.radius + EPS);
        assert(a.z >= .05-EPS);
        high = Math.max(high,a.z);
        assert(Math.abs(a.y-(uv.getY(j)-.5)*leafHeight)<EPS);
        if (j%columns) {
          b.fromBufferAttribute(position,j-1);
          assert(Math.abs(b.distanceTo(a)-leafWidth/(columns-1)) < EPS);
        }
        assert(Math.abs(b.fromBufferAttribute(normal,j).length()-1)<EPS);
        if (i===0) assert(b.z>.96);
        if (i===40) assert(b.z<-.96);
      }
      if (i===20) assert(high > 3 && high < 4);
    }
    g.dispose();
  });

  test("a completed turn matches the other page with opposite normals and mirrored UV", () => {
    const g = createLeaf(side), target = createLeaf(side===1 ? -1 : 1);
    bendLeaf(g,side,1,true);
    const end = g.getAttribute("position"), rest = target.getAttribute("position");
    for (let i=0;i<rest.count;i++) {
      assert(Math.abs(end.getX(i)-rest.getX(i)) < EPS);
      assert(Math.abs(end.getY(i)-rest.getY(i)) < EPS);
      assert(Math.abs(end.getZ(i)-rest.getZ(i)-.026) < EPS);
      assert(Math.abs(g.getAttribute("uv").getX(i)+target.getAttribute("uv").getX(i)-1)<EPS);
      assert(Math.abs(g.getAttribute("normal").getZ(i)+target.getAttribute("normal").getZ(i))<EPS);
    }
    g.dispose(); target.dispose();
  });
}
