import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mapTint, markerGeometry, ridgeGeometry, soundings } from "./TransactionArt.ts";
import { graphCoords, type GraphMap, type GraphPoint } from "./TransactionMap.ts";

export interface SceneInput {
  diagram: GraphMap;
  selected: string;
  hover: string | null;
  motion: boolean;
}
export interface GraphScene {
  update(input: SceneInput): void;
  turn(amount: number): void;
  zoom(amount: number): void;
  reset(): void;
  close(): void;
}
interface Site {
  item: GraphPoint;
  base: T.Vector3;
  art: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  ring: T.Mesh<T.TorusGeometry, T.MeshBasicMaterial>;
}
interface Route {
  from: string;
  to: string;
  geometry: T.BufferGeometry;
  material: T.MeshBasicMaterial;
  warning: boolean;
}
const limit = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

/** Draw a directional, raised line using real dependency endpoints. An arrow is
 * fixed to each path. Idle scenes have no render loop and imply no activity. */
function routeShape(from: Site, to: Site, portrait: boolean, index: number) {
  const a = from.base.clone().setY(.193), b = to.base.clone().setY(.193);
  const d = b.clone().sub(a);
  const mid = a.clone().lerp(b, .5);
  const across = portrait ? d.z : d.x;
  const lane = portrait ? d.x : d.z;
  const long = Math.abs(across) > 3.95 || Math.abs(lane) > 3.9;
  if (long) {
    mid.y += .57;
    const offset = (index % 2 === 0 ? 1 : -1) * .88;
    if (Math.abs(d.x) > Math.abs(d.z)) mid.z += offset;
    else mid.x += offset;
  } else {
    mid.y += .17;
    // A portrait path runs underneath the source's label. Curve the line
    // into the open gutter beside it so the direction arrow stays visible.
    if (portrait && Math.abs(lane) < .01) mid.x += from.base.x > 0 ? 2.21 : -2.21;
  }
  const curve = new T.QuadraticBezierCurve3(a, mid, b);
  const tube = new T.TubeGeometry(curve, long ? 26 : 12, .023, 6, false);
  const t = portrait && Math.abs(lane) < .01 ? .51 : .575;
  const head = new T.ConeGeometry(.091, .235, 6);
  head.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), curve.getTangentAt(t)));
  const at = curve.getPointAt(t);
  head.translate(at.x, at.y, at.z);
  const shape = mergeGeometries([tube, head])!;
  tube.dispose(); head.dispose();
  return shape;
}

