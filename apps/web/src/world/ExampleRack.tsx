import { useMemo, useRef } from "react";
import { CatmullRomCurve3, Group, Vector3 } from "three";
import { policyExamples } from "../lib/examples";
import { showExample } from "../lib/station";
import { useCitadel } from "../lib/store";
import { useSceneFrame } from "./SceneTime";
import { InstrumentKey } from "./InstrumentKey";

function rail(x:number) { return 6.44-.041*x*x; }
function track(y:number) {
  return new CatmullRomCurve3(Array.from({length:21},(_,i) => {
    const x = (i-10)*.602;
    return new Vector3(x,y,rail(x));
  }));
}

function File({index}:{index:number}) {
  const id = policyExamples[index]!.scenario.id;
  const active = useCitadel(s=>s.selectedExample===id);
  const outcome = useCitadel(s=>s.attackResults.find(r=>r.scenarioId===id)?.detected);
  const slide = useRef<Group>(null);
  const x = (index-(policyExamples.length-1)/2)*1.26;
  const z = rail(x);
  useSceneFrame((_,dt,motion)=>{
    if (!slide.current) return;
    const p=slide.current.position;
    const raised=active ? .54 : 0;
    p.y += (raised-p.y)*(motion ? 1-Math.exp(-14*dt) : 1);
    p.z = -.36*p.y;
  });
  return <group position={[x,3.49,z]}>
    <mesh position={[0,-.77,-.29]} rotation={[-.36,0,0]}>
      <boxGeometry args={[.65,1.46,.31]}/>
      <meshStandardMaterial color="#556674" metalness={.7} roughness={.38}/>
    </mesh>
    <group ref={slide}>
      <InstrumentKey width={1.16} height={2.05} x={0} y={0} z={0} active={active}
        rotation={[-.40,-.022*x,0]} label={String(index+1).padStart(2,"0")}
        mark={outcome===undefined ? undefined : outcome ? "match" : "different"}
        select={()=>showExample(index)}/>
    </group>
  </group>;
}

/** Nine physical file tabs select the existing examples. Only the visible
 * policy panel can start a local check or write a browser record. */
export function ExampleRack() {
  const rails = useMemo(()=>[track(2.09),track(2.32)],[]);
  return <group>
    {rails.map((curve,i)=><mesh key={i}>
      <tubeGeometry args={[curve,36,i ? .09 : .19,8,false]}/>
      <meshStandardMaterial color={i ? "#b98c5c" : "#193142"} metalness={.62} roughness={.40}/>
    </mesh>)}
    {[-5.95,-2.66,2.66,5.95].map(x=><group key={x} position={[x,0,rail(x)]}>
      <mesh position={[0,1.14,0]}>
        <cylinderGeometry args={[.22,.39,2.27,8]}/>
        <meshStandardMaterial color="#243749" metalness={.55} roughness={.32}/>
      </mesh>
      <mesh position={[0,2.32,0]}>
        <cylinderGeometry args={[.19,.30,.25,8]}/>
        <meshStandardMaterial color="#c28c51" metalness={.65} roughness={.35}/>
      </mesh>
    </group>)}
    {policyExamples.map((ex,i)=><File key={ex.scenario.id} index={i}/>)}
  </group>;
}
