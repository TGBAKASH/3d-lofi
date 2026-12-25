/**
 * Optional AI provider abstraction.
 *
 * Reads ONLY dedicated environment variables (CITADEL_AI_BASE_URL, CITADEL_AI_API_KEY,
 * CITADEL_AI_MODEL). Never reads wallet keys, never commits secrets, and never grants
 * authority to AI output: responses are strictly validated and marked advisory: true.
 */

export interface AiAdvisoryNote {
  agentId: "GLACIER" | "SENTINEL" | "ROUTER" | "ARCHIVIST" | "RIPPLE";
  title: string;
  summary: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  advisory: true;
}

export interface AiProviderStatus {
  configured: boolean;
  mode: "external-openai-compatible" | "deterministic-local";
  model: string | null;
}

const VALID_AGENTS = new Set(["GLACIER", "SENTINEL", "ROUTER", "ARCHIVIST", "RIPPLE"]);
const VALID_SEV = new Set(["info", "low", "medium", "high", "critical"]);

export function getAiStatus(): AiProviderStatus {
  const baseUrl = process.env.CITADEL_AI_BASE_URL?.trim();
  const apiKey = process.env.CITADEL_AI_API_KEY?.trim();
  const model = process.env.CITADEL_AI_MODEL?.trim() || "gpt-4o-mini";
  if (baseUrl && apiKey) {
    return { configured: true, mode: "external-openai-compatible", model };
  }
  return { configured: false, mode: "deterministic-local", model: null };
}

/** Validates untrusted LLM JSON before anything leaves the API boundary. */
export function validateAdvisoryArray(raw: unknown): AiAdvisoryNote[] | null {
  if (!Array.isArray(raw)) return null;
  const out: AiAdvisoryNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.agentId !== "string" ||
      !VALID_AGENTS.has(rec.agentId) ||
      typeof rec.title !== "string" ||
      typeof rec.summary !== "string" ||
      typeof rec.severity !== "string" ||
      !VALID_SEV.has(rec.severity)
    ) {
      return null;
    }
    out.push({
      agentId: rec.agentId as AiAdvisoryNote["agentId"],
      title: rec.title.slice(0, 120),
      summary: rec.summary.slice(0, 500),
      severity: rec.severity as AiAdvisoryNote["severity"],
      advisory: true,
    });
  }
  return out;
}

export async function requestExternalAdvisory(payload: {
  instruction: string;
  proposal: unknown;
  decision: unknown;
}): Promise<{ provider: string; notes: AiAdvisoryNote[] | null; warning?: string }> {
  const status = getAiStatus();
  if (!status.configured) {
    return {
      provider: "deterministic-local",
      notes: null,
      warning: "No CITADEL_AI_BASE_URL / CITADEL_AI_API_KEY set; using local deterministic advisory layer.",
    };
  }
  const baseUrl = process.env.CITADEL_AI_BASE_URL!.replace(/\/+$/, "");
  const apiKey = process.env.CITADEL_AI_API_KEY!;
  const model = status.model!;

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              'You are an advisory security panel (GLACIER, SENTINEL, ROUTER, RIPPLE, ARCHIVIST). Never claim to override deterministic policy decisions. Return JSON: {"notes":[{"agentId":"...","title":"...","summary":"...","severity":"info|low|medium|high|critical"}]}',
          },
          {
            role: "user",
            content: JSON.stringify({
              instruction: payload.instruction,
              proposal: payload.proposal,
              firewallDecision: payload.decision,
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      return { provider: "deterministic-local", notes: null, warning: `AI provider HTTP ${res.status}` };
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = body.choices?.[0]?.message?.content;
    if (!text) return { provider: "deterministic-local", notes: null, warning: "Empty AI response" };
    const parsed = JSON.parse(text) as { notes?: unknown };
    const validated = validateAdvisoryArray(parsed.notes);
    if (!validated) {
      return { provider: "deterministic-local", notes: null, warning: "AI output failed strict schema validation." };
    }
    return { provider: `external:${model}`, notes: validated };
  } catch (err) {
    return {
      provider: "deterministic-local",
      notes: null,
      warning: err instanceof Error ? err.message : "AI provider error",
    };
  }
}
