import { query } from "@/lib/db";
import { isMonidPending, monidCollect, monidRun } from "@/lib/providers/monid";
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
 *
 * NOTHING BILLED IS EVER THROWN AWAY. Monid bills a run the moment it is accepted, so every way of
 * losing one costs money for no data. Three of them are closed here:
 *   - a run that outlives the wait has its id stored and is collected, free, on the next fetch;
 *   - a failure part-way through keeps the mentions already fetched instead of discarding the batch;
 *   - the deep sweep records how far it got, so it resumes rather than restarting from zero.
 * The fetch watermark (reddit_fetched_at) only moves when a fetch finished its whole plan, so a run
 * that stopped early is re-covered next time instead of leaving a permanent hole.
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
 * cap is not lost: the next run picks the sweep up from where this one stopped.
 */
const MAX_CALLS = () => num(process.env.MONID_REDDIT_MAX_CALLS, 60, 500);
/**
 * Wall-clock ceiling for one fetch. The deep sweep is far longer than any single run should hold the
 * worker for, and a scheduled fetch that overlaps the next one helps nobody. Hitting this stops the
 * run cleanly — results kept, cursor saved, watermark left alone — and the next fetch continues.
 */
const MAX_RUN_MS = () => {
  const n = Number(process.env.MONID_REDDIT_MAX_RUN_MS);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3_600_000) : 900_000;
};
/** Ids of runs left in flight are kept for a while; past this they are assumed lost rather than polled forever. */
const PENDING_TTL_MS = 24 * 3_600_000;
const MAX_PENDING = 40;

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
 *
 * The argument is Reddit's OWN watermark, not the run-wide last_fetch_at: that one advances even when
 * Reddit failed, which would narrow this window past mentions no fetch ever saw.
 */
export function windowSince(lastFetchAt: string | null | undefined, now = Date.now()): (typeof WINDOWS)[number]["time"] | "all" {
  if (!lastFetchAt) return "all";
  const since = Date.parse(lastFetchAt);
  if (!Number.isFinite(since)) return "all";
  const needed = Math.max(0, now - since) + 1_800_000;
  return WINDOWS.find((w) => needed <= w.ms)?.time ?? "all";
}

export type PendingRun = { id: string; at: string };
type State = { backfilled: boolean; lastFetchAt: string | null; cursor: number; pending: PendingRun[] };

/** Drop ids too old to still be worth polling, and keep the list bounded. */
export function livePending(pending: unknown, now = Date.now()): PendingRun[] {
  if (!Array.isArray(pending)) return [];
  return pending
    .flatMap((p) => {
      const id = typeof p === "string" ? p : typeof (p as PendingRun)?.id === "string" ? (p as PendingRun).id : "";
      const at = typeof (p as PendingRun)?.at === "string" ? (p as PendingRun).at : new Date(now).toISOString();
      const ts = Date.parse(at);
      return id && (!Number.isFinite(ts) || now - ts < PENDING_TTL_MS) ? [{ id, at }] : [];
    })
    .slice(-MAX_PENDING);
}

async function fetchState(projectId: string): Promise<State> {
  const [r] = await query<{ at: string | null; last: string | null; cursor: number | null; pending: unknown }>(
    "SELECT reddit_backfilled_at at, reddit_fetched_at last, reddit_cursor cursor, reddit_pending pending FROM cx_listening_settings WHERE project_id=$1",
    [projectId],
  );
  return { backfilled: !!r?.at, lastFetchAt: r?.last ?? null, cursor: Math.max(0, Number(r?.cursor) || 0), pending: livePending(r?.pending) };
}

