import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { slots, stations } from "./layout";

const models = [
  "citadel_gate", "gate_clock", "tribunal_monolith", "citadel_wall_segment", "ice_crystal_cluster", "alpine_peak",
  "archive_ledger", "citadel_atelier",
  ...stations.map(s => "station_" + s.id),
  ...slots.map(s => "yeti_" + s.agent.toLowerCase()),
];
const maps = ["basalt", "snow"].flatMap(name =>
  ["albedo", "rough", "normal"].map(layer => "/textures/" + name + "_" + layer + ".png"));
export const assetCount = models.length + maps.length;

export interface SceneAssets {
  sources: Record<string, THREE.Group>;
  textures: THREE.Texture[];
}

// Only resolved assets live across attempts. An interrupted download must
// never poison the next visit or force a second copy of the whole map.
const sources = new Map<string, THREE.Group>();
const images = new Map<string, HTMLImageElement>();
let complete: SceneAssets | undefined;

async function read(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const response = await fetch(url, { signal, mode: "same-origin" });
  if (!response.ok) throw new Error("Scene asset unavailable");
  return response;
}

async function decodeImage(url: string, signal: AbortSignal) {
  const cached = images.get(url);
  if (cached) return cached;
  const blob = await (await read(url, signal)).blob();
  signal.throwIfAborted();
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await image.decode();
    signal.throwIfAborted();
    images.set(url, image);
    return image;
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

function checkModel(name: string, scene: THREE.Group) {
  // Close-up skeletons compile lazily when the camera enters the courtroom.
  // Reject an incomplete source inside the recoverable loader, before any
  // animation callback could attempt to bind a missing mesh.
  if(name.startsWith("yeti_")){
    const id=name.slice(5).toUpperCase();
    for(const key of ["Body","Armor","Accent","Eyes","Glow","Sockets","Relic","Halo"]){
      const part=scene.getObjectByName(id+"_"+key);
      if(!(part instanceof THREE.Mesh) || !(part.material instanceof THREE.MeshStandardMaterial) ||
        !part.geometry.getIndex() || !part.geometry.getAttribute("position") || !part.geometry.getAttribute("normal")){
        throw new Error("Incomplete guardian model");
      }
    }
  }
  if (name === "citadel_atelier") {
    for (const part of ["ClockHall","TreasuryMint","MintWheel","Foundry","Astrolabe","Scriptorium","Cloister","Lookout","Spruce","PathLight"]) {
      const node = scene.getObjectByName(part);
      if (!node?.children.length || node.children.some(child =>
        !(child instanceof THREE.Mesh) || !child.geometry.getAttribute("color"))) {
        throw new Error("Incomplete district architecture");
      }
    }
  }
  const mesh = scene.getObjectByProperty("isMesh", true);
  if (!mesh || (name === "gate_clock" && (!scene.getObjectByName("ClockRotorWest") || !scene.getObjectByName("ClockRotorEast"))) ||
      (name === "tribunal_monolith" && !(scene.getObjectByName("Tribunal_Core") instanceof THREE.Mesh)) ||
      (name === "archive_ledger" && !(scene.getObjectByName("Ledger_Parchment") instanceof THREE.Mesh))) {
    throw new Error("Incomplete Citadel model");
  }
}

export async function loadScene(signal: AbortSignal, progress: (count: number) => void): Promise<SceneAssets> {
  if (complete) return complete;
  const pending = new Map<string, Promise<HTMLImageElement>>();
  function image(path: string) {
    // Packed model maps can point at ../textures/ or a shared models/maps/ image.
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) return Promise.reject(new Error("Unexpected scene image"));
    const key = url.pathname;
    if (!pending.has(key)) pending.set(key, decodeImage(key, signal));
    return pending.get(key)!;
  }
  let count = 0;
  function done() {
    signal.throwIfAborted();
    progress(++count);
  }
  async function model(name: string) {
    if (!sources.has(name)) {
      const bytes = await (await read("/models/" + name + ".glb", signal)).arrayBuffer();
      signal.throwIfAborted();
      const manager = new THREE.LoadingManager();
      // GLTFLoader normally logs a missing map and silently returns untextured
      // materials. Treat it as an incomplete model instead, so Retry can fix it.
      let missing = false;
      class SharedTexture extends THREE.TextureLoader {
        load(url: string, onLoad?: (texture: THREE.Texture<HTMLImageElement>) => void) {
          const texture = new THREE.Texture<HTMLImageElement>();
          image(url).then(data => {
            texture.image = data;
            texture.needsUpdate = true;
          }, () => { missing = true; }).then(() => onLoad?.(texture));
          return texture;
        }
      }
      manager.addHandler(/\.png$/i, new SharedTexture(manager));
      manager.onError = () => { missing = true; };
      const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
      const { scene } = await loader.parseAsync(bytes, "/models/");
      signal.throwIfAborted();
      if (missing) throw new Error("Missing model image");
      checkModel(name, scene);
      sources.set(name, scene);
    }
    done();
  }
  async function tile(path: string) {
    const texture = new THREE.Texture(await image(path));
    texture.needsUpdate = true;
    done();
    return texture;
  }
  const [, textures] = await Promise.all([
    Promise.all(models.map(model)), Promise.all(maps.map(tile)),
  ]);
  signal.throwIfAborted();
  return complete = { sources: Object.fromEntries(sources), textures };
}
