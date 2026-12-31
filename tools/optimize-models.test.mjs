/** Offline checks, invoked via node tools/optimize-models.mjs --check. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { LoadingManager, Raycaster, Texture, Vector3 } from "three";
import { MeshoptDecoder as DreiMeshopt, GLTFLoader as DreiLoader } from "three-stdlib";

const root = fileURLToPath(new URL("../apps/web/public/", import.meta.url));
const tolerance = {POSITION: 0.00004, NORMAL: 0.0015, COLOR_0: 0.0005};

async function load(loader, bytes) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  return (await loader.parseAsync(buffer, "/models/")).scene;
}

function verifyMechanism(name, scene) {
  scene.updateMatrixWorld(true);
  const surface = (x, y) => {
    const ray = new Raycaster(new Vector3(x,y,10), new Vector3(0,0,-1));
    return ray.intersectObject(scene)[0];
  };
  if (name === "archive_ledger.glb") {
    assert(scene.getObjectByName("ArchiveLedger"));
    // The two sides and the central selection area must clear the binding.
    for (const x of [-3.72, -1, 1, 3.72]) for (const y of [-2.25, 0, 2.25]) {
      const hit = surface(x, y);
      assert.equal(hit?.object.name, "Ledger_Parchment");
      assert(Math.abs(hit.point.z) < 1e-6);
      assert(hit.normal.z > .9999);
    }
    return;
  }
  assert(scene.getObjectByName("GateChronometer"));
  const west = scene.getObjectByName("ClockRotorWest");
  const east = scene.getObjectByName("ClockRotorEast");
  assert(west?.isMesh && east?.isMesh && west !== east);
  assert.equal(-west.position.x, east.position.x);
  assert(west.position.x < -4 && east.position.x > 4);
  const origin = new Vector3();
  const rim = new Vector3(.2, 0, 0);
  const anchor = west.localToWorld(origin.clone());
  const before = west.localToWorld(rim.clone());
  const other = east.localToWorld(rim.clone());
  west.rotation.z = Math.PI / 2;
  assert(west.localToWorld(origin).equals(anchor));
  assert(west.localToWorld(rim.clone()).distanceTo(before) > .25);
  assert(east.localToWorld(rim).equals(other));
  // The dial is added later by GateDial. No casing sits ahead of its hit plane.
  assert(!surface(0,0));
  for (const [x,y] of [[0,5.8], [5.81,0], [-5.81,0], [0,-5.95]]) {
    const hit = surface(x,y);
    assert(hit && hit.point.z < .52);
  }
}

export async function checkModels(packModels, parseModel) {
  const { assets, original, packed } = await packModels(root);
  const drei = typeof DreiMeshopt === "function" ? DreiMeshopt() : DreiMeshopt;
  await Promise.all([MeshoptDecoder.ready, drei.ready]);
  // Browser image decoding is out of scope in Node. Check actual PNG bytes
  // separately, then let the real glTF loaders bind the maps without a network.
  globalThis.self ??= globalThis;
  const manager = new LoadingManager();
  manager.addHandler(/\.png$/i, {load(_url, done) { done(new Texture()); }});
  const sceneLoader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
  const dreiLoader = new DreiLoader(manager).setMeshoptDecoder(drei);
  const mechanisms = ["archive_ledger.glb", "gate_clock.glb"];
  for (const name of mechanisms) assert(assets.has(name), "Missing packed " + name);
  assert(assets.has("citadel_atelier.glb"), "Missing packed district architecture");
  let models = 0;
  let triangles = 0;
  const delta = {POSITION: 0, NORMAL: 0, COLOR_0: 0};
  for (const [name, bytes] of assets) {
    if (!name.endsWith(".glb")) continue;
    models++;
    const originalBytes = await readFile(join(root, "models", name));
    const before = parseModel(originalBytes);
    const after = parseModel(bytes);
    for (const field of ["nodes", "materials", "meshes", "scenes", "textures", "samplers"]) {
      assert.deepEqual(after.doc[field], before.doc[field], name + " changed " + field);
    }
    for (const [i, image] of (after.doc.images ?? []).entries()) {
      const data = assets.get(image.uri) ?? await readFile(join(root, "models", image.uri));
      assert.deepEqual(data, before.view(before.doc.images[i].bufferView), name + " changed image");
    }
    const decoded = after.doc.bufferViews.map((view, id) => {
      assert.equal(view.byteOffset % 4, 0);
      assert(view.byteOffset + view.byteLength <= after.doc.buffers[view.buffer].byteLength);
      const ext = view.extensions?.EXT_meshopt_compression;
      if (!ext) {
        assert.equal(view.buffer, 0);
        return after.view(id);
      }
      assert.equal(ext.byteOffset % 4, 0);
      assert(ext.byteOffset + ext.byteLength <= after.bin.length);
      const src = after.bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength);
      const dest = new Uint8Array(view.byteLength);
      const other = new Uint8Array(view.byteLength);
      for (const [decoder, arr] of [[MeshoptDecoder, dest], [drei, other]]) {
        decoder.decodeGltfBuffer(arr, ext.count, ext.byteStride, src, ext.mode, ext.filter);
      }
      assert.deepEqual(dest, other, name + " differs between Three and Drei");
      return dest;
    });
    function unpack(id, source = false) {
      const accessor = (source ? before : after).doc.accessors[id];
      const data = source ? before.view(accessor.bufferView) : decoded[accessor.bufferView];
      const View = {5122: Int16Array, 5123: Uint16Array, 5126: Float32Array}[accessor.componentType];
      const stride = accessor.normalized ? 4 : {SCALAR: 1, VEC3: 3, VEC2: 2}[accessor.type];
      return new View(data.buffer, data.byteOffset, accessor.count * stride);
    }
    for (const mesh of before.doc.meshes) for (const {attributes, indices} of mesh.primitives) {
      const originalIndices = indices == null ? null : unpack(indices, true);
      const packedIndices = indices == null ? null : unpack(indices);
      const count = originalIndices?.length ?? before.doc.accessors[attributes.POSITION].count;
      triangles += count / 3;
      if (name !== "lofi.glb" || attributes.COLOR_0 == null) {
        if (indices != null) assert.deepEqual(packedIndices, originalIndices);
        for (const id of Object.values(attributes)) assert.deepEqual(unpack(id), unpack(id, true));
        continue;
      }
      assert.equal(originalIndices.length, packedIndices.length);
      for (const [kind, id] of Object.entries(attributes)) {
        const from = unpack(id, true);
        const to = unpack(id);
        const normalized = after.doc.accessors[id].normalized;
        for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
          const a = from[originalIndices[i] * 3 + k];
          const b = normalized ? to[packedIndices[i] * 4 + k] / 32767 : to[packedIndices[i] * 3 + k];
          delta[kind] = Math.max(delta[kind], Math.abs(b - a));
          if (kind === "POSITION") {
            const bounds = after.doc.accessors[id];
            assert(b >= bounds.min[k] && b <= bounds.max[k]);
          }
        }
      }
    }
    if (name !== "lofi.glb") {
      for (const loader of [sceneLoader, dreiLoader]) {
        const scene = await load(loader, bytes);
        if (name === "citadel_atelier.glb") {
          for (const part of ["ClockHall","TreasuryMint","MintWheel","Foundry","Astrolabe","Scriptorium","Cloister","Lookout","Spruce","PathLight"]) {
            const obj=scene.getObjectByName(part);
            assert(obj?.children.length>0 && obj.children.length<=3, "Missing or unbatched "+part);
            for (const child of obj.children) {
              const attributes=child.geometry.attributes;
              assert.equal(attributes.color.count,attributes.position.count);
              assert.equal(attributes.uv.count,attributes.position.count);
            }
          }
          assert(bytes.length < originalBytes.length * .42, "Atelier exceeds model budget");
        }
        for (const {name: node, mesh} of after.doc.nodes) {
          if (mesh == null) continue;
          const obj = scene.getObjectByName(node);
          const prim = after.doc.meshes[mesh].primitives[0];
          const mat = after.doc.materials[prim.material];
          assert.equal(obj?.material.name, mat.name);
          assert.equal(obj.geometry.attributes.position.count, before.doc.accessors[prim.attributes.POSITION].count);
          assert.deepEqual(obj.geometry.attributes.normal.array, unpack(prim.attributes.NORMAL, true));
          assert.equal(Boolean(obj.material.normalMap), Boolean(mat.normalTexture));
          assert.equal(Boolean(obj.material.map), Boolean(mat.pbrMetallicRoughness.baseColorTexture));
          assert.equal(obj.material.emissiveIntensity, mat.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1);
        }
        if (mechanisms.includes(name)) verifyMechanism(name, scene);
      }
      if (mechanisms.includes(name)) {
        const from = gzipSync(originalBytes).length, to = gzipSync(bytes).length;
        assert(bytes.length < originalBytes.length && to < from, "Transfer size regressed: " + name);
        console.log(name, originalBytes.length, "→", bytes.length, "bytes, gzip", from, "→", to);
      }
    } else {
      assert(bytes.length < originalBytes.length / 3);
      for (const loader of [sceneLoader, dreiLoader]) {
        const scene = await load(loader, bytes);
        for (const node of ["Head", "Lid-1", "Lid1", "Iris-1", "Iris1", "Arm-1", "Arm1"]) {
          assert(scene.getObjectByName(node), "Missing rig node " + node);
        }
        const names = new Set();
        scene.traverse((o) => { if (o.isMesh) names.add(o.material.name); });
        assert(names.has("Accent") && names.has("Fold"));
      }
      console.log("Portrait model bytes", originalBytes.length, "→", bytes.length);
    }
  }
  for (const [kind, max] of Object.entries(tolerance)) assert(delta[kind] <= max, kind + " error " + delta[kind]);
  assert(models >= 18 && packed < original / 3);
  console.log("Maximum per-component fur errors", delta);
  console.log(`Verified ${models} models, ${triangles} mesh triangles. GLBs and new maps ${original} → ${packed} bytes.`);
}
