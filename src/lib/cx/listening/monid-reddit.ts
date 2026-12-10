import { query } from "@/lib/db";
import { monidRun } from "@/lib/providers/monid";
import { mapMonidReddit, type RawMention } from "./connectors";

/**
 * Reddit listening through Monid — the fallback when the brand has no Reddit app of its own (the
 * official API is free and is the only route that can reply, so it stays preferred).
 *
 * Default endpoint is Apify's `practicaltools/apify-reddit-api`, which reads Reddit's official OAuth2
 * API rather than scraping HTML.
 *
 * THE FIRST RUN SWEEPS EVERYTHING. Reddit's search returns a different slice of results for each sort
 * order, so no single pass sees the brand's whole history. Until cx_listening_settings.reddit_backfilled_at
 * is set, every query is run once per sort order over all time, at a higher item cap; afterwards the
 * flag is stored and later fetches do one cheap pass over recent posts. That way "collect everything"
 * costs its ~few dollars once instead of on every scheduled run.
 *
 * COST: this endpoint bills PER RESULT ($0.002 each), so the item cap is the dial.
 * LISTEN-ONLY: Monid cannot vote, comment or reply.
 */

const PROVIDER = () => process.env.MONID_REDDIT_PROVIDER?.trim() || "apify";
const ENDPOINT = () => process.env.MONID_REDDIT_ENDPOINT?.trim() || "/practicaltools/apify-reddit-api";
const num = (raw: string | undefined, dflt: number, max: number) => Math.max(1, Math.min(max, Number(raw) || dflt));
/** Results per query on routine runs, and on the one-off deep sweep. */
const MAX_ITEMS = () => num(process.env.MONID_REDDIT_MAX_ITEMS, 25, 100);
const BACKFILL_ITEMS = () => num(process.env.MONID_REDDIT_BACKFILL_ITEMS, 100, 100);
/**
 * Hard ceiling on billed calls in one run. Worst case is MAX_CALLS x maxItems results, so the default
 * bounds a routine run near $3 and the one-off deep sweep near $12 at $0.002 a result. Work beyond the
 * cap is not lost: the next run plans it again.
 */
const MAX_CALLS = () => num(process.env.MONID_REDDIT_MAX_CALLS, 60, 500);

const TIMES = ["all", "day", "hour", "month", "week", "year"] as const;
const SORTS = ["relevance", "hot", "new", "top", "comments", "controversial", "rising"] as const;
const pick = <T extends readonly string[]>(allowed: T, raw: string | undefined, fallback: T[number]): T[number] =>
  ((allowed as readonly string[]).includes((raw ?? "").trim().toLowerCase()) ? (raw as string).trim().toLowerCase() : fallback) as T[number];
const TIME = () => pick(TIMES, process.env.MONID_REDDIT_TIME, "month");
/**
 * Subreddits that are about the brand itself (comma-separated, with or without the r/ prefix). These
 * are read as whole feeds rather than searched, because a brand's own community discusses it without
 * ever spelling its name out — r/paruluniversity alone returns a hundred posts a week, nearly all of
 * which keyword search never sees. Their posts are marked trusted so strict matching keeps them.
 */
