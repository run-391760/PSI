import { llmKeyed, type LlmProvider } from "@/lib/providers/llm";

/**
 * Which AI answers each CX task first. Set in Settings → Integrated Apps → AI providers (saved as CX_AI_ASK,
 * CX_AI_SENTIMENT, CX_AI_REPLIES). The chosen provider is tried first; if it fails or has no key, the other
 * configured providers answer, so a feature never stops because one provider is down.
 *
 * Defaults: Ask AI and its briefs → Sarvam; sentiment and emotions → Gemini then Sarvam; reply drafts → the
 * server's normal order.
 */
import { AI_TASKS, PROVIDER_CHOICES, type AiTask } from "./ai-routing-model";
export { AI_TASKS, PROVIDER_CHOICES, type AiTask } from "./ai-routing-model";

/** The chosen provider for a task ("auto" when none is chosen). */
export function aiChoice(task: AiTask): LlmProvider | "auto" {
  const t = AI_TASKS.find((x) => x.id === task)!;
  const v = (process.env[t.env] ?? "").trim().toLowerCase();
  return (PROVIDER_CHOICES.some((c) => c.id === v) ? v : t.fallback) as LlmProvider | "auto";
}

/** Providers to try for a task, chosen one first, then every other configured one. Undefined = server order. */
export function aiRoute(task: AiTask): LlmProvider[] | undefined {
  const first = aiChoice(task);
  if (first === "auto") return undefined;
  const keyed = llmKeyed();
  return [first, ...keyed.filter((p) => p !== first)];
}
