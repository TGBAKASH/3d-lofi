import * as THREE from "three";

/**
 * Procedural PBR-ish materials for the Glacial Noir palette.
 * No external textures required: variation comes from vertex normals,
 * roughness and emissive accents. Custom textures from Blender bake are
 * optional and referenced only if files exist.
 */
export interface Palette {
  stone: number;
  snow: number;
  ice: number;
  obsidian: number;
  ember: number;
  glacier: number;
  blood: number;
  gold: number;
  teal: number;
  record: number;
}

export const PALETTE: Palette = {
  stone: 0x1b2026,
  snow: 0xc8d6e0,
  ice: 0x8fb4c9,
  obsidian: 0x0a0d11,
  ember: 0x7fa8c4,
  glacier: 0xbfe3f2,
  blood: 0xff3b4d,
  gold: 0xffb454,
  teal: 0x43e0cf,
  record: 0xd8c9a8,
};

export function stoneMaterial(tint = 0x1b2026, roughness = 0.92): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: tint, roughness, metalness: 0.06 });
}

export function iceMaterial(opacity = 0.55): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: 0xbfe3f2,
    roughness: 0.08,
    metalness: 0.0,
    transmission: 0.6,
    thickness: 1.2,
    ior: 1.3,
    transparent: true,
    opacity,
  });
}

export function metalMaterial(tint = 0x2a3138, roughness = 0.35): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: tint, roughness, metalness: 0.85 });
}

export function emissiveMaterial(color: number, intensity = 2.2): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.4,
    metalness: 0.2,
  });
}

export function glassMaterial(tint = 0x9fd8e8): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: tint,
    roughness: 0.05,
    metalness: 0.0,
    transmission: 0.9,
    thickness: 0.4,
    ior: 1.45,
    transparent: true,
    opacity: 0.5,
  });
}
