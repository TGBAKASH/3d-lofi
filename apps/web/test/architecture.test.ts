import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { buildArchitecture, buildInstances } from "../src/world/architecture.ts";

async function original(name: string) {
  const bytes = await readFile(new URL("../public/models/" + name + ".glb", import.meta.url));
  // Node has no browser image decoder. The asset test checks the real PNG bytes.
  const loader = new GLTFLoader().register(() => ({
    name: "local-images",
    loadTexture: async () => new Texture(),
  }));
  return (await loader.parseAsync(Uint8Array.from(bytes).buffer, "")).scene;
}

test("exclude omits whole branches, preserving GLB names and the independent source", async () => {
  const source = await original("tribunal_monolith");
  const core = source.getObjectByName("Tribunal_Core");
  assert(core);
  const { object, dispose } = buildArchitecture(source, { exclude: (node) => node === core });
  assert.equal(object.getObjectByName(core.name), undefined);
  assert.equal(source.getObjectByName(core.name), core);
  const originalStone = source.getObjectByName("Tribunal_Stone");
  const stone = object.getObjectByName("Tribunal_Stone");
  assert(originalStone instanceof Mesh && stone instanceof Mesh && originalStone !== stone);
  assert.equal(stone.material, originalStone.material);
  assert.equal(stone.geometry, originalStone.geometry);
  const omitted = buildArchitecture(source, { exclude: (node) => node === core.parent });
  assert(!omitted.object.getObjectByName("Tribunal_Stone"));
  omitted.dispose();
  dispose();
});

test("the Gate clock leaves the dial and tip clear and each gear turns around its own pivot", async () => {
  const source = await original("gate_clock");
  const { object } = buildArchitecture(source);
  const v = new Vector3();
  let triangles = 0;
  for (const [direction, sign] of [["West",-1],["East",1]] as const) {
    const key = "ClockRotor" + direction;
    const gear = object.getObjectByName(key)!;
    const cached = source.getObjectByName(key)!;
    assert(gear && cached && gear !== cached);
    const center = gear.getWorldPosition(new Vector3());
    assert(Math.abs(center.x-sign*4.93)<.01 && Math.abs(center.y+4.925)<.01);
    gear.rotation.z = sign*Math.PI/6;
    assert(gear.getWorldPosition(v).distanceTo(center)<1e-4);
    assert(Math.abs(cached.rotation.z)<1e-5);
  }
  object.updateMatrixWorld(true);
  object.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const pos = node.geometry.getAttribute("position");
    triangles += node.geometry.index!.count/3;
    for (let i=0;i<pos.count;i++) {
      v.fromBufferAttribute(pos,i).applyMatrix4(node.matrixWorld);
      // The octahedral tip reaches 6.02 at z=.23. Its rear tapers to
      // radius 5.45 at z=0, clearing the enamel return behind the tip.
      const pointer = 5.45 + .57 * Math.max(0, 1 - Math.abs(v.z - .23)/.23);
      assert(Math.hypot(v.x,v.y) > Math.max(pointer,5.65), "Dial obstructed by "+node.name);
    }
  });
  assert(triangles > 0 && triangles < 10_000);
});

test("the Archive book has two clear writing surfaces under the animated leaves", async () => {
  const source = await original("archive_ledger");
  assert(source.getObjectByName("ArchiveLedger"));
  const { object, dispose } = buildArchitecture(source);
  object.updateMatrixWorld(true);
  const pages = object.getObjectByName("Ledger_Parchment");
  assert(pages instanceof Mesh);
  let meshes = 0, triangles = 0;
  object.traverse(child => {
    if (!(child instanceof Mesh)) return;
    meshes++;
    triangles += child.geometry.index!.count / 3;
  });
  assert.equal(meshes,8);
  assert(triangles>0 && triangles<14_000);
  const ray = new Raycaster(new Vector3(),new Vector3(0,0,-1));
  for (const side of [-1,1]) {
    for (let ix=0;ix<=18;ix++) for (let iy=0;iy<=22;iy++) {
      ray.ray.origin.set(side*(.08+ix*3.66/18),-2.27+4.54*iy/22,2);
      const hit = ray.intersectObject(object,true)[0];
      assert(hit?.object===pages, "Clear paper at "+ray.ray.origin.toArray());
      assert(Math.abs(hit.point.z)<1e-4);
    }
  }
  dispose();
});

