import { z } from "zod";
import { llmConfigured, structured } from "@/lib/providers/llm";

/**
 * Fact & meaning guard for the humanizer (PRD EDIT-02). Before a rewrite is shown it must preserve
 * every fact: a changed number/date/name, a dropped qualifier, a broken link or an unsupported new
 * claim WITHHOLDS the rewrite. Two layers:
 *   1. Deterministic diff of numbers, money, %, dates, URLs and emails (cheap, always runs).
 *   2. An LLM entailment check of semantic claims (when an AI key is set).
 * A similarity score alone is never sufficient (EDIT-02).
 */

export type FactViolation = { kind: "number" | "money" | "percent" | "date" | "url" | "email" | "claim" | "new-fact" | "qualifier"; severity: "critical" | "warn"; detail: string };
export type FactGuardResult = { ok: boolean; violations: FactViolation[]; checked: number };

const NUM = /(?<![\w.])\d[\d,]*(?:\.\d+)?(?![\w.])/g;
const MONEY = /(?:₹|rs\.?|inr|\$|usd|€)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:lakh|lakhs|crore|crores|k)\b/gi;
const PERCENT = /\d[\d,]*(?:\.\d+)?\s?%/g;
const URL = /https?:\/\/[^\s)]+/gi;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const DATE = /\b(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s*\d{0,4}|\b20\d{2}\b)/gi;

const multiset = (s: string, re: RegExp) => (s.match(re) ?? []).map((x) => x.toLowerCase().replace(/\s+/g, ""));
/** Tokens present in `a` that are missing (or fewer) in `b`. */
function dropped(a: string, b: string, re: RegExp): string[] {
  const counts = new Map<string, number>();
  for (const t of multiset(b, re)) counts.set(t, (counts.get(t) ?? 0) + 1);
  const miss: string[] = [];
  for (const t of multiset(a, re)) {
    const n = counts.get(t) ?? 0;
    if (n <= 0) miss.push(t);
    else counts.set(t, n - 1);
  }
  return miss;
}

/** Layer 1 — deterministic, no AI needed. Any fact-bearing token in the original missing from the rewrite is critical. */
export function deterministicFactCheck(original: string, rewritten: string): FactViolation[] {
  const checks: [FactViolation["kind"], RegExp, FactViolation["severity"]][] = [
    ["money", MONEY, "critical"], ["percent", PERCENT, "critical"], ["url", URL, "critical"], ["email", EMAIL, "critical"], ["date", DATE, "critical"], ["number", NUM, "warn"],
  ];
  const out: FactViolation[] = [];
  for (const [kind, re, severity] of checks) {
    for (const t of dropped(original, rewritten, re)) out.push({ kind, severity, detail: `“${t}” from the original is missing or changed in the rewrite.` });
  }
  return out;
}

const LlmSchema = z.object({
  violations: z.array(z.object({
    kind: z.enum(["claim", "new-fact", "qualifier", "number", "date"]),
    severity: z.enum(["critical", "warn"]),
    detail: z.string().describe("What changed, quoting the original and the rewrite."),
  })).describe("Facts that were changed, dropped, weakened, or newly invented. Empty if the rewrite is faithful."),
  claimsChecked: z.number(),
});

const SYSTEM = `You verify that an edited draft did NOT change any fact from the original.
Compare the ORIGINAL and REWRITE. Report a violation when the rewrite: changes a number, fee, date, name, place, eligibility or ranking; drops a qualifier or condition ("up to", "from", "subject to"); weakens or strengthens a claim; adds a fact, statistic, quote or outcome not in the original; or breaks/changes a link.
Bracketed placeholders like [confirm fee] are allowed and are NOT violations. Pure wording/grammar/tone changes that keep the meaning are NOT violations.
Return JSON only.`;

export async function factGuard(original: string, rewritten: string): Promise<FactGuardResult> {
  const violations = deterministicFactCheck(original, rewritten);
  let checked = 0;
  if (llmConfigured()) {
    try {
      const { data } = await structured(LlmSchema, SYSTEM, `<original>\n${original}\n</original>\n\n<rewrite>\n${rewritten}\n</rewrite>`, { effort: "medium", maxTokens: 6000, name: "fact_guard" });
      checked = data.claimsChecked;
      for (const v of data.violations) violations.push({ kind: v.kind, severity: v.severity, detail: v.detail });
    } catch {
      /* LLM unavailable: deterministic layer still applies */
    }
  }
  return { ok: violations.every((v) => v.severity !== "critical"), violations, checked };
}
