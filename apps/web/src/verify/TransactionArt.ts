import * as T from "three";
import type { GraphPoint } from "./TransactionMap.ts";

const TAU = Math.PI * 2;
const navy = "#16384e", slate = "#30536a", steel = "#87b6c8", ice = "#d9f6ff", copper = "#efac59";
const stone = "#24445a";

/** Flatten the small mechanical details into a single vertex-coloured mesh.
 * No texture downloads, nested frame loops or per-facet draw calls. */
class Sculpture {
  private vertices: number[] = [];
  private colors: number[] = [];
  private color = new T.Color();
  triangle(a: T.Vector3, b: T.Vector3, c: T.Vector3, tint: string, shade = 1) {
    this.vertices.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.color.set(tint).multiplyScalar(shade);
    for (let i = 0; i < 3; i++) this.colors.push(this.color.r, this.color.g, this.color.b);
  }
  add(shape: T.BufferGeometry, color: string, x: number, y: number, z: number, turn = 0, tilt = 0, roll = 0) {
    shape.rotateZ(roll).rotateX(tilt).rotateY(turn).translate(x, y, z);
    const pos = shape.getAttribute("position");
    const idx = shape.index;
    const p = (i: number) => new T.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i);
    for (let i = 0; i < (idx ? idx.count : pos.count); i += 3) this.triangle(p(i), p(i + 1), p(i + 2), color);
    shape.dispose();
  }
  drum(color: string, top: number, base: number, y: number, h: number, sides = 12, x = 0, z = 0, turn = 0) {
    this.add(new T.CylinderGeometry(top, base, h, sides), color, x, y, z, turn);
  }
  bar(color: string, x: number, y: number, z: number, w: number, h: number, d: number, turn = 0, roll = 0) {
    this.add(new T.BoxGeometry(w, h, d), color, x, y, z, turn, 0, roll);
  }
  band(color: string, r: number, thick: number, y: number, sides = 24) {
    this.add(new T.TorusGeometry(r, thick, 5, sides), color, 0, y, 0, 0, Math.PI / 2);
  }
  gem(color: string, x: number, y: number, z: number, r: number, height: number, turn = 0) {
    this.add(new T.OctahedronGeometry(r).scale(1, height / r, 1), color, x, y, z, turn);
  }
  finish() {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(this.vertices, 3));
    geometry.setAttribute("color", new T.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function mapTint(point: GraphPoint) {
  if (point.flagged) return "#ff835e";
  switch (point.kind) {
    case "sender": return "#8bc7fc";
    case "recipient": return "#49dac4";
    case "balance": case "effect": return "#6cd4bf";
    case "command": return "#ffc275";
    case "gas": case "object": return "#98bde2";
    default: return "#a6dfee";
  }
}

/** Miniatures for the inspection table. Each silhouette denotes a record type,
 * and no lamp or moving item is used as a claim of execution. */
export function markerGeometry(p: GraphPoint) {
  const s = new Sculpture(), accent = mapTint(p);
  const major = ["sender", "recipient", "command"].includes(p.kind);
  const size = major ? .68 : .52;
  s.drum(navy, size * .94, size, .065, .17, 8);
  s.drum(steel, size, size * .96, .155, .052, 8);
  s.drum(major ? slate : stone, size * .89, size, .205, .065, 8);
  s.drum(navy, size * .69, size * .78, .242, .034, 8);
  s.band(accent, size * .765, .022, .264, 8);
  for (let i = 0; i < 8; i++) {
    const a = TAU * i / 8;
    s.bar(i % 2 === 0 ? ice : accent, Math.sin(a) * size * .925, .238, Math.cos(a) * size * .925, .072, .06, .087, a);
  }
  if (p.kind === "sender" || p.kind === "recipient") {
    // Gatehouse with copper cap and a pair of ice buttresses.
    for (const sign of [-1, 1]) {
      const x = sign * .284;
      s.drum(slate, .131, .176, .5, .55, 6, x, .018);
      s.drum(accent, .148, .126, .696, .058, 6, x, .018);
      s.drum(steel, .156, .168, .81, .115, 6, x, .018);
      s.drum(ice, .025, .16, .982, .241, 6, x, .018);
      s.bar(ice, x, .459, .152, .048, .298, .036);
    }
    s.bar(slate, 0, .704, 0, .57, .18, .202);
    s.bar(copper, 0, .803, 0, .56, .062, .256);
    s.gem(accent, 0, .57, .183, .135, .25, .3);
    if (p.kind === "recipient") s.gem(ice, 0, .926, 0, .146, .201);
  } else if (p.kind === "command") {
    // Horizontal, vertical and angled rings enclose the command spindle.
    s.drum(slate, .279, .331, .374, .23, 8);
    s.drum(copper, .3, .3, .494, .045, 8);
    s.gem(accent, 0, .786, 0, .272, .385, .37);
    s.add(new T.TorusGeometry(.435, .04, 6, 24), steel, 0, .767, 0, -.46, .56);
    s.add(new T.TorusGeometry(.465, .025, 6, 24), copper, 0, .767, 0, .72, -.56);
    for (const sign of [-1, 1]) s.bar(ice, sign * .412, .506, 0, .078, .493, .118);
    if (p.entries[0]!.label === "SplitCoins") {
      for (const sign of [-1, 1]) s.gem(ice, sign * .346, .86, .202, .076, .11);
    }
  } else if (p.kind === "object" || p.kind === "package" || p.kind === "effect") {
    // Notched cargo case with two high-contrast binding straps.
    const a = -.43;
    s.bar(steel, 0, .495, 0, .49, .43, .49, a);
    s.bar(slate, 0, .617, 0, .508, .055, .508, a);
    s.bar(accent, 0, .734, 0, .486, .068, .486, a);
    for (const turn of [a, a + Math.PI / 2]) s.bar(navy, 0, .531, 0, .096, .486, .525, turn);
    s.gem(ice, 0, .809, 0, .106, .071);
  } else if (p.kind === "gas" || p.kind === "balance") {
    for (let i = 0; i < 3; i++) {
      const x = [0, -.027, .02][i]!;
      s.drum(i === 2 ? accent : steel, .295, .31, .325 + i * .136, .115, 16, x);
      s.drum(navy, .292, .29, .388 + i * .136, .025, 16, x);
    }
    s.band(accent, .228, .025, .681);
    s.gem(ice, .01, .716, 0, .125, .092, .28);
  } else {
    const multi = p.kind === "shared" || p.entries.length > 1;
    if (multi) {
      for (const a of [0, 2.0944, 4.1888]) {
        s.gem(accent, Math.cos(a) * .171, .565, Math.sin(a) * .171, .161, .325, a);
      }
    } else {
      s.gem(accent, 0, .558, 0, .29, .364, .52);
      s.band(steel, .277, .029, .512, 8);
      s.gem(ice, .052, .76, .087, .1, .171);
    }
  }
  return s.finish();
}

/** Carved slate and snow shelves away from the dependency lanes. Seeded
 * hand-shaped silhouettes keep the same framing across every selection. */
export function ridgeGeometry(portrait: boolean) {
  const s = new Sculpture();
  const hills = portrait ? [[-3.7, -7.2, 1.8, 1.7], [.1, -8.5, 2.9, 1.45], [3.7, -7.6, 2.4, 1.8],
    [-5.2, 3.8, 1.5, 1.4], [4.9, 2.8, 1.7, 1.1]] :
    [[-7.75, -4.7, 2.82, 2.45], [-5.15, -5.95, 2.3, 2.15], [-2.38, -6.25, 2.56, 1.35],
      [3.77, -6.58, 3.4, 1.8], [6.69, -5.12, 2.42, 2], [8.36, -3.73, 1.92, 1.29],
      [-8.5, 2.64, 1.9, 1.07], [8.83, 2, 2.28, 1.34], [-6.94, 5.84, 2.39, .85], [7.08, 5.7, 2.37, .88]];
  for (const [i, hill] of hills.entries()) {
    const [x, z, r, height] = hill as [number, number, number, number];
    const apex = new T.Vector3(x + Math.sin(i * 2.7) * r * .22, height, z);
    const foot: T.Vector3[] = [], snow: T.Vector3[] = [], knee: T.Vector3[] = [];
    for (let j = 0; j < 13; j++) {
      const a = TAU * j / 13;
      const radius = r * (.88 + .19 * Math.sin(5 * a + i));
      const base = new T.Vector3(x + Math.sin(a) * radius, -.46, z + Math.cos(a) * radius);
      foot.push(base);
      const line = base.clone().lerp(apex, .30 + .095 * Math.sin(4 * a + i));
      line.x += .114 * Math.cos(3 * a + i);
      knee.push(line);
      snow.push(line.clone().lerp(apex, .45 + .18 * Math.sin(5 * a + i * 1.7)));
    }
    for (let j = 0; j < 13; j++) {
      const k = (j + 1) % 13, shade = .76 + .17 * Math.sin(i + j * 2.1);
      s.triangle(foot[j]!, foot[k]!, knee[k]!, "#21465e", shade);
      s.triangle(foot[j]!, knee[k]!, knee[j]!, "#365469", shade);
      s.triangle(knee[j]!, knee[k]!, snow[k]!, "#48657a", shade);
      s.triangle(knee[j]!, snow[k]!, snow[j]!, "#68859a", shade);
      s.triangle(snow[j]!, snow[k]!, apex, "#c7dfeb", shade);
    }
  }
  return s.finish();
}

export function soundings() {
  return new T.ShaderMaterial({
    uniforms: {},
    vertexShader: `
      varying vec2 worldXZ;
      void main() {
        worldXZ = (modelMatrix * vec4(position, 1.)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      varying vec2 worldXZ;
      float stripe(float n, float width) {
        float d = abs(fract(n - 0.5) - 0.5);
        return 1.0 - smoothstep(0., width * max(.001, fwidth(n)), d);
      }
      void main() {
        vec2 p = worldXZ;
        float relief = 0.53 * sin(p.x*.91 + sin(p.y*1.2)) + .29 * cos(1.17*p.y + p.x*.47)
          + .10 * sin(2.1*p.x + .38*p.y) + .09 * cos(2.4*p.y - sin(.9*p.x));
        float r = length(p * vec2(.106,.144));
        float depth = smoothstep(.03,1.10,r + relief*.115);
        vec3 sea = mix(vec3(.018,.085,.128), vec3(.004,.022,.043), depth);
        float contour = stripe(r*10.0 + relief*1.6, 1.04);
        vec2 q = p / 1.31;
        float grid = max(stripe(q.x,.95),stripe(q.y,.95));
        float crosshair = stripe(q.x,1.05)*stripe(q.y,5.) + stripe(q.y,1.05)*stripe(q.x,5.);
        sea += vec3(.026,.078,.089) * (contour * (.13+.48*depth) + grid*.13 + crosshair*.55);
        gl_FragColor = vec4(sea, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
}
