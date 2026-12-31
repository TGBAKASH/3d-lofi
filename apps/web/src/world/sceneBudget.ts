/** Measure only continuous animation frames. Ignore startup shaders, a
 * suspended tab, and the idle gaps between manually requested renders. */
export function sceneBudget(){
  let frames=0, slow=0, fast=0, constrained=false;
  return {
    update(dt:number,motion:boolean){
      if(!motion || !Number.isFinite(dt) || dt<=0 || dt>1.3) {
        frames=slow=fast=0;
        return constrained;
      }
      frames++;
      if(frames<=3) return constrained;
      if(constrained){
        fast=dt<.027 ? fast+1 : 0;
        if(fast>=120){
          constrained=false;
          frames=slow=fast=0;
        }
      }else{
        if(dt>.052) slow++;
        if(frames===13){
          constrained=slow>=7;
          frames=slow=fast=0;
        }
      }
      return constrained;
    },
  };
}

export function canvasResolution(maximum:number,compact:boolean,moving:boolean) {
  const display=Math.max(1,Math.min(1.4,maximum));
  if(!compact) return display;
  // Restore native CSS pixels for instruments as soon as the camera
  // settles. A lower-resolution flight reduces transient overdraw costs.
  return moving ? .8 : 1;
}
