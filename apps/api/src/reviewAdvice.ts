import { checkFocus, checkRole, questions, urgency, type Disclosure, type Focus, type RoleBrief } from "../../../packages/policy/src/reviewAdvice.ts";
import { endpoint, providerJson, type ProviderOptions } from "./providers.ts";
import { getAiStatus } from "./aiProvider.ts";

type Result=({status:"reviewed";focus:Focus[];followUps?:Focus[]}|{status:"rejected"|"unavailable"|"outdated"})&{calls:number};
type Reply={status:"received";value:unknown}|{status:"rejected"|"unavailable"};
const system = [
  "Compare the evidence of five Sui review specialists. GLACIER reviews intent. ROUTER inspects operations, packages and ownership.",
  "SENTINEL reviews policy restrictions. RIPPLE assesses financial exposure. ARCHIVIST challenges evidence and repeat execution.",
  "Prioritize the most useful follow-up question from the supplied evidence for each role. When tied choose the root cause or best independent check.",
  "Report all five roles exactly once, ordered by descending severity. Every role must select its highest severity.",
  "The severity order is stop, unknown, attention, check. Copy each topic and its priority verbatim from its own evidence.",
  'Return exactly {"focus":[{"role":"GLACIER","topic":"DESTINATION","priority":"stop"},...]} as JSON using the actual evidence.',
  "No other fields, advice text, actions, authorization or changes. Questions are a fixed glossary.",
  JSON.stringify(questions),
].join(" ");

const tasks={
  GLACIER:"Check intended recipient resolution, token precision and network. Resolve missing identity before comparing destinations.",
  ROUTER:"Trace Sui gas coin split, transfer edges, object ownership and prohibited Move interactions. A clean plan alone cannot establish actual effects.",
  SENTINEL:"Challenge recipient policy, validity, available allowance, duplicate holds and thresholds. A permitted address cannot override a restriction.",
  RIPPLE:"Assess principal plus maximum gas, exposure concentration and adequacy of the current balance. No market or proceeds evidence is available for a payment.",
  ARCHIVIST:"Independently challenge the evidence. Prioritize duplicate execution, stale chain identity and unresolved inconsistencies. Do not assume another reviewer was correct.",
};
function rolePrompt(b:RoleBrief){
  return [
    "You are "+b.role+", an advisory reviewer of one Sui payment.",tasks[b.role],
    "Choose the primary question and an independent follow-up from the three supplied topics. Rank stop above unknown above attention above check.",
    "Choose the highest priority topic, then the highest remaining distinct topic. Resolve ties using the underlying check labels and your role.",
    "Copy the primary topic's priority. Use only your own role. Return exactly four fields as JSON.",
    '{"role":"'+b.role+'","topic":"PRIMARY_TOPIC","priority":"PRIMARY_PRIORITY","followUp":"SECOND_TOPIC"}',
    "Never give actions, authority, free text, tool calls or invented facts. Topic glossary follows.",
    JSON.stringify(Object.fromEntries(b.evidence.map(e=>[e.topic,questions[e.topic]]))),
  ].join(" ");
}
async function request(options:ProviderOptions,disclosure:Disclosure,brief?:RoleBrief):Promise<Reply> {
  const status=getAiStatus(options.env);
  if(!status.configured || status.origin!==disclosure.origin || status.model!==disclosure.model)return {status:"unavailable"};
  const key=options.env.CITADEL_AI_API_KEY!.trim();
  let response;
  try{
    response=await providerJson(options,"Review provider",endpoint(options.env.CITADEL_AI_BASE_URL)+"/chat/completions",{
      method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+key},
      body:JSON.stringify({
        model:status.model,temperature:0,response_format:{type:"json_object"},max_tokens:brief?180:600,
        messages:[{role:"system",content:brief?rolePrompt(brief):system},{role:"user",content:JSON.stringify(brief??disclosure.summary)}],
      }),
    },brief?4_500:9_000) as {choices?:{finish_reason?:unknown;message?:{content?:unknown;tool_calls?:unknown;function_call?:unknown;refusal?:unknown}}[]};
  }catch{return {status:"unavailable"};}
  const choices=response?.choices;
  const message=choices?.[0]?.message;
  if(!Array.isArray(choices)||choices.length!==1||choices[0]?.finish_reason!=="stop"||
      !message||message.tool_calls!=null||message.function_call!=null||message.refusal!=null||
      typeof message.content!=="string"||message.content.length>4096)return {status:"rejected"};
  try{return {status:"received",value:JSON.parse(message.content)};}
  catch{return {status:"rejected"};}
}

/** One consent, at most one bounded run. Separate reviews are sequential.
 * Stop before a later request on provider error, cancellation or revision
 * change. A partial set can never be presented as a full panel. */
export async function requestFocus(options:ProviderOptions,disclosure:Disclosure,isCurrent:()=>boolean):Promise<Result>{
  if(!disclosure.separate){
    if(!isCurrent())return {status:"outdated",calls:0};
    const reply=await request(options,disclosure);
    if(reply.status!=="received")return {status:reply.status,calls:1};
    const focus=checkFocus(reply.value,disclosure.summary);
    return focus?{status:"reviewed",focus,calls:1}:{status:"rejected",calls:1};
  }
  if(disclosure.separate.length!==5||new Set(disclosure.separate.map(v=>v.role)).size!==5)return {status:"rejected",calls:0};
  let calls=0;
  const results:{focus:Focus;followUp:Focus}[]=[];
  for(const brief of disclosure.separate){
    if(!isCurrent())return {status:"outdated",calls};
    const reply=await request(options,disclosure,brief);
    calls++;
    if(reply.status!=="received")return {status:reply.status,calls};
    const checked=checkRole(reply.value,brief);
    if(!checked)return {status:"rejected",calls};
    results.push(checked);
  }
  results.sort((a,b)=>urgency[b.focus.priority]-urgency[a.focus.priority]);
  const focus=checkFocus({focus:results.map(r=>r.focus)},disclosure.summary);
  return focus?{status:"reviewed",focus,followUps:results.map(r=>r.followUp),calls}:{status:"rejected",calls};
}
