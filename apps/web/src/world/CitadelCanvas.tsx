import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CitadelScene } from "./CitadelScene";
import { GlacialSky } from "./GlacialSky";
import { CameraRig, type CameraState } from "./CameraRig";
import { SceneTime } from "./SceneTime";
import { Courtyard, Lighting, Snow } from "./Landscape";
import { framing } from "./layout";
import { useCitadel, type AgentId, type District } from "../lib/store";
import { useCouncilReview } from "../lib/station";
import { reviewSignals } from "./reviewSignals";
import { canvasResolution, sceneBudget } from "./sceneBudget";
import { assetCount, loadScene, type SceneAssets } from "./SceneLoader";
import "./scene-loader.css";

interface Props extends CameraState {
  onSelect: (id: District) => void;
  onGuardian: (id: AgentId) => void;
}

type Failure = "webgl" | "interrupted" | "assets" | "timeout" | "renderer";
const notices: Record<Failure, string> = {
  webgl: "WebGL 2 isn’t available in this browser.",
  interrupted: "The browser lost its graphics connection.",
  assets: "A model or texture couldn’t load.",
  timeout: "The map took too long to load.",
  renderer: "The browser couldn’t draw the map.",
};

class RendererBoundary extends Component<{ children: ReactNode; failed: () => void }, { failed: boolean }> {
  state = { failed:false };
  static getDerivedStateFromError() { return { failed:true }; }
  componentDidCatch() { this.props.failed(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Surface({ ready, lost }: { ready: () => void; lost: () => void }) {
  const surface = useThree(s => s.gl.domElement);
  const first = useRef(true);
  useLayoutEffect(() => {
    surface.addEventListener("webglcontextlost", lost);
    return () => surface.removeEventListener("webglcontextlost", lost);
  }, [surface, lost]);
  // Fiber can drain a queued demand frame after frameloop changes to
  // "never". Own the final draw so a hidden tab cannot repaint in that gap.
  useFrame(({gl,scene,camera}) => {
    if(document.hidden || gl.getContext().isContextLost())return;
    gl.render(scene,camera);
    if (!first.current) return;
    first.current = false;
    queueMicrotask(ready);
  },1);
  return null;
}

function AdaptiveQuality({motion}:{motion:boolean}){
  const [budget]=useState(sceneBudget);
  const surface=useThree(s=>s.gl.domElement);
  useFrame((state,dt)=>{
    const economy=budget.update(dt,motion);
    const flight=motion && surface.hasAttribute("data-camera-moving");
    const quality=economy?"economy":"full";
    if(surface.dataset.quality!==quality) surface.dataset.quality=quality;
    const dpr=canvasResolution(window.devicePixelRatio,economy,flight);
    if(state.viewport.dpr!==dpr) state.setDpr(dpr);
  },-1.5);
  return null;
}

function SceneView({ assets, hidden, ready, onReady, onLost, ...props }: Props & {
  assets: SceneAssets; hidden: boolean; ready: boolean; onReady: () => void; onLost: () => void;
}) {
  const { review, paused } = useCouncilReview();
  const selected=useCitadel(s=>s.worldReview);
  const signals=reviewSignals(selected,review?.decision,paused);
  const {shield}=signals;
  const [initial] = useState(() => framing(props.district, props.overview, props.guardian, 1.1));
  const animate = props.motion && !hidden && ready;
  return <Canvas shadows="percentage" frameloop={hidden ? "never" : "demand"} dpr={[1,1.4]}
    gl={{ antialias: true, powerPreference:"high-performance" }}
    camera={{position: initial.pos, fov: 46, near:.16, far: 450}}
    onCreated={({ gl, scene, camera }) => {
      gl.toneMapping = THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = .92;
      gl.shadowMap.autoUpdate = false;
      gl.shadowMap.needsUpdate = true;
      scene.environmentIntensity = .53;
      camera.lookAt(...initial.look);
    }}>
    <color attach="background" args={[0x132a3e]}/>
    <fog attach="fog" args={props.overview ? [0x496987,101,258] : [0x7396b4,30,185]}/>
    <Surface ready={onReady} lost={onLost}/>
    <AdaptiveQuality motion={animate}/>
    <SceneTime motion={animate}>
      <GlacialSky alert={(props.district==="tribunal" && !props.overview && shield==="blocked") || shield==="paused"}/>
      <Lighting view={[props.district,props.overview,props.guardian,shield].join("/")}
        portrait={props.district==="tribunal" && !!props.guardian && !props.overview}/>
      <Courtyard textures={assets.textures}/>
      <CitadelScene {...props} sources={assets.sources} signals={signals} decision={review?.decision}/>
      <Snow/>
      <CameraRig {...props} motion={animate}/>
    </SceneTime>
  </Canvas>;
}

function SceneAttempt({ retry, ...props }: Props & { retry: () => void }) {
  const [assets, setAssets] = useState<SceneAssets>();
  const [failure, setFailure] = useState<Failure>();
  const [count, setCount] = useState(0);
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const onReady = useCallback(() => setReady(true), []);
  const onLost = useCallback(() => setFailure("interrupted"), []);

  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    if (hidden || failure || assets) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open() {
      // Avoid duplicate network work during Strict Mode effect replay.
      if (signal.aborted) return;
      let supported = false;
      try {
        const test = document.createElement("canvas").getContext("webgl2");
        supported = !!test;
        test?.getExtension("WEBGL_lose_context")?.loseContext();
      } catch { /* Some browsers disable hardware acceleration entirely. */ }
      if (!supported) return setFailure("webgl");
      try {
        const loaded = await loadScene(signal, setCount);
        if (!signal.aborted) setAssets(loaded);
      } catch {
        if (signal.aborted) return;
        controller.abort();
        setFailure("assets");
      }
    }
    queueMicrotask(open);
    return () => controller.abort();
  }, [assets, hidden, failure]);

  // Time out on stalled progress only. A slow but advancing connection can
  // continue, and no timer or animation runs while the tab is hidden.
  useEffect(() => {
    if (ready || hidden || failure) return;
    const timer = window.setTimeout(() => setFailure("timeout"), 35_000);
    return () => clearTimeout(timer);
  }, [count, assets, hidden, ready, failure]);

  const detail = failure ? notices[failure] : assets ? "Drawing the map" :
    count ? count + " of " + assetCount + " models and textures" : "Preparing the map";
  return <>
    {assets && !failure && <RendererBoundary failed={() => setFailure("renderer")}>
      <SceneView {...props} assets={assets} hidden={hidden} ready={ready} onReady={onReady} onLost={onLost}/>
    </RendererBoundary>}
    {(!ready || failure) && <section className={"scene-loader" + (failure ? " scene-error" : " world-loading")}
        aria-label="3D map status">
      <div className="scene-loader-body">
        <div role={failure ? "alert" : "status"} aria-atomic="true">
          <strong><i className="stripes"/>{failure ? "3D map unavailable" : "Opening the Citadel"}</strong>
          {failure && <small>{detail}</small>}
        </div>
        {!failure && <>
          <small>{detail}</small>
          <progress aria-label="3D models and textures loaded" aria-valuetext={detail}
            max={assetCount} value={assets ? assetCount : count}/>
        </>}
        <div className="scene-loader-actions">
          {failure && <button onClick={retry}>Retry 3D</button>}
          <a href={"#ops/" + props.district}>Open Operations</a>
        </div>
      </div>
    </section>}
  </>;
}

export function CitadelCanvas(props: Props) {
  const [attempt, setAttempt] = useState(0);
  return <SceneAttempt key={attempt} {...props} retry={() => setAttempt(n => n + 1)}/>;
}
