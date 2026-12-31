import { advisoryPreview, AGENT_IDS, type AgentId, type PolicyDecision, type Proposal } from "../../../packages/policy/src/index.ts";
import { ApiError } from "./http.ts";
import { endpoint, providerJson, type ProviderOptions } from "./providers.ts";

export interface AiAdvisoryNote {
  agentId: AgentId;
  title: string;
  summary: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  advisory: true;
}

const levels = new Set(["info", "low", "medium", "high", "critical"]);

export function getAiStatus(env: NodeJS.ProcessEnv) {
  const model = env.CITADEL_AI_MODEL?.trim() || "gpt-4o-mini";
  const key = env.CITADEL_AI_API_KEY?.trim();
  const url = endpoint(env.CITADEL_AI_BASE_URL);
  const origin = url ? new URL(url).origin : null;
  const configured = Boolean(origin && key && !model.includes(key) && !origin.includes(key)
    && /^[a-zA-Z0-9._:/-]{1,128}$/.test(model));
  return {
    configured,
    mode: configured ? "external-openai-compatible" : "deterministic-local",
    origin: configured ? origin : null,
    model: configured ? model : null,
  };
}

export function validateAdvisoryArray(raw: unknown): AiAdvisoryNote[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > AGENT_IDS.length) return null;
  const out: AiAdvisoryNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || !AGENT_IDS.includes(item.agentId) ||
        Object.keys(item).length !== 4 || !["agentId","severity","summary","title"].every(k=>Object.hasOwn(item,k)) ||
        out.some((note) => note.agentId === item.agentId) || !levels.has(item.severity) ||
        typeof item.title !== "string" || !item.title.trim() || item.title.length > 120 ||
        typeof item.summary !== "string" || !item.summary.trim() || item.summary.length > 500 ||
        /[\p{Cc}\p{Cf}]|(?:https?:\/\/|www\.)|0x[a-f0-9]{12,}|\b(?:sign|submit|execute|approve|authorize|authorise|override|password|mnemonic|seed phrase|private key|ignore|bypass)\b/iu.test(item.title+" "+item.summary)) return null;
    out.push({
      agentId: item.agentId, title: item.title, summary: item.summary, severity: item.severity, advisory: true,
    });
  }
  return out;
}

export async function requestAdvisory(
  options: ProviderOptions, consent: boolean, proposal: Proposal, decision: PolicyDecision,
) {
  const status = getAiStatus(options.env);
  const local = { provider: "deterministic-local", notes: null, advisory: true };
  if (!consent) return { ...local, warning: "External commentary was not requested." };
  if (!status.configured) return { ...local, warning: "No external provider is configured." };

  // Restrict external content to validated labels and numeric summaries only.
  const summary = advisoryPreview({ proposal, decision });
  const key = options.env.CITADEL_AI_API_KEY!.trim();
  const response = await providerJson(options, "AI provider", endpoint(options.env.CITADEL_AI_BASE_URL) + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({
      model: status.model, temperature: 0.1, response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: 'Explain the local Sui review using only supplied results. Never authorize a transaction or claim you ran it. Return JSON {"notes":[{"agentId":"GLACIER|SENTINEL|ROUTER|RIPPLE|ARCHIVIST","title":"...","summary":"...","severity":"info|low|medium|high|critical"}]}.',
        },
        { role: "user", content: JSON.stringify(summary) },
      ],
    }),
  }, 12_000) as { choices?: { message?: { content?: unknown } }[] } | null;

  const message=response?.choices?.[0]?.message;
  const content = response?.choices?.length===1 && message && !("tool_calls" in message) && !("function_call" in message) ? message.content : null;
  let notes: AiAdvisoryNote[] | null = null;
  if (typeof content === "string") {
    try {
      const object=JSON.parse(content);
      if(object && Object.keys(object).length===1)notes = validateAdvisoryArray(object.notes);
    } catch { /* report an invalid provider response without quoting its contents */ }
  }
  if (!notes || notes.some((n) => n.title.includes(key) || n.summary.includes(key))) {
    throw new ApiError(502, "AI commentary failed validation.");
  }
  return { provider: "external:" + status.model, notes, advisory: true };
}
