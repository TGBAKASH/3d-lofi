import { DAY } from "./money.ts";
import { levels, type Check, type Severity } from "./risk.ts";
export interface Finding {
  subject:string;label:string;target:string;
  checks:Check[];
}
export interface Incident {
  subject:string;label:string;target:string;check:Check;
  started:number;last:number;ended?:number;reviewed?:number;unconfirmed?:number;
}
export const eventKey=(r:Incident)=>r.subject+"|"+r.check.id+"|"+r.started;
export const findingKey=(subject:string,id:string)=>subject+"|"+id;
export type Overrides=Partial<Record<string,Severity|"off">>;
export function applyOverrides(checks:Check[],overrides:Overrides) {
  return checks.flatMap(c=>{
    const level=overrides[c.id];
    if(level==="off")return [];
    return level&&Object.hasOwn(levels,level)?[{...c,severity:level}]:[c];
  });
}
function olderEvidence(next:Check,previous:Check) {
  const a=next.source,b=previous.source;
  if(!a||!b||a.label!==b.label||a.quality!==b.quality)return false;
  if(a.checkpoint!==undefined&&b.checkpoint!==undefined&&a.checkpoint!==b.checkpoint)return a.checkpoint<b.checkpoint;
  if(a.observedAt!==undefined&&b.observedAt!==undefined&&a.observedAt!==b.observedAt)return a.observedAt<b.observedAt;
  return a.fetchedAt<b.fetchedAt;
}
export function reconcile(previous:Incident[],observations:Finding[],at:number,overrides:Overrides={},ownership?:{
  subjects:ReadonlySet<string>; checkedAt:number;
}) {
  const result:Incident[]=[];
  const keyToCurrent=new Map<string,{check:Check;subject:string;label:string;target:string}>();
  for(const {subject,label,target,checks} of observations)
    for(const check of applyOverrides(checks,overrides))keyToCurrent.set(findingKey(subject,check.id),{subject,label,target,check});
  for(const old of previous) {
    if(old.ended!==undefined){
      if(old.ended>at-120*DAY)result.push(old);
      continue;
    }
    const key=findingKey(old.subject,old.check.id);
    const entry=keyToCurrent.get(key);
    if(!entry&&ownership&&old.subject.startsWith("position:")&&!ownership.subjects.has(old.subject)&&
      ownership.checkedAt>=old.last&&ownership.checkedAt<=at){
      result.push({...old,ended:at,unconfirmed:undefined});
      continue;
    }
    if(!entry||entry.check.state==="unknown"){
      // An unavailable source is never evidence that a live incident cleared.
      result.push(at<old.last?old:{...old,unconfirmed:old.unconfirmed??at});
      continue;
    }
    keyToCurrent.delete(key);
    if(at<old.last||olderEvidence(entry.check,old.check)){result.push(old);continue;}
    if(entry.check.state==="clear")result.push({...old,ended:at,unconfirmed:undefined});
    else {
      const fresh=entry.check.source?.fetchedAt!==old.check.source?.fetchedAt||
        entry.check.source?.observedAt!==old.check.source?.observedAt||entry.check.detail!==old.check.detail||
        entry.check.severity!==old.check.severity;
      result.push({...old,...entry,last:fresh?at:old.last,unconfirmed:undefined,
        reviewed:levels[entry.check.severity]>levels[old.check.severity]?undefined:old.reviewed});
    }
  }
  for(const entry of keyToCurrent.values())
    if(entry.check.state==="triggered")result.push({...entry,started:at,last:at});
  return result.sort((a,b)=>Number(!!a.ended)-Number(!!b.ended)||
    (!a.ended?levels[b.check.severity]-levels[a.check.severity]:0)||
    (b.ended??b.last)-(a.ended??a.last)).slice(0,350);
}
export function review(previous:Incident[],key:string,now:number) {
  return previous.map(r=>eventKey(r)===key&&!r.ended?{...r,reviewed:now}:r);
}
