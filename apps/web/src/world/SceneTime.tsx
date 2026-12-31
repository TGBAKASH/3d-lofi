import { createContext, useContext, useRef, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";

interface Time {
  time: number;
  delta: number;
  motion: boolean;
}

const TimeContext = createContext<Time>({ time: 0, delta: 0, motion: false });

/** One animation clock per scene. Freeze on pause, including shader uniforms.
 * Input, resize, policy changes and camera selection can still request frames. */
export function SceneTime({ children, motion }: { children: ReactNode; motion: boolean }) {
  const value = useRef<Time>({ time: 0, delta: 0, motion });
  useFrame((state, delta) => {
    const t = value.current;
    t.motion = motion && !document.hidden;
    t.delta = t.motion ? Math.min(.09, delta) : 0;
    t.time += t.delta;
    if (t.motion) state.invalidate();
  }, -4);
  return <TimeContext.Provider value={value.current}>{children}</TimeContext.Provider>;
}

export function useSceneFrame(fn: (time: number, delta: number, motion: boolean) => void) {
  const t = useContext(TimeContext);
  useFrame(() => fn(t.time, t.delta, t.motion));
}
