import { monidRun } from "@/lib/providers/monid";
import { mapMonidReddit, type RawMention } from "./connectors";

/**
 * Reddit listening through Monid's scraper aggregator — the fallback when the brand has no Reddit app
 * of its own (the official API is free and is the only way to reply, so it stays preferred).
 *
 * LISTEN-ONLY: Monid cannot vote, comment or reply. Replying to Reddit needs REDDIT_CLIENT_ID /
 * REDDIT_CLIENT_SECRET with a user OAuth token.
 */

/** Provider + endpoint, overridable: Monid's catalogue changes and cheaper equivalents appear. */
const PROVIDER = () => process.env.MONID_REDDIT_PROVIDER?.trim() || "litescrape";
const ENDPOINT = () => process.env.MONID_REDDIT_ENDPOINT?.trim() || "/reddit/search";

/**
 * One Monid call per query. The input key is not published for every provider, so the query is sent
 * under the names they commonly accept; unknown keys are ignored by the endpoint's schema.
 */
export async function fetchMonidReddit(queries: string[], opts: { max?: number; limit?: number } = {}): Promise<RawMention[]> {
  const out: RawMention[] = [];
  for (const q of queries.slice(0, opts.max ?? 6)) {
    const query = q.trim();
    if (!query) continue;
    const output = await monidRun(PROVIDER(), ENDPOINT(), { query, q: query, keyword: query, sort: "new", time: "month", limit: opts.limit ?? 50 });
    if (output) out.push(...mapMonidReddit(output));
  }
  return out;
}
