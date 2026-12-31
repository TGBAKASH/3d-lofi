import type { Matrix4 } from "three";

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Rect = { left: number; top: number; right: number; bottom: number };
export type Frame = Size & { obstacles: Rect[] };
export type Anchor = Point & { edge?: "left" | "right" | "top" | "bottom" };
export type Label = Anchor & Size;

const gap = 6;

// Keep destinations outside the camera frustum at the correct edge, even
// behind the camera. A signed perspective divide would mirror them there.
export function projectBeacon(matrix: Matrix4, [x,y,z]: readonly [number, number, number], size: Size): Anchor {
  const m = matrix.elements;
  const cx = m[0]*x + m[4]*y + m[8]*z + m[12];
  const cy = m[1]*x + m[5]*y + m[9]*z + m[13];
  const cz = m[2]*x + m[6]*y + m[10]*z + m[14];
  const w = m[3]*x + m[7]*y + m[11]*z + m[15];
  const hw = size.width/2, hh = size.height/2;
  const extent = Math.max(Math.abs(cx), Math.abs(cy));
  if (w > 0 && Math.abs(cz) <= w && extent <= w) return { x:hw*(1+cx/w), y:hh*(1-cy/w) };
  if (extent < 1e-7) return { x:hw, y:size.height, edge:"bottom" };
  return {
    x: hw*(1+cx/extent), y: hh*(1-cy/extent),
    edge: Math.abs(cx) > Math.abs(cy) ? (cx < 0 ? "left" : "right") : (cy < 0 ? "bottom" : "top"),
  };
}

function nearest({x, y, width, height}: Point & Size, frame: Frame, taken: Rect[]) {
  const dx = Math.ceil(width/2)+gap, dy = Math.ceil(height/2)+gap;
  const maxX = Math.floor(frame.width)-dx, maxY = Math.floor(frame.height)-dy;
  if (dx > maxX || dy > maxY) return;
  const cx = Math.max(dx, Math.min(maxX, Math.round(x)));
  const cy = Math.max(dy, Math.min(maxY, Math.round(y)));
  const free = (a: number, b: number) => taken.every(r =>
    a+dx <= r.left || a-dx >= r.right || b+dy <= r.top || b-dy >= r.bottom);
  if (free(cx,cy)) return {x:cx, y:cy};

  // The closest legal center lies on a padded obstacle edge or at the
  // intersection of two edges. No grid search or iterative nudging needed.
  const xs = [cx], ys = [cy];
  for (const r of taken) {
    xs.push(Math.floor(r.left)-dx, Math.ceil(r.right)+dx);
    ys.push(Math.floor(r.top)-dy, Math.ceil(r.bottom)+dy);
  }
  let best = Infinity, point: Point | undefined;
  for (const a of xs) {
    if (a < dx || a > maxX) continue;
    for (const b of ys) {
      if (b < dy || b > maxY) continue;
      const distance = (a-x)**2 + (b-y)**2;
      if (distance < best && free(a,b)) {
        point = {x:a, y:b};
        best = distance;
      }
    }
  }
  return point;
}

// If several labels pile into a very short strip, reserve one rectangle for
// all six. Use full-size controls whenever possible and shrink only as a last
// resort. Keep nearby stations in the same part of the resulting grid.
function compact(labels: Label[], frame: Frame) {
  const width = Math.ceil(Math.max(...labels.map(p => p.width)));
  const height = Math.ceil(Math.max(...labels.map(p => p.height)));
  const center = { x:frame.width/2, y:frame.height/2 };
  for (const scale of [1,.95,.9,.85]) {
    if (height*scale < 24) break;
    const w = Math.ceil(width*scale)+gap, h = Math.ceil(height*scale)+gap;
    for (const columns of [3,6,2,1]) {
      const rows = Math.ceil(labels.length / columns);
      const point = nearest({...center, width:w*columns-gap, height:h*rows-gap}, frame, frame.obstacles);
      if (!point) continue;
      const cells = Array.from({length:labels.length}, (_, i) => ({
        x:point.x + (i%columns - (columns-1)/2)*w,
        y:point.y + (Math.floor(i/columns) - (rows-1)/2)*h,
      }));
      const points = labels.map(p => {
        const norm = (c: Point) => (p.x-c.x)**2 + (p.y-c.y)**2;
        cells.sort((a,b) => norm(a)-norm(b));
        return cells.shift()!;
      });
      return {points, scale};
    }
  }
  return null;
}

export function placeLabels(labels: Label[], frame: Frame) {
  // Most views fit on the first pass. In tight spaces give each station a
  // turn at the first slot and prefer the shortest set of connecting lines.
  const order = labels.map((_,i) => i);
  let best = Infinity;
  let result: Point[] | undefined;
  for (let pass=0; pass<labels.length; pass++) {
    const points: Point[] = [];
    const taken = [...frame.obstacles];
    let cost = 0;
    for (const i of order) {
      const label = labels[i]!;
      const p = nearest(label, frame, taken);
      if (!p) { cost = Infinity; break; }
      cost += ((p.x-label.x)**2 + (p.y-label.y)**2) * (label.edge ? .15 : 1);
      if (cost >= best) break;
      points[i] = p;
      const dx = label.width/2, dy = label.height/2;
      taken.push({left:p.x-dx, right:p.x+dx, top:p.y-dy, bottom:p.y+dy});
    }
    if (cost < best) { best = cost; result = points; }
    if (best < labels.length) break;
    order.push(order.shift()!);
  }
  return result ? {points:result, scale:1} : compact(labels, frame);
}

export function moveFocus(points: Point[], index: number, key: string) {
  if (key === "Home") return 0;
  if (key === "End") return points.length-1;
  const origin = points[index];
  const dx = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
  const dy = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
  if (!origin || !(dx || dy)) return index;
  let next = index, best = Infinity;
  for (const [i,p] of points.entries()) {
    if (i === index) continue;
    const x = p.x-origin.x, y = p.y-origin.y;
    const ahead = dx*x + dy*y;
    const side = Math.abs(dy*x - dx*y);
    // Prefer the nearest point in the requested direction. Wrap across
    // the map when already at the edge, keeping to the same row or column.
    const cost = ahead > 0 ? ahead + side*2 + side*side/ahead : 1e9 + ahead + side*2;
    if (cost < best) { next = i; best = cost; }
  }
  return next;
}