/** Save a patch of Reddit fetch state; a brand with no settings row yet gets one first. */
async function saveState(projectId: string, patch: { cursor?: number; pending?: PendingRun[]; fetchedAt?: string; backfilled?: boolean }) {
  const sets: string[] = [];
  const vals: unknown[] = [projectId];
  const param = (v: unknown) => `$${vals.push(v)}`;
  if (patch.cursor !== undefined) sets.push(`reddit_cursor=${param(patch.cursor)}`);
  if (patch.pending !== undefined) sets.push(`reddit_pending=${param(JSON.stringify(patch.pending))}::jsonb`);
  if (patch.fetchedAt !== undefined) sets.push(`reddit_fetched_at=${param(patch.fetchedAt)}`);
  if (patch.backfilled) sets.push("reddit_backfilled_at=now()");
  if (!sets.length) return;
  await query("INSERT INTO cx_listening_settings(project_id) VALUES($1) ON CONFLICT(project_id) DO NOTHING", [projectId]);
  await query(`UPDATE cx_listening_settings SET ${sets.join(", ")} WHERE project_id=$1`, vals);
}

export type MonidRedditResult = {
  mentions: RawMention[];
  /** The run got through everything it planned. Only then may the fetch watermark move. */
  complete: boolean;
  /** Why it stopped short, for the fetch report shown on the Platforms page. */
  error?: string;
  /** The stop was planned (budget, time limit, a run still being collected) and continues next fetch. */
  resumable?: boolean;
};

type Job = { input: Record<string, unknown>; trusted: boolean };

/** The full job plan for a fetch. Deterministic, so a cursor into it survives across runs. */
export function planJobs(
  queries: string[],
  o: { deep: boolean; time: string; maxItems: number; sorts: readonly string[]; subreddits: string[]; maxQueries: number },
): Job[] {
  const jobs: Job[] = [];
  // Searches come first, so a cap that bites loses the brand's own subreddit last -- it is the
  // densest source and the cheapest to re-reach next run.
  for (const q of queries.slice(0, o.maxQueries))
    for (const sort of o.sorts)
      // Posts and comments need separate calls: with both flags on the item budget goes entirely to
      // posts and no comment is ever returned. Comments carry most of the discussion about a brand.
      for (const mode of MODES) jobs.push({ input: { searches: [q], sort, time: o.time, maxItems: o.maxItems, ...mode }, trusted: false });
  for (const sub of o.subreddits)
    for (const sort of o.sorts)
      jobs.push({
        input: {
          startUrls: [{ url: `https://www.reddit.com/r/${sub}/` }],
          sort: sort === "relevance" ? "hot" : sort, // relevance is search-only; a feed falls back to hot
          time: o.time,
          maxItems: o.maxItems,
          fetchPostComments: true,
          skipComments: false,
        },
        trusted: true,
      });
  return jobs;
}

/**
 * Collect runs that were billed on an earlier fetch but had not finished in time. This is free —
 * the work is already paid for — so it runs before anything new is started.
 */
