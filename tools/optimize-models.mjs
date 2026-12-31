/**
 * Build-time GLB packing for the static Blender and Three exports in public/models.
 * Serve the same URLs in dev and production without modifying the original models.
 * Run `node tools/optimize-models.mjs --check` to audit the results in memory.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const EXT = "EXT_meshopt_compression";
// Limit this exporter-specific pass to the known sources. Additional GLBs (for
// example skinned or animated assets) still go through Vite as supplied.
const exported = /^(?:lofi|alpine_peak|archive_ledger|gate_clock|ice_crystal_cluster|tribunal_monolith|citadel_(?:atelier|gate|wall_segment)|station_(?:archive|execution|redteam|treasury)|yeti_(?:archivist|glacier|ripple|router|sentinel))\.glb$/;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const align = (n) => Math.ceil(n / 4) * 4;
const bytesOf = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

export function parseModel(file) {
  const n = file.readUInt32LE(12);
  assert.equal(file.toString("ascii", 0, 4), "glTF");
  assert.equal(file.readUInt32LE(4), 2);
  assert.equal(file.readUInt32LE(8), file.byteLength);
  assert.equal(file.readUInt32LE(16), 0x4e4f534a);
  assert.equal(file.readUInt32LE(24 + n), 0x004e4942);
  const doc = JSON.parse(file.toString("utf8", 20, 20 + n));
  const bin = file.subarray(28 + n);
  const view = (id) => {
    const {byteOffset = 0, byteLength} = doc.bufferViews[id];
    return bin.subarray(byteOffset, byteOffset + byteLength);
  };
  return { doc, bin, view };
}

function writeModel(doc, chunks) {
  const json = Buffer.from(JSON.stringify(doc));
  const size = align(json.length);
  const bin = Buffer.concat(chunks);
  const out = Buffer.alloc(28 + size + bin.length, 0x20);
  out.write("glTF");
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(size, 12);
  out.write("JSON", 16);
  json.copy(out, 20);
  out.writeUInt32LE(bin.length, 20 + size);
  out.write("BIN\0", 24 + size);
  bin.copy(out, 28 + size);
  return out;
}

// Each generated lock of fur ends at a point. Only one of the two coincident
// end vertices is referenced. Compact by index, retaining every triangle.
function compactFur(doc, arrays) {
  const fur = new Map();
  for (const mesh of doc.meshes) for (const {attributes, indices} of mesh.primitives) {
    if (attributes.COLOR_0 == null || indices == null) continue;
    const count = doc.accessors[attributes.POSITION].count;
    const order = [];
    const remap = new Int32Array(count).fill(-1);
    arrays[indices] = arrays[indices].map((i) => {
      if (remap[i] === -1) remap[i] = order.push(i) - 1;
      return remap[i];
    });
    const index = doc.accessors[indices];
    index.min = [0];
    index.max = [order.length - 1];
    for (const [kind, id] of Object.entries(attributes)) {
      assert(!fur.has(id) && doc.accessors[id].type === "VEC3" && doc.accessors[id].count === count);
      const source = arrays[id];
      const compact = new Float32Array(order.length * 3);
      order.forEach((i, j) => compact.set(source.subarray(i * 3, i * 3 + 3), j * 3));
      doc.accessors[id].count = order.length;
      arrays[id] = compact;
      fur.set(id, kind);
    }
  }
  return fur;
}

function encodeStream(encoder, decoder, acc, array, fur) {
  const { count } = acc;
  const mode = acc.type === "SCALAR" ? "INDICES" : "ATTRIBUTES";
  let byteStride = array.byteLength / count;
  let bytes = bytesOf(array);
  let filter = "NONE";
  if (fur) {
    delete acc.min;
    delete acc.max;
    if (fur === "NORMAL") {
      const four = new Float32Array(4 * count);
      for (let i = 0; i < count; i++) four.set(array.subarray(3 * i, 3 * i + 3), 4 * i);
      byteStride = 8;
      filter = "OCTAHEDRAL";
      bytes = encoder.encodeFilterOct(four, count, byteStride, 12);
      acc.componentType = 5122;
      acc.normalized = true;
    } else {
      filter = "EXPONENTIAL";
      bytes = encoder.encodeFilterExp(array, count, byteStride, fur === "POSITION" ? 18 : 12, "SharedComponent");
    }
  }
  // Version 0 is readable by the built-in Three and Drei decoders.
  const encoded = encoder.encodeGltfBuffer(bytes, count, byteStride, mode, 0);
  if (fur === "POSITION") {
    const points = new Float32Array(count * 3);
    decoder.decodeGltfBuffer(bytesOf(points), count, byteStride, encoded, mode, filter);
    acc.min = [Infinity, Infinity, Infinity];
    acc.max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i++) {
      acc.min[i % 3] = Math.min(acc.min[i % 3], points[i]);
      acc.max[i % 3] = Math.max(acc.max[i % 3], points[i]);
    }
  }
  return {encoded, count, byteStride, mode, filter};
}

function compress(name, file, textures, encoder, decoder) {
  const {doc, view} = parseModel(file);
  assert(doc.buffers.length === 1 && !doc.animations && !doc.skins);
  for (const image of doc.images ?? []) {
    assert.equal(image.mimeType, "image/png");
    image.uri = textures(view(image.bufferView));
    delete image.bufferView;
  }
  const arrays = doc.accessors.map((acc) => {
    const src = doc.bufferViews[acc.bufferView];
    const bytes = view(acc.bufferView);
    const Typed = acc.componentType === 5126 ? Float32Array : Uint16Array;
    const width = {VEC3: 3, VEC2: 2, SCALAR: 1}[acc.type];
    assert(!acc.sparse && !acc.byteOffset && [5126, 5123].includes(acc.componentType));
    assert(!src.byteStride || src.byteStride === width * Typed.BYTES_PER_ELEMENT);
    return new Typed(bytes.buffer, bytes.byteOffset, acc.count * width);
  });
  // The untextured clock and ledger are also Blender exports. Preserve every
  // position and normal exactly, even if their exporter adds vertex colors.
  const fur = name === "lofi.glb" ? compactFur(doc, arrays) : new Map();
  // The clock and book have many repeated flat faces. Meshopt squeezes their
  // normals only slightly but destroys the repetition that HTTP compression
  // exploits. Store those streams directly in the GLB's primary buffer.
  const direct = new Set();
  if (name === "archive_ledger.glb" || name === "gate_clock.glb") {
    for (const mesh of doc.meshes) for (const primitive of mesh.primitives) direct.add(primitive.attributes.NORMAL);
  }
  const seen = new Map();
  const views = [];
  const chunks = [];
  let written = 0;
  let decoded = 0;
  doc.accessors.forEach((acc, i) => {
    if (direct.has(i)) {
      const bytes = bytesOf(arrays[i]);
      assert.equal(bytes.byteLength % 4, 0);
      acc.bufferView = views.push({buffer: 0, byteOffset: written, byteLength: bytes.byteLength, target: 34962}) - 1;
      chunks.push(bytes);
      written += bytes.byteLength;
      return;
    }
    const {encoded, ...info} = encodeStream(encoder, decoder, acc, arrays[i], fur.get(i));
    const key = JSON.stringify(info) + sha(encoded);
    if (!seen.has(key)) {
      const byteLength = info.count * info.byteStride;
      const data = {buffer: 0, byteOffset: written, byteLength: encoded.length, ...info};
      const stream = {buffer: 1, byteOffset: decoded, byteLength, extensions: {[EXT]: data}};
      if (info.mode === "ATTRIBUTES") stream.byteStride = info.byteStride;
      seen.set(key, views.length);
      views.push(stream);
      chunks.push(encoded, Buffer.alloc(align(encoded.length) - encoded.length));
      written += align(encoded.length);
      decoded += align(byteLength);
    }
    acc.bufferView = seen.get(key);
  });
  doc.bufferViews = views;
  doc.buffers = [
    {byteLength: written},
    {byteLength: decoded, extensions: {[EXT]: {fallback: true}}},
  ];
  const required = fur.size ? [EXT, "KHR_mesh_quantization"] : [EXT];
  doc.extensionsUsed = [...(doc.extensionsUsed ?? []), ...required];
  doc.extensionsRequired = [...(doc.extensionsRequired ?? []), ...required];
  return writeModel(doc, chunks);
}

export async function packModels(publicDir) {
  // The package root initializes two additional WebAssembly modules for
  // simplification and clustering, neither of which is used here.
  const [{MeshoptEncoder}, {MeshoptDecoder}] = await Promise.all([
    import("meshoptimizer/encoder"), import("meshoptimizer/decoder"),
  ]);
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const assets = new Map();
  const urls = new Map();
  const textures = join(publicDir, "textures");
  for (const file of await readdir(textures)) {
    if (file.endsWith(".png")) urls.set(sha(await readFile(join(textures, file))), "../textures/" + file);
  }
  const sharedImage = (bytes) => {
    const hash = sha(bytes);
    if (!urls.has(hash)) {
      const uri = "maps/" + hash.slice(0, 20) + ".png";
      urls.set(hash, uri);
      assets.set(uri, Buffer.from(bytes));
    }
    return urls.get(hash);
  };
  const models = join(publicDir, "models");
  let original = 0;
  for (const name of (await readdir(models)).sort()) {
    if (!exported.test(name)) continue;
    const input = await readFile(join(models, name));
    original += input.length;
    try {
      assets.set(name, compress(name, input, sharedImage, MeshoptEncoder, MeshoptDecoder));
    } catch (cause) {
      throw new Error(`Unexpected GLB layout in ${name}. Check the exporter before packing.`, { cause });
    }
  }
  const packed = [...assets.values()].reduce((n, a) => n + a.length, 0);
  return {assets, original, packed};
}

/** Vite copies public/ before writing emitted assets. Only these copies change. */
export function optimizeModels() {
  let root;
  let cache;
  const ensure = () => cache ??= packModels(root);
  return {
    name: "citadel-models",
    configResolved(config) { root = config.publicDir; },
    buildStart() { cache = undefined; },
    configureServer(server) {
      const tags = new WeakMap();
      server.watcher.on("all", (_, path) => {
        if (/[\\/](models|textures)[\\/][^\\/]+\.(glb|png)$/i.test(path)) cache = undefined;
      });
      server.middlewares.use("/models", async (req, res, next) => {
        if (!["GET", "HEAD"].includes(req.method)) return next();
        const name = req.url.split("?")[0].slice(1);
        try {
          const data = (await ensure()).assets.get(name);
          if (!data) return next();
          const image = name.endsWith(".png");
          if (!tags.has(data)) tags.set(data, '"' + sha(data) + '"');
          res.setHeader("ETag", tags.get(data));
          res.setHeader("Cache-Control", image ? "public, max-age=31536000, immutable" : "no-cache");
          if (req.headers["if-none-match"] === tags.get(data)) {
            res.statusCode = 304;
            return res.end();
          }
          res.setHeader("Content-Type", image ? "image/png" : "model/gltf-binary");
          res.setHeader("Content-Length", data.length);
          res.end(req.method === "HEAD" ? undefined : data);
        } catch (error) {
          server.config.logger.warnOnce("Serving original Citadel models. " + error.message);
          next();
        }
      });
    },
    async generateBundle() {
      const {assets, original, packed} = await ensure();
      for (const [name, source] of assets) this.emitFile({ type: "asset", fileName: "models/" + name, source });
      this.info(`Citadel GLBs and additional maps: ${original} → ${packed} bytes`);
    },
  };
}

if (import.meta.main && process.argv.includes("--check")) {
  const { checkModels } = await import("./optimize-models.test.mjs");
  await checkModels(packModels, parseModel);
}
