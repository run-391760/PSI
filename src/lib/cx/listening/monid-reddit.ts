import { monidRun } from "@/lib/providers/monid";
import { mapMonidReddit, type RawMention } from "./connectors";

/**
 * Reddit listening through Monid — the fallback when the brand has no Reddit app of its own (the
 * official API is free and is the only route that can reply, so it stays preferred).
 *
 * Default endpoint is Apify's `practicaltools/apify-reddit-api`, which itself reads Reddit's official
 * OAuth2 API rather than scraping HTML.
 *
 * COST: this endpoint bills PER RESULT ($0.002 each), not per call, so `maxItems` is the cost dial —
 * one run costs about `queries x maxItems x $0.002`. Monid advises one query per call for predictable
 * cost, and each run has a 300-second budget, so queries are sent one at a time.
 *
 * LISTEN-ONLY: Monid cannot vote, comment or reply. Replying needs REDDIT_CLIENT_ID/SECRET.
 */

/** Overridable: Monid's catalogue changes and cheaper equivalents appear. */
const PROVIDER = () => process.env.MONID_REDDIT_PROVIDER?.trim() || "apify";
const ENDPOINT = () => process.env.MONID_REDDIT_ENDPOINT?.trim() || "/practicaltools/apify-reddit-api";
/** Results per query. Kept low by default because every result is billed. */
const MAX_ITEMS = () => Math.max(1, Math.min(100, Number(process.env.MONID_REDDIT_MAX_ITEMS || 25)));

const TIMES = ["all", "day", "hour", "month", "week", "year"] as const;
const SORTS = ["relevance", "hot", "new", "top", "comments", "controversial", "rising"] as const;
const pick = <T extends readonly string[]>(allowed: T, raw: string | undefined, fallback: T[number]): T[number] => {
  const v = raw?.trim().toLowerCase();
  return (allowed as readonly string[]).includes(v ?? "") ? (v as T[number]) : fallback;
};
/**
 * How far back to look and how to rank. Routine listening wants the newest of the last month; a one-off
 * backfill wants MONID_REDDIT_TIME=all with MONID_REDDIT_SORT=top, which brings in the most significant
 * historical threads. Re-fetching is safe — mentions upsert on (project, source, external id).
 */
const TIME = () => pick(TIMES, process.env.MONID_REDDIT_TIME, "month");
const SORT = () => pick(SORTS, process.env.MONID_REDDIT_SORT, "new");

export async function fetchMonidReddit(queries: string[], opts: { max?: number } = {}): Promise<RawMention[]> {
  const out: RawMention[] = [];
  const maxItems = MAX_ITEMS();
  const [time, sort] = [TIME(), SORT()];
  // De-duplicate: every query is a separate billed job, so repeated keywords cost twice for one result set.
  const seen = new Set<string>();
  const unique = queries.map((q) => q.trim()).filter((q) => q && !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase()));
  for (const query of unique.slice(0, opts.max ?? 6)) {
    const output = await monidRun(PROVIDER(), ENDPOINT(), { searches: [query], sort, time, maxItems, searchPosts: true, skipComments: true });
    if (output) out.push(...mapMonidReddit(output));
  }
  return out;
}
