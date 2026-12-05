/**
 * Deterministic content checks for the AI Detector & Humanizer: originality (internal repetition),
 * thin content, readability and SEO/AI-search readiness. All offline and reproducible — the same text
 * always produces the same flags. These are editorial hints, not a publication gate.
 */

export type FlagSeverity = "critical" | "warn" | "info" | "good";
export type ContentFlag = { id: string; severity: FlagSeverity; title: string; detail: string };

const words = (t: string) => t.match(/\p{L}[\p{L}'’-]*/gu) ?? [];
const sentences = (t: string) =>
  t
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => words(s).length >= 3);

const UNSUPPORTED_SUPERLATIVES = ["best", "world-class", "number one", "no. 1", "#1", "top-ranked", "leading", "unmatched", "unparalleled", "finest"];
const QUESTION_WORDS = /\b(what|how|why|when|where|which|who|is|are|can|do|does)\b/i;

/** Normalise a sentence for near-duplicate comparison. */
const norm = (s: string) => words(s).map((w) => w.toLowerCase()).join(" ");

export function contentChecks(text: string): ContentFlag[] {
  const ws = words(text);
  const ss = sentences(text);
  const lower = text.toLowerCase();
  const flags: ContentFlag[] = [];

  // Thin content — length is a hint, never a hard gate (short pages can be complete).
  if (ws.length < 300) flags.push({ id: "thin", severity: "warn", title: "Possibly thin content", detail: `${ws.length} words. Short pages can be fine, but check that the main question is fully answered.` });

  // Internal originality: exact and near-duplicate sentences.
  const seen = new Map<string, number>();
  for (const s of ss) {
    const key = norm(s);
    if (key.length < 20) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const dupes = [...seen.values()].filter((n) => n > 1).length;
  if (dupes > 0) flags.push({ id: "repetition", severity: "warn", title: "Repeated sentences", detail: `${dupes} sentence${dupes === 1 ? "" : "s"} repeated almost word-for-word. Remove or rewrite the duplicates.` });

  // Readability — long average sentence length.
  const avg = ss.length ? ws.length / ss.length : 0;
  if (avg > 26) flags.push({ id: "long-sentences", severity: "info", title: "Long sentences", detail: `Averages ${Math.round(avg)} words per sentence. Aim for shorter sentences so parents and Class-12 students can follow.` });

  // Unsupported superlatives (house style / sensitive claims).
  const supers = UNSUPPORTED_SUPERLATIVES.filter((s) => lower.includes(s));
  if (supers.length) flags.push({ id: "superlatives", severity: "info", title: "Unsupported superlatives", detail: `Claims like “${supers.slice(0, 3).join("”, “")}” need a verified source or should be removed.` });

  // SEO / AI-search readiness.
  const hasHeadings = /^#{1,6}\s/m.test(text) || /<h[1-6][\s>]/i.test(text);
  if (!hasHeadings && ws.length > 400) flags.push({ id: "headings", severity: "info", title: "No subheadings", detail: "Add descriptive H2/H3 subheadings. They help readers scan and help search and AI answers extract the page." });

  const hasList = /^\s*([-*]|\d+\.)\s+/m.test(text) || /<(ul|ol|table)[\s>]/i.test(text);
  if (!hasList && ws.length > 400) flags.push({ id: "structure", severity: "info", title: "No lists or tables", detail: "A short list or table of the key facts makes the page easier to cite in AI answers (AEO)." });

  const firstPara = text.trim().split(/\n\s*\n/)[0] ?? "";
  if (words(firstPara).length > 80) flags.push({ id: "answer-first", severity: "info", title: "No direct answer up top", detail: "Lead with a 2–3 sentence direct answer before the detail. Answer-first copy is favoured by AI overviews." });

  const hasQuestion = QUESTION_WORDS.test(text) && text.includes("?");
  if (!hasQuestion && ws.length > 400) flags.push({ id: "questions", severity: "info", title: "No question-style coverage", detail: "Cover the real questions students ask (fees, eligibility, dates) as question-led sections." });

  if (!flags.length) flags.push({ id: "clean", severity: "good", title: "No content issues found", detail: "No thin content, repetition or structure problems detected. Facts still need a human fact check." });
  return flags;
}
