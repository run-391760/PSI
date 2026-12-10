import { z } from "zod";
import { llmKeyed, structured, type LlmProvider } from "@/lib/providers/llm";
import type { Sentiment } from "@/lib/monitoring/sentiment";

/**
 * AI sentiment for CX (inbox tickets and new listening mentions). Gemini scores the text, Sarvam is the
 * fallback; when neither key is set, a call fails or the daily cap is reached, callers keep the built-in
 * lexicon score (analyzeText). Understands Indian languages, Hinglish, emojis, sarcasm and abuse, which the
 * lexicon misses. Never throws. Cap: AI_SENTIMENT_DAILY_LIMIT texts per UTC day (default 3000; 0 turns it off).
 */
export type AiSentiment = { sentiment: Sentiment; score: number; abusive: boolean };

/** Providers used for sentiment, in order (only configured ones are tried). */
export const SENTIMENT_PROVIDERS: LlmProvider[] = ["gemini", "sarvam"];
/**
 * How much of each text the model reads. A 1,000-character cut decided the sentiment of a long review
 * or forum post from its opening lines, which is where people set up a complaint before making it.
 * Batches are now assembled to a character budget instead of a fixed count, so a few long texts make a
 * small batch and many short ones still go up together.
 */
const MAX_CHARS = Math.max(500, Math.min(20_000, Number(process.env.CX_SENTIMENT_MAX_CHARS) || 8000));
const BATCH = 25;
const BATCH_CHARS = 60_000;

const SCHEMA = z.object({
  results: z.array(z.object({
    i: z.number().int(),
    sentiment: z.enum(["positive", "neutral", "negative"]),
    score: z.number(),
    abusive: z.boolean(),
  })),
});

const SYSTEM = `You label the sentiment of short texts about a university and its services: social media comments, direct messages, reviews, forum posts and news snippets.
Texts may be in English, Hindi, Gujarati, other Indian languages or Hinglish (Indian languages in Latin script), and may use emojis, slang or sarcasm.
For each text return:
- sentiment: "positive", "negative" or "neutral", for the writer's overall tone and opinion. Questions, requests for information and factual news without an opinion are neutral. Complaints, anger, insults, abuse and sarcastic praise are negative. Enthusiasm, thanks and happy emojis are positive.
- score: a number from -1 (very negative) to 1 (very positive); 0 for neutral.
- abusive: true only for harassment, hate speech, slurs, threats, sexual content aimed at someone or insults targeting a person or group. Ordinary criticism or complaints are not abusive.
Return one result per text, using the text's number as i.`;

let day = "";
let used = 0;
const dailyLimit = () => {
  const n = Number(process.env.AI_SENTIMENT_DAILY_LIMIT ?? 3000);
  return Number.isFinite(n) && n >= 0 ? n : 3000;
};
/** Reserve up to `want` texts of today's budget; returns how many may be scored. */
function take(want: number) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; used = 0; }
  const n = Math.max(0, Math.min(want, dailyLimit() - used));
  used += n;
  return n;
}

/** Texts still allowed today (shared by new items and the re-score job). */
export function sentimentBudgetLeft() {
  const today = new Date().toISOString().slice(0, 10);
  return Math.max(0, dailyLimit() - (today === day ? used : 0));
}

export const aiSentimentEnabled = () => dailyLimit() > 0 && llmKeyed().some((p) => SENTIMENT_PROVIDERS.includes(p));

/** Map the model's results back to the inputs (pure): unknown or missing items are null, scores clamped to -1..1. */
export function alignResults(count: number, results: z.infer<typeof SCHEMA>["results"]): (AiSentiment | null)[] {
  const out: (AiSentiment | null)[] = Array.from({ length: count }, () => null);
  for (const r of results) {
    if (r.i < 0 || r.i >= count || out[r.i]) continue;
    const score = Math.round(Math.max(-1, Math.min(1, Number.isFinite(r.score) ? r.score : 0)) * 100) / 100;
    out[r.i] = { sentiment: r.sentiment, score, abusive: r.abusive };
  }
  return out;
}

/** Score texts with Gemini (Sarvam fallback); one entry per text, null where the lexicon should be used. */
export async function aiSentiments(texts: string[], opts: { timeoutMs?: number } = {}): Promise<(AiSentiment | null)[]> {
  const out: (AiSentiment | null)[] = texts.map(() => null);
  if (!texts.length || !aiSentimentEnabled()) return out;
  const allowed = take(texts.length);
  const clipped = texts.slice(0, allowed).map((t) => t.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS));
  // Group by characters, not by count, so long texts are not crammed into one oversized prompt.
  const groups: number[][] = [];
  let cur: number[] = [];
  let curChars = 0;
  clipped.forEach((t, i) => {
    if (cur.length && (cur.length >= BATCH || curChars + t.length > BATCH_CHARS)) {
      groups.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(i);
    curChars += t.length;
  });
  if (cur.length) groups.push(cur);

  for (const group of groups) {
    const start = group[0];
    const chunk = group.map((i) => clipped[i]);
    const prompt = chunk.map((t, i) => `[${i}] ${t || "(empty)"}`).join("\n");
    try {
      const { data } = await structured(SCHEMA, SYSTEM, `Label these ${chunk.length} texts:\n${prompt}`, {
        providers: SENTIMENT_PROVIDERS, ignorePin: true, effort: "low", maxTokens: 120 * chunk.length + 400, timeoutMs: opts.timeoutMs ?? 30_000, name: "sentiment",
      });
      alignResults(chunk.length, data.results).forEach((r, i) => { out[start + i] = r; });
    } catch (e) {
      console.warn(`[sentiment] AI scoring failed, using the built-in lexicon: ${e instanceof Error ? e.message : String(e)}`);
      break; // the provider is failing: don't spend more of this run on it
    }
  }
  return out;
}
