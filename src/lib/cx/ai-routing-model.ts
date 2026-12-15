/** CX AI routing: tasks and provider choices (pure, client-safe; see ai-routing.ts). */
export type AiProvider = "anthropic" | "openai" | "gemini" | "sarvam";
export type AiTask = "ask" | "sentiment" | "replies";
export const AI_TASKS: { id: AiTask; env: string; label: string; hint: string; fallback: AiProvider | "auto" }[] = [
  { id: "ask", env: "CX_AI_ASK", label: "Ask AI and briefs", hint: "Answers in Ask AI, executive briefs and summaries.", fallback: "sarvam" },
  { id: "sentiment", env: "CX_AI_SENTIMENT", label: "Sentiment and emotions", hint: "Positive / negative / neutral, emotion, sarcasm and humor for every mention and ticket.", fallback: "gemini" },
  { id: "replies", env: "CX_AI_REPLIES", label: "Reply drafts", hint: "Suggest a reply, Ask AI instructions, people to tag.", fallback: "auto" },
];
export const PROVIDER_CHOICES: { id: AiProvider | "auto"; label: string }[] = [
  { id: "auto", label: "Automatic (server order)" },
  { id: "sarvam", label: "Sarvam AI" },
  { id: "gemini", label: "Gemini (Google)" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Claude (Anthropic)" },
];