export function openTransactionScene(canvas: HTMLCanvasElement, labels: HTMLElement, initial: SceneInput,
  select: (id: string) => void, hover: (id: string | null) => void, fail: () => void): GraphScene {
  const context = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  if (!context) throw new Error("WebGL 2 unavailable");
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: false });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.09;
  renderer.setClearColor("#0b253a");
  const scene = new T.Scene();
  const cam = new T.OrthographicCamera(-8, 8, 5, -5, .1, 100);
  const table = new T.Group();
  scene.add(table);
  const hemi = new T.HemisphereLight("#def6ff", "#496380", 1.48);
  const key = new T.DirectionalLight("#effaff", 2.31);
  key.position.set(-6, 10, 4);
  const rim = new T.DirectionalLight("#9addff", 1.7);
  rim.position.set(4, 4, -7);
  scene.add(hemi, key, rim);
  const ground = new T.Mesh(new T.PlaneGeometry(72, 72).rotateX(-Math.PI / 2), soundings());
  ground.position.y = -.057;
  scene.add(ground);
  const ray = new T.Raycaster(), cursor = new T.Vector2();
  const point = new T.Vector3();
  const sites = new Map<string, Site>();
  const routes: Route[] = [];
  const hits: T.Mesh[] = [];
  let input = initial;
  let width = 0, height = 0, portrait = false;
  let azimuth = 0, elevation = 1.035, magnification = 1;
  let targetA = 0, targetE = elevation, targetZ = 1;
  const target = new T.Vector3(), actual = new T.Vector3();
  let needsStyle = true, disposed = false, active = true, frame = 0, previous = 0;
  let drag: { id: number; x: number; y: number; angle: number; elevation: number; shifted: boolean } | undefined;

  function dispose(root: T.Object3D) {
    root.traverse(obj => {
      if (!(obj instanceof T.Mesh)) return;
      if (obj instanceof T.InstancedMesh) obj.dispose();
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else obj.material.dispose();
    });
    root.clear();
  }
  function model() {
    dispose(table);
    sites.clear(); routes.length = hits.length = 0;
    const ridges = new T.Mesh(ridgeGeometry(portrait),
      new T.MeshStandardMaterial({ vertexColors: true, roughness: .88, metalness: .04, side: T.DoubleSide }));
    table.add(ridges);
    const shadow = new T.InstancedMesh(new T.CircleGeometry(.86, 24).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({ color: "#031423", transparent: true, opacity: .48, depthWrite: false }),
      input.diagram.points.length);
    table.add(shadow);
    input.diagram.points.forEach((item, i) => {
      const base = new T.Vector3(...graphCoords(item, portrait));
      const art = new T.Mesh(markerGeometry(item), new T.MeshStandardMaterial({
        vertexColors: true, roughness: .46, metalness: .21, side: T.DoubleSide,
      }));
      art.position.copy(base);
      art.userData.id = item.id;
      const major = ["sender", "recipient", "command"].includes(item.kind);
      const radius = major ? .798 : .642;
      const ring = new T.Mesh(new T.TorusGeometry(radius, .028, 6, 48).rotateX(-Math.PI / 2),
        new T.MeshBasicMaterial({ color: mapTint(item), toneMapped: false }));
      ring.position.copy(base).setY(.045);
      const matrix = new T.Matrix4().makeScale(radius * 1.22, 1, radius * 1.17)
        .setPosition(base.x + .063, -.036, base.z + .084);
      shadow.setMatrixAt(i, matrix);
      table.add(art, ring);
      hits.push(art);
      sites.set(item.id, { item, base, art, ring });
    });
    for (const [i, { from, to }] of input.diagram.links.entries()) {
      const start = sites.get(from), end = sites.get(to);
      if (!start || !end) continue;
      const geometry = routeShape(start, end, portrait, i);
      const material = new T.MeshBasicMaterial({ toneMapped: false });
      const warning = start.item.flagged || end.item.flagged;
      table.add(new T.Mesh(geometry, material));
      routes.push({ from, to, geometry, material, warning });
    }
    needsStyle = true;
  }
  function fit() {
    const aspect = width / height;
    const high = portrait ? 12.68 : 8.19;
    const wide = portrait ? 7.88 : 14.39;
    const view = Math.max(high, wide / aspect);
    cam.top = view / 2;
    cam.bottom = -view / 2;
    cam.left = -view * aspect / 2;
    cam.right = view * aspect / 2;
  }
  function style() {
    const emphasis = input.hover ?? input.selected;
    const adjacent = new Set<string>();
    for (const link of routes) {
      const focus = link.from === emphasis || link.to === emphasis;
      if (focus) { adjacent.add(link.from); adjacent.add(link.to); }
      link.material.color.set(link.warning ? (focus ? "#ffad83" : "#e5896c") : focus ? "#ffe1a0" : "#79b6cc");
    }
    for (const [id, site] of sites) {
      const selected = id === input.selected, hovered = id === input.hover;
      site.ring.visible = selected || hovered || site.item.flagged;
      site.ring.material.color.set(hovered || selected && site.item.flagged ? "#fff9df" :
        site.item.flagged ? "#ff7955" : "#ffcd78");
      site.art.material.emissive.set(hovered ? "#295566" : selected ? "#413423" : site.item.flagged ? "#381409" : "#000000");
      const bright = !input.hover || hovered || selected || adjacent.has(id);
      site.art.material.color.setScalar(bright ? 1 : .69);
    }
    needsStyle = false;
  }
  function placeLabels() {
    const used: number[][] = [];
    const sorted = Array.from(labels.querySelectorAll<HTMLElement>("[data-point]")).map(element => {
      const id = element.dataset.point!, site = sites.get(id);
      const weight = input.selected === id ? 6 : input.hover === id ? 5 :
        site?.item.flagged ? 4 : site?.item.kind === "command" ? 3 :
        site && ["sender", "recipient"].includes(site.item.kind) ? 2 : 1;
      return { element, site, weight, w: element.offsetWidth, h: element.offsetHeight };
    }).sort((a, b) => b.weight - a.weight);
    for (const { element, site, w, h } of sorted) {
      if (!site) { element.style.visibility = "hidden"; continue; }
      const size = ["sender", "recipient", "command"].includes(site.item.kind) ? .72 : .56;
      point.copy(site.base).project(cam);
      const x = Math.round((1 + point.x) * width / 2);
      const y = Math.round((1 - point.y) * height / 2);
      const gap = Math.round(size * Math.sin(elevation) * cam.zoom * height / (cam.top - cam.bottom)) + 2;
      const top = Math.min(y + gap, height - h - 4);
      const left = limit(Math.round(x - w / 2), 5, width - w - 5);
      const offscreen = x < 0 || x > width || y < 0 || y + gap * .6 > top;
      const collision = used.some(([l, t, r, b]) => left < r! + 3 && left + w + 3 > l! && top < b! + 2 && top + h + 2 > t!);
      element.style.visibility = offscreen || collision ? "hidden" : "visible";
      if (offscreen || collision) continue;
      used.push([left, top, left + w, top + h]);
      element.style.transform = "translate3d(" + left + "px," + top + "px,0)";
    }
  }
  function draw(time: number) {
    frame = 0;
    if (disposed || !active || document.hidden || !width || !height) return;
    try {
      if (needsStyle) style();
      const dt = previous ? Math.min(.08, (time - previous) / 1000) : .016;
      const ease = input.motion && !drag ? 1 - Math.exp(-dt * 14) : 1;
      target.copy(sites.get(input.selected)?.base ?? new T.Vector3()).multiplyScalar(Math.max(0, 1 - 1 / targetZ) * 1.4);
      const moving = Math.abs(targetA - azimuth) + Math.abs(targetE - elevation) +
        Math.abs(targetZ - magnification) + target.distanceTo(actual) > .002;
      if (moving && ease < 1) {
        azimuth += (targetA - azimuth) * ease;
        elevation += (targetE - elevation) * ease;
        magnification += (targetZ - magnification) * ease;
        actual.lerp(target, ease);
        canvas.dataset.moving = "true";
        previous = time;
        invalidate();
      } else {
        azimuth = targetA; elevation = targetE; magnification = targetZ;
        actual.copy(target);
        delete canvas.dataset.moving;
        previous = 0;
      }
      const orbit = Math.abs(Math.sin(azimuth * 2));
      const cross = Math.sin(azimuth) ** 2;
      const framing = 1 + (orbit * .306 + cross * .41) * (portrait ? .78 : 1);
      cam.zoom = magnification / framing;
      cam.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
      cam.position.multiplyScalar(23).add(actual);
      cam.lookAt(actual);
      cam.updateProjectionMatrix();
      renderer.render(scene, cam);
      placeLabels();
      canvas.dataset.angle = String(Math.round(azimuth * 180 / Math.PI));
      canvas.dataset.zoom = magnification.toFixed(2);
      canvas.dataset.calls = String(renderer.info.render.calls);
      canvas.dataset.triangles = String(renderer.info.render.triangles);
    } catch { fail(); }
  }
  function invalidate() {
    if (!disposed && active && !document.hidden && !frame) frame = requestAnimationFrame(draw);
  }
  function resize() {
    const w = Math.round(canvas.clientWidth), h = Math.round(canvas.clientHeight);
    if (!w || !h || (w === width && h === height)) return;
    const rebuild = !width || portrait !== (w < 570);
    width = w; height = h; portrait = width < 570;
    renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
    renderer.setSize(width, height, false);
    if (rebuild) model();
    fit();
    invalidate();
  }
  function pick(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    cursor.set((e.clientX - rect.left) * 2 / rect.width - 1, 1 - (e.clientY - rect.top) * 2 / rect.height);
    ray.setFromCamera(cursor, cam);
    return (ray.intersectObjects(hits, false)[0]?.object.userData.id as string | undefined) ?? null;
  }
  function down(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, angle: azimuth, elevation, shifted: false };
    canvas.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag) {
      if (e.pointerType !== "touch") {
        const id = pick(e);
        hover(id);
        canvas.style.cursor = id ? "pointer" : "grab";
      }
      return;
    }
    if (drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.shifted && Math.hypot(dx, dy) < 5) return;
    drag.shifted = true;
    hover(null);
    canvas.style.cursor = "grabbing";
    targetA = drag.angle - dx * .0077;
    targetE = limit(drag.elevation + dy * .005, .67, 1.416);
    invalidate();
  }
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.shifted && e.type === "pointerup") {
      const hit = pick(e);
      if (hit) select(hit);
    }
    if (canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    drag = undefined;
    canvas.style.cursor = "grab";
    invalidate();
  }
  function leave() { if (!drag) hover(null); }
  function lost(e: Event) { e.preventDefault(); fail(); }
  const resizeWatch = new ResizeObserver(resize);
  const viewport = new IntersectionObserver(entries => {
    active = !!entries[0]?.isIntersecting;
    if (active) invalidate();
  });
  const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up,
    lostpointercapture: up, pointerleave: leave, webglcontextlost: lost };
  function close() {
    if (disposed) return;
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    viewport.disconnect(); resizeWatch.disconnect();
    document.removeEventListener("visibilitychange", invalidate);
    for (const [event, fn] of Object.entries(listeners)) canvas.removeEventListener(event, fn as EventListener);
    dispose(table);
    dispose(scene);
    sites.clear(); routes.length = hits.length = 0;
    renderer.dispose();
    renderer.forceContextLoss();
  }
  try {
    for (const [event, fn] of Object.entries(listeners)) canvas.addEventListener(event, fn as EventListener);
    document.addEventListener("visibilitychange", invalidate);
    void document.fonts.ready.then(invalidate);
    resizeWatch.observe(canvas);
    viewport.observe(canvas);
    resize();
  } catch (error) {
    close();
    throw error;
  }
  return {
    update(next) {
      const prev = input.diagram, diagram = next.diagram;
      const changedFilter = prev.filter !== diagram.filter;
      // A parent can refresh the same evidence. Only reconstruct the GPU
      // resources when a marker, its geometry or a route has changed.
      const rebuild = prev !== diagram && (changedFilter || prev.points.length !== diagram.points.length ||
        prev.links.length !== diagram.links.length || prev.points.some((p, i) => {
          const q = diagram.points[i]!;
          return p.id !== q.id || p.title !== q.title || p.kind !== q.kind || p.flagged !== q.flagged ||
            p.column !== q.column || p.row !== q.row || p.entries.length !== q.entries.length ||
            p.entries[0]!.label !== q.entries[0]!.label;
        }) || prev.links.some((e, i) => e.from !== diagram.links[i]!.from || e.to !== diagram.links[i]!.to));
      const restyle = input.selected !== next.selected || input.hover !== next.hover || input.motion !== next.motion;
      input = next;
      if (!rebuild && !restyle) return;
      if (changedFilter) {
        targetA = Math.round(azimuth / (2 * Math.PI)) * Math.PI * 2;
        targetE = 1.035; targetZ = 1;
      }
      if (rebuild && width) model();
      needsStyle = true;
      invalidate();
    },
    turn(amount) { targetA += amount; invalidate(); },
    zoom(amount) { targetZ = limit(targetZ + amount, .8, 1.8); invalidate(); },
    reset() {
      targetA = Math.round(azimuth / (2 * Math.PI)) * Math.PI * 2;
      targetE = 1.035; targetZ = 1;
      invalidate();
    },
    close,
  };
}
