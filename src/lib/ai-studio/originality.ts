/**
 * External originality / plagiarism check (PRD QUAL-02). Uses a licensed provider (Originality.ai or
 * Winston) when its key is configured; returns matched sources, ranges and a coverage timestamp.
 * Similarity is NOT proof of plagiarism, web coverage is never claimed comprehensive, and when no
 * provider is available we return an explicit "no coverage" — never a fabricated score (AT-27).
 */

export type OriginalityMatch = { url: string; title?: string; percent?: number };
export type OriginalityResult = {
  available: boolean;
  provider: string | null;
  /** 0..100 share of text matched to external sources (null when unavailable). */
  matchedPercent: number | null;
  matches: OriginalityMatch[];
  note: string;
  checkedAt: string | null;
};

const env = (k: string) => process.env[k]?.trim() || "";
const unavailable = (note: string): OriginalityResult => ({ available: false, provider: null, matchedPercent: null, matches: [], note, checkedAt: null });

export const originalityConfigured = () => !!env("ORIGINALITY_API_KEY") || !!env("WINSTON_API_KEY");

export async function externalOriginality(text: string): Promise<OriginalityResult> {
  const now = () => new Date().toISOString();
  if (env("ORIGINALITY_API_KEY")) {
    try {
      const r = await fetch("https://api.originality.ai/api/v1/scan/plag", {
        method: "POST",
        headers: { "content-type": "application/json", "X-OAI-API-KEY": env("ORIGINALITY_API_KEY") },
        body: JSON.stringify({ content: text, storeScan: false }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!r.ok) return unavailable(`Originality.ai plagiarism check unavailable (HTTP ${r.status}) — no coverage.`);
      const d = (await r.json()) as { total_text_score?: number; score?: number; sources?: { url?: string; title?: string; score?: number }[] };
      const matchedPercent = d.total_text_score ?? d.score ?? null;
      const matches = (d.sources ?? []).filter((s) => s.url).slice(0, 10).map((s) => ({ url: s.url!, title: s.title, percent: s.score }));
      return { available: true, provider: "Originality.ai", matchedPercent, matches, note: "Web coverage is sampled, not comprehensive; matches are not proof of plagiarism.", checkedAt: now() };
    } catch (e) {
      return unavailable(`Originality.ai plagiarism check failed (${e instanceof Error ? e.message : "error"}) — no coverage.`);
    }
  }
  if (env("WINSTON_API_KEY")) {
    try {
      const r = await fetch("https://api.gowinston.ai/v2/plagiarism", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${env("WINSTON_API_KEY")}` },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!r.ok) return unavailable(`Winston plagiarism check unavailable (HTTP ${r.status}) — no coverage.`);
      const d = (await r.json()) as { result?: { score?: number; sources?: { url?: string; title?: string; plagiarismFound?: number }[] } };
      const matchedPercent = d.result?.score ?? null;
      const matches = (d.result?.sources ?? []).filter((s) => s.url).slice(0, 10).map((s) => ({ url: s.url!, title: s.title, percent: s.plagiarismFound }));
      return { available: true, provider: "Winston AI", matchedPercent, matches, note: "Web coverage is sampled, not comprehensive; matches are not proof of plagiarism.", checkedAt: now() };
    } catch (e) {
      return unavailable(`Winston plagiarism check failed (${e instanceof Error ? e.message : "error"}) — no coverage.`);
    }
  }
  return unavailable("No plagiarism provider configured — external originality not checked. Internal repetition is still checked.");
}
