/**
 * Deterministic AI-likeness hint for the content team's AI Detector & Humanizer.
 *
 * This is NOT a licensed AI detector and never returns a probability or percentage: per the product
 * rule (PRD AI-02), authorship is shown only as a plain-language hint with the signals behind it, and
 * it abstains on short or non-English text. It reads writing *style* (sentence-length rhythm, generic
 * AI phrasing, formal connectors, repetition) — all computable offline, so the same text always yields
 * the same result. A real detector adapter would slot in behind the same `DetectResult` shape.
 */

/** Minimum words before a directional guess is offered (PRD: 300 eligible words). */
export const MIN_WORDS = 300;
export const DETECT_DISCLAIMER =
  "This is a hint about writing style, not proof. It can be wrong, and it must never be used on its own to judge a person or reject their work.";

export type DetectLabel = "human" | "ai" | "mixed" | "unsure" | "too_short" | "not_checked";
/** A heuristic is never "high" confidence; only "low"/"medium" are offered. */
export type DetectBand = "low" | "medium";

export type DetectMetrics = {
  words: number;
  sentences: number;
  avgSentenceWords: number;
  /** Coefficient of variation of sentence length — "burstiness". Low = uniform (AI-ish). */
  burstiness: number;
  lexicalDiversity: number;
  clicheHits: string[];
  connectivePer1k: number;
  repeatedOpeners: number;
  contractionsPer1k: number;
};

export type DetectResult = {
  label: DetectLabel;
  band: DetectBand | null;
  reasons: string[];
  metrics: DetectMetrics;
};

