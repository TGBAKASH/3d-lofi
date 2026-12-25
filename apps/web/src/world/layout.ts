export interface DistrictDef {
  id: "treasury" | "tribunal" | "redteam" | "archive" | "execution";
  label: string;
  sub: string;
  position: [number, number, number];
  radius: number;
  color: number;
  model: string;
  rotationY?: number;
}

/** Five inner districts arranged in a ring around the central Tribunal. */
export const DISTRICTS: DistrictDef[] = [
  {
    id: "treasury",
    label: "THE TREASURY",
    sub: "Vault & permissions",
    position: [-25, 0, 8],
    radius: 7.2,
    color: 0x8fd0f0,
    model: "/models/station_treasury.glb",
    rotationY: Math.PI * 0.28,
  },
  {
    id: "tribunal",
    label: "THE TRIBUNAL",
    sub: "Yeti council",
    position: [0, 0, -6],
    radius: 12.2,
    color: 0xbfe6ff,
    model: "/models/tribunal_monolith.glb",
    rotationY: 0,
  },
  {
    id: "redteam",
    label: "RED-TEAM CHAMBER",
    sub: "Attack arena",
    position: [25, 0, 8],
    radius: 7.2,
    color: 0xff3b4d,
    model: "/models/station_redteam.glb",
    rotationY: -Math.PI * 0.25,
  },
  {
    id: "archive",
    label: "THE ARCHIVE",
    sub: "Evidence records",
    position: [-18, 0, 29],
    radius: 7.0,
    color: 0xffb454,
    model: "/models/station_archive.glb",
    rotationY: Math.PI * 0.18,
  },
  {
    id: "execution",
    label: "EXECUTION CHAMBER",
    sub: "Sign & broadcast",
    position: [18, 0, 29],
    radius: 7.0,
    color: 0x43e0cf,
    model: "/models/station_execution.glb",
    rotationY: -Math.PI * 0.18,
  },
];

/**
 * Elevated cinematic camera framing per district.
 * Targets are slightly offset right (+X) so the hero architecture & Yetis sit cleanly
 * in the open left 60% of the viewport beside the right-hand command panel!
 */
export const DISTRICT_CAMERA: Record<
  string,
  { pos: [number, number, number]; look: [number, number, number] }
> = {
  gate: { pos: [6, 25, 35], look: [8, 5.2, -5] },
  treasury: { pos: [-9, 10.5, 22], look: [-20, 3.8, 8] },
  tribunal: { pos: [7, 11.5, 16], look: [4.5, 4.8, -6] },
  redteam: { pos: [14, 11.0, 23], look: [28, 3.6, 8] },
  archive: { pos: [-5, 11.5, 16], look: [-14, 3.6, 29] },
  execution: { pos: [6, 11.5, 16], look: [15, 3.6, 29] },
  overview: { pos: [0, 42, 62], look: [0, 0, 8] },
};

/** Exact world coordinates for the 5 carved pedestals on the Tribunal dais (radius 5.65m, height 3.24m). */
export const YETI_COUNCIL_SLOTS: {
  agent: "GLACIER" | "SENTINEL" | "ROUTER" | "ARCHIVIST" | "RIPPLE";
  pedestalIndex: number;
  position: [number, number, number];
  facingY: number;
}[] = (
  [
    ["GLACIER", 0],
    ["SENTINEL", 1],
    ["ROUTER", 2],
    ["ARCHIVIST", 3],
    ["RIPPLE", 4],
  ] as const
).map(([agent, idx]) => {
  const a = (idx / 5) * Math.PI * 2 - Math.PI / 2;
  const bx = Math.cos(a) * 5.65;
  const by = Math.sin(a) * 5.65;
  // Blender (x, y, z) -> Three.js (x, z, -y), relative to Tribunal center (0, 0, -6)
  const x = bx;
  const z = -6 - by;
  const facingY = Math.atan2(0 - x, -6 - z);
  return { agent, pedestalIndex: idx, position: [x, 3.24, z] as [number, number, number], facingY };
});
