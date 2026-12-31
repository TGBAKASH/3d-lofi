import type { AgentId, District } from "../lib/store";

export type Point = [number, number, number];

export const GATE: Point = [0, 0, 44];
export const COUNCIL: Point = [0, 0, -6];
export const DIAL: Point = [0, 7.62, 47.1];

type Place = Exclude<District, "gate" | "tribunal">;
export type Station = {
  id: Place;
  position: Point;
  rotationY: number;
  color: number;
};

export const stations: Station[] = [
  { id: "treasury", position: [-25, 0, 8], rotationY: Math.PI * .28, color: 0x8fd0f0 },
  { id: "redteam", position: [25, 0, 8], rotationY: -Math.PI * .25, color: 0xfa6a64 },
  { id: "archive", position: [-18, 0, 29], rotationY: Math.PI * .18, color: 0xffb454 },
  { id: "execution", position: [18, 0, 29], rotationY: -Math.PI * .18, color: 0x43e0cf },
];

export const beacons: Record<District, Point> = {
  gate: [0, 15, 44],
  tribunal: [0, 12.6, -6],
  treasury: [-25, 7.4, 8],
  redteam: [25, 6.6, 8],
  archive: [-18, 8.65, 29],
  execution: [18, 6.21, 29],
};

export const agentColors: Record<AgentId, number> = {
  GLACIER: 0x9fd6ff, SENTINEL: 0xff6972, ROUTER: 0xffbd61, ARCHIVIST: 0xf7de99, RIPPLE: 0x5ae2cd,
};

// The exported outer terrace is 2.8 m high. New bronze footings add 0.44 m.
// The radial slots line up with gaps between the arches, leaving a clear line
// from each portrait camera to the guardian's face.
export const TERRACE = 2.80;
export const FOOTING = .44;
export const slots = (["GLACIER","SENTINEL","ROUTER","RIPPLE","ARCHIVIST"] as const).map((agent, i) => {
  const yaw = [0, .25, .75, -.75, -.25][i]! * Math.PI;
  const position: Point = [Math.sin(yaw) * 5.65, TERRACE + FOOTING, COUNCIL[2] + Math.cos(yaw) * 5.65];
  return { agent, yaw, position };
});

// Front reading desk, clear of the octagonal dais and the shield.
export function sealSeat(index:number) {
  const x = (index-2)*3.58;
  const position: Point = [x, 3.55, 4.66 - .045*x*x];
  const rotation: Point = [-.58, -.039*x, 0];
  return {position, rotation};
}

export type Shot = { pos: Point; look: Point };
const viewpoints: Record<District | "overview", Shot> = {
  gate:      { pos: [5.4, 11.6, 86], look: [0, 7.65, 45] },
  tribunal:  { pos: [0, 18, 26], look: [0, .25, -6] },
  treasury:  { pos: [-13.8, 8.1, 17.26], look: [-25, 3.28, 8] },
  redteam:   { pos: [11, 10.5, 21], look: [25, 3, 8] },
  archive:   { pos: [-7.5, 9.2, 15.875], look: [-15.3, 3.25, 25.625] },
  execution: { pos: [6, 10, 15], look: [18, 2.55, 29] },
  overview:  { pos: [0, 89, 71], look: [0, 1, 17] },
};

export function framing(district: District, overview: boolean, guardian: AgentId | null, aspect: number, compact = false): Shot {
  let shot = viewpoints[overview ? "overview" : district];
  let minAspect = overview ? 1.15 : district === "gate" ? 1.04 : 1;
  // A short landscape map has no transfer overlay. Move up to the
  // controls so the console remains usable in the shallow viewport.
  if (district === "execution" && !overview && compact && aspect > 1.8) {
    shot = {pos:[10.2,7.4,19.9],look:[18,3.6,29]};
  }
  if (!overview && district === "tribunal" && guardian) {
    const slot = slots.find(s => s.agent === guardian)!;
    const [x,y,z] = slot.position;
    const a = slot.yaw;
    shot = {
      pos: [x + Math.sin(a) * 6.3, y + 2.5, z + Math.cos(a) * 6.3],
      look: [x, y + 1.32, z],
    };
    minAspect = .82;
  }
  const { look, pos } = shot;
  const pullBack = Math.max(1, minAspect / Math.max(district === "gate" && !overview ? .82 : .55, aspect));
  return { look: [...look], pos: pos.map((v,i) => look[i]! + (v - look[i]!) * pullBack) as Point };
}
