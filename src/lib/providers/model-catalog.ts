import { CLAUDE_DEFAULT_MODEL, GEMINI_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL, type LlmProvider } from "./llm";
import { SARVAM_BASE, SARVAM_DEFAULT_MODEL } from "./sarvam";

/**
 * The models each AI provider offers to the saved key, read from the provider itself (its model-list API), so the
 * Settings → AI providers picker only shows real model IDs this account can see. Listing works without API credit.
 * Cached for an hour per provider and key; on any failure the list is just the current and default model.
 */
export const MODEL_ENV: Record<LlmProvider, string> = { anthropic: "ANTHROPIC_MODEL", openai: "OPENAI_MODEL", gemini: "GEMINI_MODEL", sarvam: "SARVAM_MODEL" };
export const KEY_ENV: Record<LlmProvider, string> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY", sarvam: "SARVAM_API_KEY" };
export const DEFAULT_MODEL: Record<LlmProvider, string> = {
  anthropic: CLAUDE_DEFAULT_MODEL,
  openai: OPENAI_DEFAULT_MODEL, gemini: GEMINI_DEFAULT_MODEL, sarvam: SARVAM_DEFAULT_MODEL,
};
/** The model requests use right now: the configured one, else the app default. */
export const currentModel = (p: LlmProvider) => process.env[MODEL_ENV[p]]?.trim() || DEFAULT_MODEL[p];

type Cached = { at: number; key: string; models: string[] };
const cache = ((globalThis as { synapseModelCatalog?: Map<LlmProvider, Cached> }).synapseModelCatalog ??= new Map());
const HOUR = 3_600_000;

/** Chat / text models only: not embeddings, speech, images, moderation or legacy completions. */
const NOT_CHAT = /(embed|tts|whisper|transcribe|audio|realtime|dall-e|image|moderation|search|davinci|babbage|instruct|aqa|imagen|veo|-vision-preview)/i;

async function fetchJson(url: string, headers: Record<string, string>) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as Record<string, any>;
}

async function fromProvider(p: LlmProvider, key: string): Promise<string[]> {
  if (p === "openai") {
    const d = await fetchJson("https://api.openai.com/v1/models", { authorization: `Bearer ${key}` });
    return (d.data ?? []).map((m: { id: string }) => m.id).filter((id: string) => /^(gpt|o\d|chatgpt)/i.test(id) && !NOT_CHAT.test(id));
  }
  if (p === "gemini") {
    const d = await fetchJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key });
    return (d.models ?? [])
      .filter((m: { supportedGenerationMethods?: string[] }) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m: { name: string }) => m.name.replace(/^models\//, ""))
      .filter((id: string) => /^gemini/i.test(id) && !NOT_CHAT.test(id));
  }
  if (p === "anthropic") {
    const d = await fetchJson("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01" });
    return (d.data ?? []).map((m: { id: string }) => m.id);
  }
  // Sarvam: OpenAI-compatible; its model list may not be public, so failures fall back to the current model.
  const d = await fetchJson(`${SARVAM_BASE}/v1/models`, { "api-subscription-key": key, authorization: `Bearer ${key}` });
  return (d.data ?? []).map((m: { id: string }) => m.id).filter((id: string) => /^sarvam/i.test(id));
}

/** Models for the picker: the provider's list (newest names first) plus the current and default model. */
export async function listModels(p: LlmProvider): Promise<{ models: string[]; live: boolean }> {
  const key = process.env[KEY_ENV[p]]?.trim();
  const always = [...new Set([currentModel(p), DEFAULT_MODEL[p]])];
  if (!key) return { models: always, live: false };
  const hit = cache.get(p);
  if (hit && hit.key === key.slice(-6) && Date.now() - hit.at < HOUR) return { models: [...new Set([...always, ...hit.models])], live: true };
  try {
    const models = [...new Set(await fromProvider(p, key))].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).slice(0, 80);
    cache.set(p, { at: Date.now(), key: key.slice(-6), models });
    return { models: [...new Set([...always, ...models])], live: models.length > 0 };
  } catch {
    return { models: always, live: false };
  }
}