async function collectPending(pending: PendingRun[]): Promise<{ mentions: RawMention[]; left: PendingRun[] }> {
  const mentions: RawMention[] = [];
  const left: PendingRun[] = [];
  // Collecting must not become its own delay: each run gets a short grace period, the lot gets a
  // minute, and whatever is still going is simply carried to the next fetch.
  const until = Date.now() + 60_000;
  for (const p of pending) {
    if (Date.now() > until) {
      left.push(p);
      continue;
    }
    try {
      const output = await monidCollect(p.id, { maxWaitMs: 10_000 });
      // Trust is a property of the job, not the run, and is not worth storing: a subreddit feed that
      // comes back late is matched normally rather than kept unconditionally.
      if (output) mentions.push(...mapMonidReddit(output));
    } catch (e) {
      if (isMonidPending(e)) left.push(p); // still going: try again next fetch
      else console.warn(`[listening] Reddit: dropped stale Monid run ${p.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { mentions, left };
}

export async function fetchMonidReddit(queries: string[], opts: { projectId?: string; max?: number } = {}): Promise<MonidRedditResult> {
  const startedAt = new Date().toISOString();
  const deadline = Date.now() + MAX_RUN_MS();
  // Every query is a separately billed job, so repeated keywords would cost twice for one result set.
  const seen = new Set<string>();
  const unique = queries.map((q) => q.trim()).filter((q) => q && !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase()));
  const state = opts.projectId ? await fetchState(opts.projectId) : { backfilled: true, lastFetchAt: null, cursor: 0, pending: [] };
  const deep = !!opts.projectId && !state.backfilled;
  const sorts = deep ? BACKFILL_SORTS : [SORT()];
  // MONID_REDDIT_TIME still wins when set; otherwise routine runs only ask for what is new.
  const time = deep ? "all" : process.env.MONID_REDDIT_TIME?.trim() ? TIME() : windowSince(state.lastFetchAt);

  const out: RawMention[] = [];
  let pending = state.pending;
  if (pending.length) {
    const got = await collectPending(pending);
    out.push(...got.mentions);
    pending = got.left;
    if (got.mentions.length) console.warn(`[listening] Reddit: collected ${got.mentions.length} results from ${state.pending.length - pending.length} run(s) paid for earlier.`);
  }

  // The work is planned before any of it is billed, so the ceiling is knowable rather than discovered.
  const jobs = planJobs(unique, { deep, time, maxItems: deep ? BACKFILL_ITEMS() : MAX_ITEMS(), sorts, subreddits: SUBREDDITS(), maxQueries: opts.max ?? (deep ? 12 : 6) });
  // Only the deep sweep resumes: a routine fetch asks for a fresh window every time, so an index into
  // the last one would mean skipping queries rather than skipping work already done.
  const start = deep && state.cursor < jobs.length ? state.cursor : 0;
  const budget = MAX_CALLS();
  const slice = jobs.slice(start, start + budget);

  let done = 0;
  let error: string | undefined;
  let resumable = false;
  for (const job of slice) {
    if (Date.now() > deadline) {
      error = `stopped after ${done} of ${slice.length} calls at the ${Math.round(MAX_RUN_MS() / 60000)} minute limit (MONID_REDDIT_MAX_RUN_MS); the rest follow on the next fetch`;
      resumable = true;
      break;
    }
    try {
      const output = await monidRun(PROVIDER(), ENDPOINT(), job.input);
      if (output) out.push(...mapMonidReddit(output, { trusted: job.trusted }));
      done++;
    } catch (e) {
      // Stop spending on the first failure: a stuck provider or an empty wallet will not fix itself
      // mid-run, and every further call is billed whether or not its results ever arrive.
      if (isMonidPending(e)) {
        pending = [...pending, { id: e.runId, at: startedAt }].slice(-MAX_PENDING);
        error = `a Monid run was still going after the wait; its results are collected on the next fetch (run ${e.runId})`;
        resumable = true;
      } else {
        error = e instanceof Error ? e.message : String(e);
      }
      break;
    }
  }

  const ranAll = done === slice.length;
  const planLeft = start + done < jobs.length;
  if (ranAll && planLeft && !error) {
    error = `ran ${done} of ${jobs.length - start} planned calls (MONID_REDDIT_MAX_CALLS); the rest follow on the next fetch`;
    resumable = true;
  }
  const complete = ranAll && !planLeft;

  if (opts.projectId) {
    const patch: Parameters<typeof saveState>[1] = { pending };
    if (deep) {
      // Note the sweep's progress even when it stopped early, so the next run continues instead of
      // paying for the same hundreds of results again.
      patch.cursor = complete ? 0 : start + done;
      // Done means the whole plan ran, not that it returned something: a sweep that genuinely finds
      // nothing must still be allowed to finish, or the expensive pass repeats forever. An EMPTY plan
      // is different — a brand with no keywords yet has not been swept, it has nothing to sweep.
      if (complete && jobs.length) patch.backfilled = true;
    }
    // The watermark is the moment the fetch STARTED: anything posted while it ran has not been seen
    // yet and must stay inside the next window.
    if (complete) patch.fetchedAt = startedAt;
    await saveState(opts.projectId, patch);
  }
  if (error) console.warn(`[listening] Reddit: ${error}`);
  return { mentions: out, complete, error, resumable };
}