test("actual scenery fits six draws with unchanged material groups, UVs and triangles", async () => {
  let callsBefore = 0, callsAfter = 0, triangles = 0;
  for (const [file, count] of [["citadel_wall_segment", 20], ["alpine_peak", 8], ["ice_crystal_cluster", 8]] as const) {
    const source = await original(file);
    const placements = Array.from({length: count}, (_, i) => {
      const angle = i * Math.PI * 2 / count;
      return new Matrix4().makeRotationY(angle).scale(new Vector3(0.8, 1.2, 0.8))
        .setPosition(56 * Math.sin(angle), -1, 56 * Math.cos(angle));
    });
    const { object, dispose } = buildInstances(source, placements);
    let disposed = 0;
    for (const batch of object.children) {
      assert(batch instanceof InstancedMesh);
      const src = source.getObjectByName(batch.name);
      assert(src instanceof Mesh);
      assert.equal(batch.geometry, src.geometry);
      assert.equal(batch.material, src.material);
      assert(batch.geometry.attributes.uv && batch.geometry.attributes.normal);
      assert.equal(batch.count, count);
      callsBefore += count;
      callsAfter++;
      triangles += batch.count * batch.geometry.index!.count / 3;
      const matrix = new Matrix4();
      const position = batch.geometry.getAttribute("position");
      placements.forEach((placement, i) => {
        batch.getMatrixAt(i, matrix);
        assert(matrix.equals(new Matrix4().fromArray(Float32Array.from(placement.elements))));
        const point = new Vector3();
        for (let v = 0; v < position.count; v++) {
          point.fromBufferAttribute(position, v).applyMatrix4(matrix);
          assert(batch.boundingBox!.containsPoint(point));
          assert(batch.boundingSphere!.containsPoint(point));
        }
      });
      batch.addEventListener("dispose", () => disposed++);
      src.geometry.addEventListener("dispose", () => assert.fail("disposed shared geometry"));
      src.material.addEventListener("dispose", () => assert.fail("disposed shared material"));
    }
    dispose();
    assert.equal(disposed, object.children.length);
  }
  assert.deepEqual([callsBefore, callsAfter, triangles], [84, 6, 16720]);
});

test("nested transforms compose in model space, including mirrored and sheared placements", () => {
  const source = new Group();
  source.position.set(0, 4, -3);
  const child = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  child.scale.set(1, 2, 3);
  child.position.set(5, 0, 1);
  source.add(child);
  const placement = new Matrix4().makeTranslation(2, 0, 0);
  const reflected = new Matrix4().makeScale(-1, 1, 1);
  const shear = new Matrix4().makeShear(1, 0, 0, 0, 0, 0);
  const { object, dispose } = buildInstances(source, [placement, reflected, shear]);
  object.updateMatrixWorld(true);
  const local = new Matrix4().makeScale(1, 2, 3).setPosition(5, 4, -2);
  const batch = object.children.find((node) => node instanceof InstancedMesh);
  assert(batch && batch.count === 1);
  const composed = new Matrix4();
  batch.getMatrixAt(0, composed);
  assert(composed.equals(placement.clone().multiply(local)));
  for (const transform of [reflected, shear]) {
    const expected = transform.clone().multiply(local);
    assert(object.children.some((node) => node.matrixWorld.equals(expected)));
  }
  assert(source.matrix.equals(new Matrix4()) && child.matrixWorld.equals(new Matrix4()));
  assert.equal(child.geometry.boundingSphere, null);
  assert.equal(child.geometry.boundingBox, null);
  dispose();
  assert.equal(buildInstances(source, []).object.children.length, 0);
});