const SUBREDDITS = () =>
  (process.env.MONID_REDDIT_SUBREDDITS ?? "")
    .split(",")
    .map((x) => x.trim().replace(/^\/?r\//i, "").replace(/\/$/, ""))
    .filter(Boolean);
const SORT = () => pick(SORTS, process.env.MONID_REDDIT_SORT, "new");
/** Sort orders swept on the first run: each returns a different slice of Reddit's index. */
const BACKFILL_SORTS = ["new", "top", "relevance", "comments"] as const;
/** One pass for posts, one for comments — see the loop below for why they cannot be combined. */
const MODES = [
  { searchPosts: true, searchComments: false },
  { searchPosts: false, searchComments: true },
] as const;

/** Buckets the endpoint accepts, smallest first. There is no arbitrary date range. */
const WINDOWS = [
  { time: "hour", ms: 3_600_000 },
  { time: "day", ms: 86_400_000 },
  { time: "week", ms: 7 * 86_400_000 },
  { time: "month", ms: 30 * 86_400_000 },
  { time: "year", ms: 365 * 86_400_000 },
] as const;

/**
 * The smallest window that still reaches back to the last fetch. Asking for a month every hour bills
 * for a month of results to learn about an hour of new ones; billing is per result returned, so the
 * narrower window is the saving.
 *
 * The gap is padded by half an hour because Reddit indexes a post some time after it is written: a
 * window that only just covered the gap would miss anything indexed late, and a mention missed this
 * way is never looked for again.
 */
export function windowSince(lastFetchAt: string | null | undefined, now = Date.now()): (typeof WINDOWS)[number]["time"] | "all" {
  if (!lastFetchAt) return "all";
  const since = Date.parse(lastFetchAt);
  if (!Number.isFinite(since)) return "all";
  const needed = Math.max(0, now - since) + 1_800_000;
  return WINDOWS.find((w) => needed <= w.ms)?.time ?? "all";
}

async function fetchState(projectId: string): Promise<{ backfilled: boolean; lastFetchAt: string | null }> {
  const [r] = await query<{ at: string | null; last: string | null }>(
    "SELECT reddit_backfilled_at at, last_fetch_at last FROM cx_listening_settings WHERE project_id=$1",
    [projectId],
  );
  return { backfilled: !!r?.at, lastFetchAt: r?.last ?? null };
}

export async function fetchMonidReddit(queries: string[], opts: { projectId?: string; max?: number } = {}): Promise<RawMention[]> {
  // Every query is a separately billed job, so repeated keywords would cost twice for one result set.
  const seen = new Set<string>();
  const unique = queries.map((q) => q.trim()).filter((q) => q && !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase()));
  const state = opts.projectId ? await fetchState(opts.projectId) : { backfilled: true, lastFetchAt: null };
  const deep = !!opts.projectId && !state.backfilled;
  const sorts = deep ? BACKFILL_SORTS : [SORT()];
  // MONID_REDDIT_TIME still wins when set; otherwise routine runs only ask for what is new.
  const time = deep ? "all" : process.env.MONID_REDDIT_TIME?.trim() ? TIME() : windowSince(state.lastFetchAt);
  const maxItems = deep ? BACKFILL_ITEMS() : MAX_ITEMS();

  // The work is planned before any of it is billed, so the ceiling is knowable rather than discovered:
  // at most MAX_CALLS jobs of maxItems results each. Searches come first, so a cap that bites loses the
  // brand's own subreddit last -- it is the densest source and the cheapest to re-reach next run.
  type Job = { input: Record<string, unknown>; trusted: boolean };
  const jobs: Job[] = [];
  for (const q of unique.slice(0, opts.max ?? (deep ? 12 : 6)))
    for (const sort of sorts)
      // Posts and comments need separate calls: with both flags on the item budget goes entirely to
      // posts and no comment is ever returned. Comments carry most of the discussion about a brand.
      for (const mode of MODES) jobs.push({ input: { searches: [q], sort, time, maxItems, ...mode }, trusted: false });
  for (const sub of SUBREDDITS())
    for (const sort of sorts)
      jobs.push({
        input: {
          startUrls: [{ url: `https://www.reddit.com/r/${sub}/` }],
          sort: sort === "relevance" ? "hot" : sort, // relevance is search-only; a feed falls back to hot
          time,
          maxItems,
          fetchPostComments: true,
          skipComments: false,
        },
        trusted: true,
      });

  const budget = MAX_CALLS();
  const planned = jobs.length;
  const out: RawMention[] = [];
  for (const job of jobs.slice(0, budget)) {
    const output = await monidRun(PROVIDER(), ENDPOINT(), job.input);
    if (output) out.push(...mapMonidReddit(output, { trusted: job.trusted }));
  }
  if (planned > budget)
    console.warn(`[listening] Reddit: ran ${budget} of ${planned} planned calls (MONID_REDDIT_MAX_CALLS). The rest are picked up next run.`);

  // Only claim the sweep is done once it has actually returned something, so a failed or empty first
  // run is retried rather than silently leaving the brand on cheap incremental fetches forever.
  if (deep && out.length && opts.projectId)
    await query(
      `INSERT INTO cx_listening_settings(project_id, reddit_backfilled_at) VALUES($1, now())
       ON CONFLICT(project_id) DO UPDATE SET reddit_backfilled_at=now()`,
      [opts.projectId],
    );
  return out;
}
