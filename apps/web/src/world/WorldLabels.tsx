import { useLayoutEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Matrix4 } from "three";
import { beacons } from "./layout";
import { moveFocus, placeLabels, projectBeacon, type Frame, type Point } from "./mapLabels";
import "./map-labels.css";

function attachLabels(root: Element, layer: HTMLElement, invalidate: () => void) {
  const buttons = Array.from(layer.querySelectorAll<HTMLButtonElement>("button[data-beacon]"));
  const marks = buttons.map(button => ({
    button, point:beacons[button.dataset.beacon as keyof typeof beacons], width:0, height:0,
  }));
  const overlays = Array.from(root.querySelectorAll<HTMLElement>(".scene-info, .world-tools, .district-nav"));
  const toggle = root.querySelector<HTMLButtonElement>(".world-tools button[aria-pressed=true]");
  let focusOnOpen = !!toggle?.matches(":focus-visible");
  let points: Point[] = [];
  let frame: Frame | undefined;
  const last = new Matrix4();

  // The SVG is behind the real DOM controls. A displaced label can point
  // back to its station without adding another interactive element.
  const ns = "http://www.w3.org/2000/svg";
  const links = document.createElementNS(ns, "svg");
  links.setAttribute("aria-hidden", "true");
  const lines = document.createElementNS(ns, "path");
  const dots = document.createElementNS(ns, "path");
  links.append(lines, dots);
  layer.prepend(links);
  layer.setAttribute("aria-description", "Use arrow keys to move between districts. Enter opens a district. Escape closes the map.");

  function measure(): Frame {
    const {left,top,width,height} = layer.getBoundingClientRect();
    layer.toggleAttribute("data-side-tools", width < 435 && height >= 111 && height <= 175);
    const obstacles = overlays.map(el => {
      const r = el.getBoundingClientRect();
      return {left:r.left-left, top:r.top-top, right:r.right-left, bottom:r.bottom-top};
    }).filter(r => r.top < height && r.left < width && r.right-r.left > 1);
    for (const mark of marks) {
      mark.width = mark.button.offsetWidth;
      mark.height = mark.button.offsetHeight;
    }
    return {width,height,obstacles};
  }

  function resize() {
    frame = undefined;
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  for (const el of [layer, ...buttons, ...overlays]) observer.observe(el);
  window.addEventListener("resize", resize);

  function keydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const i = buttons.indexOf(event.target as HTMLButtonElement);
    if (i < 0) return;
    if (event.key === "Escape") {
      event.preventDefault();
      toggle?.focus({preventScroll:true});
      toggle?.click();
      return;
    }
    const next = moveFocus(points, i, event.key);
    if (i !== next) {
      event.preventDefault();
      buttons[next]?.focus({preventScroll:!layer.hasAttribute("data-docked")});
    }
  }
  function activate(event: MouseEvent) {
    // Keyboard selection unmounts the focused button. Keep focus on the
    // map toggle immediately before the workspace in normal tab order.
    if (!event.detail) toggle?.focus({preventScroll:true});
  }
  layer.addEventListener("keydown", keydown);
  layer.addEventListener("click", activate);

  function update(matrix: Matrix4) {
    if (frame && last.equals(matrix)) return;
    frame ??= measure();
    last.copy(matrix);
    const viewport = frame;
    const labels = marks.map(m => ({...projectBeacon(matrix, m.point, viewport), width:m.width, height:m.height}));
    const placement = placeLabels(labels,viewport);
    layer.toggleAttribute("data-docked", !placement);
    if (!placement) {
      // A screen keyboard or extreme zoom can leave less than two rows.
      // Keep the six full-size buttons in a horizontally scrollable strip.
      points = buttons.map((button,x) => {
        button.style.transform = "none";
        delete button.dataset.edge;
        return {x,y:0};
      });
      return;
    }
    points = placement.points;
    let stems = "", ends = "";
    for (const [i,{button}] of marks.entries()) {
      const label = labels[i]!;
      const {x,y} = points[i]!;
      const transform = "translate("+x+"px, "+y+"px) translate(-50%, -50%)" +
        (placement.scale === 1 ? "" : " scale("+placement.scale+")");
      if (button.style.transform !== transform) button.style.transform = transform;
      if (label.edge !== button.dataset.edge) {
        if (label.edge) button.dataset.edge = label.edge;
        else delete button.dataset.edge;
      }
      if (label.edge) continue;
      const a = Math.round(label.x), b = Math.round(label.y);
      if (Math.abs(a-x) <= label.width/2+2 && Math.abs(b-y) <= label.height/2+2) continue;
      stems += "M"+x+" "+y+"L"+a+" "+b;
      ends += "M"+a+" "+b+"h0.1";
    }
    if (lines.getAttribute("d") !== stems) lines.setAttribute("d", stems);
    if (dots.getAttribute("d") !== ends) dots.setAttribute("d", ends);
    if (focusOnOpen && toggle === document.activeElement) {
      buttons.find(el => el.getAttribute("aria-pressed") === "true")?.focus({preventScroll:true});
    }
    focusOnOpen = false;
  }

  return {update, dispose() {
    observer.disconnect();
    window.removeEventListener("resize", resize);
    layer.removeEventListener("keydown", keydown);
    layer.removeEventListener("click", activate);
    layer.removeAttribute("aria-description");
    layer.removeAttribute("data-docked");
    layer.removeAttribute("data-side-tools");
    links.remove();
  }};
}

export function WorldLabels() {
  const dom = useThree(s => s.gl.domElement);
  const invalidate = useThree(s => s.invalidate);
  const labels = useRef<ReturnType<typeof attachLabels> | undefined>(undefined);
  const matrix = useRef(new Matrix4());
  useLayoutEffect(() => {
    const root = dom.closest(".citadel-wrap");
    const layer = root?.querySelector<HTMLElement>(".map-beacons");
    if (!root || !layer) return;
    const marks = attachLabels(root, layer, invalidate);
    labels.current = marks;
    invalidate();
    return () => { marks.dispose(); labels.current = undefined; };
  }, [dom,invalidate]);

  // CameraRig runs first, including during an orbit or a flight. Stationary
  // cameras skip all projection, layout reads and writes, even during snowfall.
  useFrame(({camera}) => {
    camera.updateMatrixWorld();
    labels.current?.update(matrix.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  });
  return null;
}
