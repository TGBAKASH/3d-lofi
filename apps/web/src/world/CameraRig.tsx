import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Vector3 } from "three";
import { framing } from "./layout";
import type { AgentId, District } from "../lib/store";

export interface CameraState {
  district: District;
  overview: boolean;
  guardian: AgentId | null;
  motion: boolean;
  reset: number;
}

// From the overview pivot the Gate reaches 39° above the horizon and
// the tallest peak reaches 33°. Leave headroom above both at every azimuth.
function boundOverview(controls: OrbitControls) {
  controls.maxPolarAngle = Math.PI * .235;
  controls.minDistance = 40;
}

/** Fly over roofs on long trips and cut directly between viewpoints when
 * motion is paused. Direct manipulation always cancels the current flight. */
export function CameraRig({ district, overview, guardian, motion, reset }: CameraState) {
  const { camera, gl, size, invalidate } = useThree();
  const controls = useMemo(() => new OrbitControls(camera), [camera]);
  const inspection=useRef({target:1,manual:false});
  const path = useRef({
    from: new Vector3(), to: new Vector3(), pivot: new Vector3(), aim: new Vector3(),
    rise: 0, bend:new Vector3(), progress: 1, duration: 1, initialized: false,
  });

  useLayoutEffect(() => {
    controls.connect(gl.domElement);
    controls.enablePan = false;
    controls.minPolarAngle = .12;
    controls.rotateSpeed = .52;
    controls.zoomSpeed = .65;
    const redraw = () => invalidate();
    controls.addEventListener("change", redraw);
    return () => {
      controls.removeEventListener("change", redraw);
      controls.dispose();
    };
  }, [controls, gl, invalidate]);

  const canFly = useRef(motion);
  useLayoutEffect(() => {
    canFly.current = motion;
    controls.enableDamping = false;
    if (!motion) invalidate();
  }, [controls, motion, invalidate]);

  // Reading further into a district gently tightens the lens. The list
  // keeps its native scrolling and the projected instrument remains centred.
  // Orbit/zoom input takes ownership immediately, until the next reset.
  useLayoutEffect(()=>{
    const lens=inspection.current;
    lens.manual=false;
    lens.target=1;
    const panel=gl.domElement.closest(".citadel-wrap")?.querySelector<HTMLElement>(".district-panel");
    const available=!!panel && motion && !overview && !guardian && size.width>510 && size.height>320;
    const apply=()=>{
      if(!available || lens.manual) return;
      const depth=Math.min(1,Math.max(0,panel.scrollTop/Math.max(1,panel.clientHeight)));
      lens.target=1+.035*depth;
    };
    let interacting=false;
    const begin=()=>{interacting=true;};
    const end=()=>{interacting=false;};
    const takeOver=()=>{if(interacting) lens.manual=true;};
    apply();
    if(available) panel.addEventListener("scroll",apply,{passive:true});
    controls.addEventListener("start",begin);
    controls.addEventListener("change",takeOver);
    controls.addEventListener("end",end);
    return ()=>{
      panel?.removeEventListener("scroll",apply);
      controls.removeEventListener("start",begin);
      controls.removeEventListener("change",takeOver);
      controls.removeEventListener("end",end);
      gl.domElement.removeAttribute("data-reading-depth");
      camera.zoom=1;
      camera.updateProjectionMatrix();
    };
  },[camera,controls,district,gl,guardian,motion,overview,reset,size.width,size.height]);

  useLayoutEffect(() => {
    const p = path.current;
    const compact = window.innerWidth <= 940 && window.innerHeight <= 640;
    const { pos, look } = framing(district, overview, guardian, size.width / Math.max(1, size.height), compact);
    p.from.copy(camera.position);
    p.pivot.copy(controls.target);
    p.to.set(...pos);
    p.aim.set(...look);
    const distance = p.from.distanceTo(p.to);
    p.duration = Math.min(1.57, .54 + distance / 62);
    p.rise = Math.min(28, Math.max(0, (distance - 7) * .47));
    // The tallest structures flank the Gate. Pass above the roof line,
    // then sweep inward on a shallow arc to reveal each instrument.
    p.bend.set(p.to.z-p.from.z,0,p.from.x-p.to.x).normalize()
      .multiplyScalar(Math.min(5.4,Math.max(0,(distance-11)*.085)));
    p.progress = p.initialized && canFly.current && distance > .02 ? 0 : 1;
    p.initialized = true;
    if (p.progress === 1) {
      camera.position.copy(p.to);
      controls.target.copy(p.aim);
    }
    controls.minDistance = guardian && !overview && district === "tribunal" ? 3.8 : 7;
    controls.maxDistance = Math.max(122, p.to.distanceTo(p.aim) + 10);
    controls.maxPolarAngle = Math.PI * .485;
    // A flight can start next to a guardian. Apply the map limits only on
    // arrival or takeover, so the first frame doesn't jump out of the room.
    const settle = () => {
      p.progress = 1;
      gl.domElement.removeAttribute("data-camera-moving");
      if (overview) boundOverview(controls);
    };
    if (p.progress === 1) settle();
    else gl.domElement.setAttribute("data-camera-moving","");
    controls.addEventListener("start", settle);
    controls.update();
    invalidate();
    return () => {
      controls.removeEventListener("start", settle);
      gl.domElement.removeAttribute("data-camera-moving");
    };
  }, [camera, controls, district, gl, guardian, overview, reset, size.width, size.height, invalidate]);

  useFrame((_, delta) => {
    const p = path.current;
    if (p.progress >= 1) {
      const {target,manual}=inspection.current;
      if(!manual && camera.zoom!==target){
        camera.zoom+=(target-camera.zoom)*(motion ? 1-Math.exp(-6*delta) : 1);
        if(Math.abs(target-camera.zoom)<.0001) camera.zoom=target;
        camera.updateProjectionMatrix();
        if(camera.zoom===1) gl.domElement.removeAttribute("data-reading-depth");
        else gl.domElement.dataset.readingDepth=((camera.zoom-1)/.035).toFixed(2);
      }
      return;
    }
    // A slow device must not turn a short district transition into a long
    // input lock. Keep a minimum of four samples even on a software device.
    const step=Math.min(.25, Math.max(0,delta)/p.duration);
    p.progress = motion ? Math.min(1, p.progress + step) : 1;
    const u = p.progress;
    const ease = u*u*u*(10 + u*(-15 + 6*u));
    camera.position.lerpVectors(p.from, p.to, ease);
    const arc=4*ease*(1-ease);
    camera.position.addScaledVector(p.bend,arc);
    camera.position.y += p.rise * arc;
    controls.target.lerpVectors(p.pivot, p.aim, ease);
    if (p.progress === 1) {
      gl.domElement.removeAttribute("data-camera-moving");
      if (overview) boundOverview(controls);
    }
    controls.update();
  }, -2);

  return null;
}