/** Phrases that frequently mark generic, machine-sounding copy. */
const CLICHES = [
  "in today's fast-paced world",
  "in today's digital age",
  "in the ever-evolving",
  "navigate the landscape",
  "navigating the",
  "delve into",
  "delve deeper",
  "unlock the",
  "unlock your",
  "it's important to note",
  "it is important to note",
  "it's worth noting",
  "when it comes to",
  "plays a crucial role",
  "plays a vital role",
  "a testament to",
  "the world of",
  "at the end of the day",
  "last but not least",
  "foster a",
  "embark on",
  "a game changer",
  "in conclusion",
];
const CONNECTIVES = ["moreover", "furthermore", "additionally", "consequently", "nevertheless", "nonetheless", "therefore", "thus", "overall", "ultimately", "however"];
const CONTRACTIONS = /\b\w+['’](t|s|re|ve|ll|d|m)\b/gi;

export const DETECT_LABELS: Record<DetectLabel, { title: string; tone: "good" | "warn" | "critical" | "neutral" }> = {
  human: { title: "Looks human-written", tone: "good" },
  ai: { title: "Looks AI-written", tone: "critical" },
  mixed: { title: "Mixed signals", tone: "warn" },
  unsure: { title: "Can't tell", tone: "neutral" },
  too_short: { title: "Too short to check", tone: "neutral" },
  not_checked: { title: "Language not checked", tone: "neutral" },
};

const words = (t: string) => t.match(/\p{L}[\p{L}'’-]*/gu) ?? [];
const sentences = (t: string) =>
  t
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => words(s).length > 0);

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const stdev = (xs: number[], m: number) => (xs.length ? Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) : 0);

/** Share of characters in Devanagari/Gujarati blocks — used only to abstain on Hindi/Gujarati text. */
const indicShare = (t: string) => {
  const letters = t.match(/\p{L}/gu) ?? [];
  if (!letters.length) return 0;
  const indic = t.match(/[ऀ-ॿ઀-૿]/gu) ?? [];
  return indic.length / letters.length;
};

export function detectAi(text: string): DetectResult {
  const ws = words(text);
  const ss = sentences(text);
  const lower = text.toLowerCase();

  const sentLens = ss.map((s) => words(s).length);
  const avg = mean(sentLens);
  const burstiness = avg ? stdev(sentLens, avg) / avg : 0;
  const lexicalDiversity = ws.length ? new Set(ws.slice(0, 1000).map((w) => w.toLowerCase())).size / Math.min(ws.length, 1000) : 0;
  const clicheHits = CLICHES.filter((c) => lower.includes(c));
  const connectiveCount = CONNECTIVES.reduce((n, c) => n + (lower.match(new RegExp(`\\b${c}\\b`, "g"))?.length ?? 0), 0);
  const connectivePer1k = ws.length ? (connectiveCount * 1000) / ws.length : 0;
  const contractionsPer1k = ws.length ? ((lower.match(CONTRACTIONS)?.length ?? 0) * 1000) / ws.length : 0;

  const openers = ss.map((s) => (words(s)[0] ?? "").toLowerCase()).filter(Boolean);
  const openerCounts = new Map<string, number>();
  for (const o of openers) openerCounts.set(o, (openerCounts.get(o) ?? 0) + 1);
  // The most-repeated opener. Humans naturally repeat "the"/"it", so this only counts as an AI
  // signal when one opener truly dominates (checked below), not merely appears a few times.
  const repeatedOpeners = Math.max(0, ...openerCounts.values());

  const metrics: DetectMetrics = { words: ws.length, sentences: ss.length, avgSentenceWords: Math.round(avg * 10) / 10, burstiness: Math.round(burstiness * 100) / 100, lexicalDiversity: Math.round(lexicalDiversity * 100) / 100, clicheHits, connectivePer1k: Math.round(connectivePer1k * 10) / 10, repeatedOpeners, contractionsPer1k: Math.round(contractionsPer1k * 10) / 10 };

  if (indicShare(text) > 0.3) return { label: "not_checked", band: null, reasons: ["Automated authorship checking is validated for English only; Hindi and Gujarati are not checked."], metrics };
  if (ws.length < MIN_WORDS) return { label: "too_short", band: null, reasons: [`Needs at least ${MIN_WORDS} words for a style hint (${ws.length} so far).`], metrics };

  const aiReasons: string[] = [];
  const humanReasons: string[] = [];
  let ai = 0;
  let human = 0;

  if (burstiness < 0.45 && ss.length >= 5) { ai += 1; aiReasons.push("Very even sentence lengths — machine-written text is often uniform."); }
  else if (burstiness > 0.75) { human += 1; humanReasons.push("Varied sentence lengths and rhythm, typical of human drafts."); }

  if (clicheHits.length >= 3) { ai += 2; aiReasons.push(`Several generic AI phrases (e.g. “${clicheHits.slice(0, 3).join("”, “")}”).`); }
  else if (clicheHits.length >= 1) { ai += 1; aiReasons.push(`A generic AI phrase: “${clicheHits[0]}”.`); }

  if (connectivePer1k > 12) { ai += 1; aiReasons.push("Frequent formal connectors (“moreover”, “furthermore”, “overall”)."); }
  if (repeatedOpeners >= 4 && repeatedOpeners / ss.length > 0.3) { ai += 1; aiReasons.push("The same word starts many sentences."); }

  if (contractionsPer1k >= 6) { human += 1; humanReasons.push("Uses contractions and a conversational voice."); }
  if (lexicalDiversity > 0.55) { human += 1; humanReasons.push("A wide, non-repetitive vocabulary."); }

  let label: DetectLabel;
  let band: DetectBand;
  if (ai >= 2 && human >= 2) { label = "mixed"; band = "low"; }
  else if (ai - human >= 2) { label = "ai"; band = ai >= 4 ? "medium" : "low"; }
  else if (human - ai >= 2) { label = "human"; band = human >= 3 ? "medium" : "low"; }
  else { label = "unsure"; band = "low"; }

  const reasons = label === "ai" ? aiReasons : label === "human" ? humanReasons : [...aiReasons, ...humanReasons];
  return { label, band, reasons: reasons.length ? reasons : ["No strong style signals either way."], metrics };
}
