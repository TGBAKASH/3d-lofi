import { test } from "node:test";
import assert from "node:assert/strict";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import { beacons, framing } from "../src/world/layout.ts";
import { moveFocus, placeLabels, projectBeacon, type Frame, type Label, type Rect } from "../src/world/mapLabels.ts";

function viewport(width: number, height: number, mobile: boolean): Frame {
  const obstacles = mobile ? [
    {left:width-125, right:width-14, top:14, bottom:47},
  ] : [
    {left:32, right:228, top:26, bottom:height < 500 ? 76 : 92},
    {left:width-66, right:width-26, top:26, bottom:162},
    {left:10, right:width-10, top:height-(height < 500 ? 56 : 94), bottom:height-8},
  ];
  if (mobile && height > 160) obstacles.push({left:18,right:135,top:16,bottom:height<240 ? 44 : 64});
  return {width,height,obstacles};
}

function labelsAt(frame: Frame, camera: PerspectiveCamera): Label[] {
  camera.updateMatrixWorld();
  const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const mobile = frame.obstacles.length < 3;
  const widths = mobile ? [65,60,64,72,58,70] : [105,100,105,113,97,110];
  return Object.values(beacons).map((point,i) => ({
    ...projectBeacon(matrix,point,frame),
    width:widths[i]!, height:mobile ? (frame.height < 240 ? 27 : 32) : 38,
  }));
}

function verify(frame: Frame, labels: Label[]) {
  const layout = placeLabels(labels,frame);
  assert(layout, "A six-button layout should fit at "+frame.width+"×"+frame.height);
  assert.equal(layout.points.length,6);
  const boxes: Rect[] = [...frame.obstacles];
  for (const [i, point] of layout.points.entries()) {
    const w = labels[i]!.width*layout.scale, h = labels[i]!.height*layout.scale;
    const left = point.x-w/2, right = left+w, top = point.y-h/2, bottom = top+h;
    assert(Number.isFinite(point.x) && Number.isFinite(point.y));
    assert(w >= 24 && h >= 24, "Targets should retain a usable size");
    assert(left >= 5 && top >= 5 && right <= frame.width-5 && bottom <= frame.height-5, "Clipped focus ring");
    for (const b of boxes) {
      assert(left >= b.right+5 || right <= b.left-5 || top >= b.bottom+5 || bottom <= b.top-5, "Overlapping targets or controls");
    }
    boxes.push({left,right,top,bottom});
  }
  return layout;
}

test("unobstructed desktop and phone labels sit on their projected station", () => {
  for (const frame of [viewport(922,826,false), viewport(390,361,true)]) {
    const camera = new PerspectiveCamera(46,frame.width/frame.height,.16,450);
    const {pos,look} = framing("gate",true,null,camera.aspect);
    camera.position.set(...pos);
    camera.lookAt(...look);
    const labels = labelsAt(frame,camera);
    const layout = verify(frame,labels);
    for (const [i, world] of Object.values(beacons).entries()) {
      const local = new Vector3(...world).project(camera);
      const p = layout.points[i]!;
      assert(Math.hypot((local.x+1)*frame.width/2-p.x, (1-local.y)*frame.height/2-p.y) < 1);
    }
  }
});

test("orbit, zoom, elevation and translated cameras keep every label clear of the overlays", () => {
  for (const frame of [
    viewport(922,826,false), viewport(541,432,false), viewport(570,276,false),
    viewport(390,361,true), viewport(320,224,true), viewport(844,142,true),
    viewport(480,114,true), viewport(320,114,true),
  ]) {
    const camera = new PerspectiveCamera(46,frame.width/frame.height,.16,450);
    for (const target of [new Vector3(0,1,17),new Vector3(18,3,-11)]) {
      for (const distance of [7,30,112]) for (const tilt of [.12,.9,1.52]) {
        for (let step=0; step<12; step++) {
          camera.position.setFromSphericalCoords(distance,tilt,step*Math.PI/6).add(target);
          camera.lookAt(target);
          verify(frame,labelsAt(frame,camera));
        }
      }
    }
  }
});

test("edge indicators preserve sidedness near or behind the camera", () => {
  const camera = new PerspectiveCamera(46,1,.16,450);
  const size = {width:300,height:300};
  const p = (x:number,y:number,z:number) => projectBeacon(camera.projectionMatrix,[x,y,z],size);
  assert.deepEqual(p(0,0,-5), {x:150,y:150});
  assert.deepEqual(p(2,0,1), {x:300,y:150,edge:"right"});
  assert.deepEqual(p(-2,0,0), {x:0,y:150,edge:"left"});
  assert.deepEqual(p(0,2,-1), {x:150,y:0,edge:"top"});
  assert.deepEqual(p(0,0,0), {x:150,y:300,edge:"bottom"});
});

test("a strip under 70 px tall can fall back to scrolling instead of shrinking hit targets", () => {
  const frame = viewport(320,69,true);
  const labels = Object.values(beacons).map(() => ({x:160,y:35,width:65,height:26}));
  assert.equal(placeLabels(labels,frame), null);
});

test("directional focus follows the visible arrangement and wraps at the edges", () => {
  const points = [{x:20,y:10},{x:80,y:10},{x:140,y:10},{x:20,y:45},{x:80,y:45},{x:140,y:45}];
  assert.equal(moveFocus(points,0,"ArrowRight"),1);
  assert.equal(moveFocus(points,0,"ArrowLeft"),2);
  assert.equal(moveFocus(points,2,"ArrowDown"),5);
  assert.equal(moveFocus(points,1,"ArrowUp"),4);
  assert.equal(moveFocus(points,5,"Home"),0);
  assert.equal(moveFocus(points,1,"End"),5);
  assert.equal(moveFocus(points,1,"Tab"),1);
});
