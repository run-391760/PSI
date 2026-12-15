import { query } from "@/lib/db";
import { graph, metaToken } from "@/lib/cx/inbox/social";

/**
 * Collect Instagram analytics into cx_sa_* (every few hours, job "cx.social.collect"):
 * - the brand's own connected Instagram business accounts: profile counts, daily account insights (reach,
 *   views, accounts engaged, interactions, profile views, followers gained), every post / reel / carousel with
 *   its insights, and stories with theirs (stories and their insights disappear after 24 hours, so they are
 *   captured on each run);
 * - tracked competitor accounts (More Social Profiles → Instagram) through Business Discovery: followers,
 *   following, posts and each post's likes / comments.
 * Needs the connected account's token with instagram_basic, instagram_manage_insights and pages_read_engagement.
 * Every part is independent: one refused metric does not stop the rest; the account keeps the last error.
 */
type Obj = Record<string, any>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const httpsUrl = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v : null);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const unix = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 1000);

/** Keeps a long collection alive: the job reports progress (renewing its lease) at most every 20 seconds. */
export type Beat = () => Promise<void>;
export type CollectOpts = { history?: boolean; beat?: Beat };

/** Run fn over items, n at a time. */
export async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/** Instagram's media type → our kind (pure). */
export function kindOf(m: { media_type?: unknown; media_product_type?: unknown }): string {
  const product = String(m.media_product_type ?? "").toUpperCase();
  const type = String(m.media_type ?? "").toUpperCase();
  if (product === "STORY") return "story";
  if (product === "REELS") return "reel";
  if (type === "CAROUSEL_ALBUM") return "carousel";
  if (type === "VIDEO") return "video";
  return "image";
}

/** Insight values by metric name, from a Graph insights answer (total_value or the latest values entry). Pure. */
export function insightValues(json: Obj): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of (json?.data ?? []) as Obj[]) {
    const name = String(m.name ?? "");
    const v = num(m.total_value?.value) ?? num((m.values as Obj[] | undefined)?.at(-1)?.value);
    if (name && v != null) out[name] = v;
  }
  return out;
}
/** Story navigation breakdown → taps forward / back / exits (pure). */
export function navigation(json: Obj) {
  const out = { tapsForward: 0, tapsBack: 0, exits: 0 };
  for (const m of (json?.data ?? []) as Obj[]) {
    for (const b of (m.total_value?.breakdowns ?? []) as Obj[])
      for (const r of (b.results ?? []) as Obj[]) {
        const k = String(r.dimension_values?.[0] ?? "").toLowerCase();
        const v = num(r.value) ?? 0;
        if (k === "tap_forward") out.tapsForward += v;
        else if (k === "tap_back") out.tapsBack += v;
        else if (k === "tap_exit") out.exits += v;
      }
  }
  return out;
}

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

async function upsertPost(projectId: string, accountId: string, p: Obj) {
  await query(
    `INSERT INTO cx_sa_posts(project_id,network,account_id,post_id,kind,caption,media_url,thumb_url,permalink,published_at,likes,comments,saves,shares,reach,views,interactions,replies,taps_forward,taps_back,exits,follows,profile_visits,metrics_at)
     VALUES($1,'instagram',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
     ON CONFLICT(project_id,network,post_id) DO UPDATE SET kind=excluded.kind, caption=excluded.caption,
       media_url=COALESCE(excluded.media_url,cx_sa_posts.media_url), thumb_url=COALESCE(excluded.thumb_url,cx_sa_posts.thumb_url), permalink=COALESCE(excluded.permalink,cx_sa_posts.permalink),
       likes=COALESCE(excluded.likes,cx_sa_posts.likes), comments=COALESCE(excluded.comments,cx_sa_posts.comments), saves=COALESCE(excluded.saves,cx_sa_posts.saves),
       shares=COALESCE(excluded.shares,cx_sa_posts.shares), reach=COALESCE(excluded.reach,cx_sa_posts.reach), views=COALESCE(excluded.views,cx_sa_posts.views),
       interactions=COALESCE(excluded.interactions,cx_sa_posts.interactions), replies=COALESCE(excluded.replies,cx_sa_posts.replies),
       taps_forward=COALESCE(excluded.taps_forward,cx_sa_posts.taps_forward), taps_back=COALESCE(excluded.taps_back,cx_sa_posts.taps_back), exits=COALESCE(excluded.exits,cx_sa_posts.exits),
       follows=COALESCE(excluded.follows,cx_sa_posts.follows), profile_visits=COALESCE(excluded.profile_visits,cx_sa_posts.profile_visits),
       metrics_at=COALESCE(excluded.metrics_at,cx_sa_posts.metrics_at)`,
    [projectId, accountId, p.id, p.kind, (p.caption ?? "").slice(0, 4000), p.media_url ?? null, p.thumb_url ?? null, p.permalink ?? null, p.published_at ?? null,
      p.likes ?? null, p.comments ?? null, p.saves ?? null, p.shares ?? null, p.reach ?? null, p.views ?? null, p.interactions ?? null, p.replies ?? null,
      p.taps_forward ?? null, p.taps_back ?? null, p.exits ?? null, p.follows ?? null, p.profile_visits ?? null, p.metrics_at ?? null],
  );
}

async function upsertDaily(projectId: string, accountId: string, day: string, v: Record<string, number | null | undefined>) {
  const cols = ["followers", "following", "media_count", "reach", "views", "accounts_engaged", "interactions", "profile_views", "followers_gained"] as const;
  const vals = cols.map((c) => (v[c] === undefined ? null : v[c]));
  await query(
    `INSERT INTO cx_sa_daily(project_id,network,account_id,day,${cols.join(",")}) VALUES($1,'instagram',$2,$3,${cols.map((_, i) => `$${i + 4}`).join(",")})
     ON CONFLICT(project_id,network,account_id,day) DO UPDATE SET ${cols.map((c) => `${c}=COALESCE(excluded.${c},cx_sa_daily.${c})`).join(", ")}`,
    [projectId, accountId, day, ...vals],
  );
}

/** One own Instagram account: profile, daily insights, posts and stories. */
async function collectOwn(projectId: string, ch: { id: string; project_id: string; config: Obj | null; secret_enc: string | null }, opts: { backfillDays: number; history?: boolean; beat?: Beat }) {
  const beat = opts.beat ?? (async () => {});
  const ig = String(ch.config?.accountId ?? "");
  const token = await metaToken(ch, "instagram");
  if (!ig || !token) throw new Error("This Instagram channel has no access token.");
  const today = dayOf(new Date());
  const errors: string[] = [];
  const note = (what: string, e: unknown) => { if (errors.length < 3) errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); };

  // Profile counts (today's row).
  const prof = await graph(`${encodeURIComponent(ig)}?fields=username,name,profile_picture_url,followers_count,follows_count,media_count`, token);
  await query(
    `INSERT INTO cx_sa_accounts(project_id,network,account_id,own,username,name,avatar,channel_id) VALUES($1,'instagram',$2,true,$3,$4,$5,$6)
     ON CONFLICT(project_id,network,account_id) DO UPDATE SET own=true, username=$3, name=$4, avatar=COALESCE(NULLIF($5,''),cx_sa_accounts.avatar), channel_id=$6`,
    [projectId, ig, String(prof.username ?? ""), String(prof.name ?? ""), httpsUrl(prof.profile_picture_url) ?? "", ch.id],
  );
  await upsertDaily(projectId, ig, today, { followers: num(prof.followers_count), following: num(prof.follows_count), media_count: num(prof.media_count) });

  // Followers gained per day (Instagram keeps the last 30 days, not today).
  try {
    const since = dayOf(new Date(Date.now() - Math.min(29, opts.backfillDays) * 86_400_000));
    const fc = await graph(`${encodeURIComponent(ig)}/insights?metric=follower_count&period=day&since=${unix(since)}&until=${unix(today)}`, token);
    for (const v of ((fc.data?.[0]?.values ?? []) as Obj[])) {
      const d = String(v.end_time ?? "").slice(0, 10);
      // end_time is the end of the day measured: the value belongs to the day before.
      const measured = d ? dayOf(new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000)) : "";
      if (measured) await upsertDaily(projectId, ig, measured, { followers_gained: num(v.value) });
    }
  } catch (e) { note("followers gained", e); }

  // Daily account insights, a day at a time (total_value metrics): the last N days.
  for (let i = opts.backfillDays; i >= 0; i--) {
    const d = dayOf(new Date(Date.now() - i * 86_400_000));
    const next = dayOf(new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000));
    await beat();
    try {
      const v = insightValues(await graph(`${encodeURIComponent(ig)}/insights?metric=reach,views,accounts_engaged,total_interactions,profile_views&metric_type=total_value&period=day&since=${unix(d)}&until=${unix(next)}`, token));
      await upsertDaily(projectId, ig, d, { reach: v.reach ?? null, views: v.views ?? null, accounts_engaged: v.accounts_engaged ?? null, interactions: v.total_interactions ?? null, profile_views: v.profile_views ?? null });
    } catch (e) { note("account insights", e); break; }
  }

  // History: daily reach as far back as Instagram keeps it (~2 years), 30 days per request.
  if (opts.history) {
    for (let w = 0; w < 24; w++) {
      const until = new Date(Date.now() - (w * 30 + opts.backfillDays + 1) * 86_400_000);
      const since = new Date(until.getTime() - 30 * 86_400_000);
      await beat();
      const res = await safe(() => graph(`${encodeURIComponent(ig)}/insights?metric=reach&period=day&since=${Math.floor(since.getTime() / 1000)}&until=${Math.floor(until.getTime() / 1000)}`, token));
      const values = ((res?.data?.[0]?.values ?? []) as Obj[]);
      if (!values.length) break; // older than Instagram keeps
      for (const v of values) {
        const end = String(v.end_time ?? "").slice(0, 10);
        if (end) await upsertDaily(projectId, ig, dayOf(new Date(Date.parse(`${end}T00:00:00Z`) - 86_400_000)), { reach: num(v.value) });
      }
    }
  }

  // Posts, reels and carousels: the last 90 days on routine runs, every post ever in history mode
  // (likes / comments for all; insights for recent posts, and for older posts that have none yet).
  const cutoff = opts.history ? 0 : Date.now() - 90 * 86_400_000;
  const known = new Set((await query<{ post_id: string }>("SELECT post_id FROM cx_sa_posts WHERE project_id=$1 AND network='instagram' AND account_id=$2 AND metrics_at IS NOT NULL", [projectId, ig])).map((r) => r.post_id));
  let url: string | null = `${encodeURIComponent(ig)}/media?fields=${encodeURIComponent("id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count")}&limit=50`;
  let insightBudget = opts.history ? 150 : 40;
  for (let page = 0; url && page < (opts.history ? 40 : 4); page++) {
    await beat();
    const res: Obj | null = await safe(() => graph(url!, token));
    if (!res) { note("posts", "could not list media"); break; }
    let stop = false;
    for (const m of (res.data ?? []) as Obj[]) {
      const ts = Date.parse(String(m.timestamp ?? ""));
      if (Number.isFinite(ts) && ts < cutoff) { stop = true; break; }
      const kind = kindOf(m);
      const post: Obj = { id: String(m.id), kind, caption: String(m.caption ?? ""), media_url: httpsUrl(m.media_url), thumb_url: httpsUrl(m.thumbnail_url) ?? httpsUrl(m.media_url), permalink: httpsUrl(m.permalink), published_at: Number.isFinite(ts) ? new Date(ts).toISOString() : null, likes: num(m.like_count), comments: num(m.comments_count) };
      const recent = Number.isFinite(ts) && ts > Date.now() - 30 * 86_400_000;
      if (insightBudget > 0 && (recent || !known.has(post.id))) {
        insightBudget--;
        await beat();
        const v = await safe(async () => insightValues(await graph(`${encodeURIComponent(post.id)}/insights?metric=reach,views,saved,shares,total_interactions`, token)))
          ?? await safe(async () => insightValues(await graph(`${encodeURIComponent(post.id)}/insights?metric=reach,saved,shares,total_interactions`, token)));
        if (v) Object.assign(post, { reach: v.reach ?? null, views: v.views ?? null, saves: v.saved ?? null, shares: v.shares ?? null, interactions: v.total_interactions ?? null, metrics_at: new Date().toISOString() });
      }
      await upsertPost(projectId, ig, post);
    }
    url = !stop && res.paging?.next ? String(res.paging.next).replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "") : null;
  }

  // Stories live for 24 hours: capture each with its insights now.
  const st = await safe(() => graph(`${encodeURIComponent(ig)}/stories?fields=${encodeURIComponent("id,media_type,media_url,thumbnail_url,permalink,timestamp,caption")}`, token));
  for (const s of ((st?.data ?? []) as Obj[])) {
    await beat();
    const v = await safe(async () => insightValues(await graph(`${encodeURIComponent(String(s.id))}/insights?metric=reach,views,replies,shares,total_interactions,follows,profile_visits`, token)));
    const nav = await safe(async () => navigation(await graph(`${encodeURIComponent(String(s.id))}/insights?metric=navigation&breakdown=story_navigation_action_type`, token)));
    await upsertPost(projectId, ig, {
      id: String(s.id), kind: "story", caption: String(s.caption ?? ""), media_url: httpsUrl(s.media_url), thumb_url: httpsUrl(s.thumbnail_url) ?? httpsUrl(s.media_url), permalink: httpsUrl(s.permalink),
      published_at: s.timestamp ? new Date(String(s.timestamp)).toISOString() : null,
      reach: v?.reach ?? null, views: v?.views ?? null, replies: v?.replies ?? null, shares: v?.shares ?? null, interactions: v?.total_interactions ?? null, follows: v?.follows ?? null, profile_visits: v?.profile_visits ?? null,
      taps_forward: nav?.tapsForward ?? null, taps_back: nav?.tapsBack ?? null, exits: nav?.exits ?? null, metrics_at: v ? new Date().toISOString() : null,
    });
  }
  return errors;
}

/** One tracked competitor (More Social Profiles → Instagram) through Business Discovery. */
async function collectCompetitor(projectId: string, profile: { id: string; handle: string }) {
  const { fetchInstagramProfile } = await import("@/lib/cx/listening/instagram");
  const r = await fetchInstagramProfile(projectId, profile.handle);
  const account = r.externalId || profile.handle.replace(/^@/, "").toLowerCase();
  const username = profile.handle.replace(/^@/, "");
  await query(
    `INSERT INTO cx_sa_accounts(project_id,network,account_id,own,username,name,avatar,profile_id) VALUES($1,'instagram',$2,false,$3,$4,$5,$6)
     ON CONFLICT(project_id,network,account_id) DO UPDATE SET username=$3, name=$4, avatar=COALESCE(NULLIF($5,''),cx_sa_accounts.avatar), profile_id=$6`,
    [projectId, account, username, r.stats.name ?? username, r.avatar ?? "", profile.id],
  );
  await upsertDaily(projectId, account, dayOf(new Date()), { followers: r.stats.followers, following: r.stats.following, media_count: r.stats.mediaCount });
  for (const p of r.posts)
    await upsertPost(projectId, account, {
      id: p.externalId.replace(/^ig:/, ""), kind: p.media?.[0]?.type === "video" ? "reel" : "image", caption: p.body, media_url: p.media?.[0]?.url ?? null, thumb_url: p.media?.[0]?.preview ?? null,
      permalink: p.url, published_at: p.publishedAt, likes: p.engagement.likes ?? null, comments: p.engagement.comments ?? null,
    });
}

/**
 * Every own Instagram account of the brand is listed at once (so dashboards show them all while collecting).
 * - Routine pass (history false): the last month for new accounts, the last 2 days and recent posts otherwise.
 * - History pass (history true): every post and the longest reach history, only for accounts without it
 *   yet (or all when `force`), then marked with history_at.
 * Accounts are collected three at a time.
 */
export async function collectInstagram(projectId: string, opts: CollectOpts & { force?: boolean; competitors?: boolean } = {}) {
  const chans = await query<{ id: string; project_id: string; name: string; config: Obj | null; secret_enc: string | null }>(
    "SELECT id, project_id, name, config, secret_enc FROM cx_channels WHERE project_id=$1 AND kind='instagram' AND status<>'paused'",
    [projectId],
  );
  for (const ch of chans) {
    const ig = String(ch.config?.accountId ?? "");
    if (ig)
      await query(
        `INSERT INTO cx_sa_accounts(project_id,network,account_id,own,username,name,channel_id) VALUES($1,'instagram',$2,true,$3,$4,$5) ON CONFLICT(project_id,network,account_id) DO UPDATE SET own=true, channel_id=$5`,
        [projectId, ig, String(ch.config?.username ?? "").replace(/^@/, ""), ch.name ?? "", ch.id],
      );
  }
  const state = new Map((await query<{ account_id: string; history_at: string | null; seen: number }>(
    `SELECT a.account_id, a.history_at, (SELECT count(*)::int FROM cx_sa_daily d WHERE d.project_id=a.project_id AND d.network='instagram' AND d.account_id=a.account_id AND d.reach IS NOT NULL) seen
       FROM cx_sa_accounts a WHERE a.project_id=$1 AND a.network='instagram' AND a.own`, [projectId])).map((r) => [r.account_id, r]));
  const report: { account: string; ok: boolean; error?: string }[] = [];
  await pool(chans, 3, async (ch) => {
    const ig = String(ch.config?.accountId ?? "");
    if (!ig) return;
    const s = state.get(ig);
    if (opts.history && s?.history_at && !opts.force) return;
    try {
      const errors = await collectOwn(projectId, ch, { backfillDays: opts.history ? 2 : s?.seen ? 2 : 29, history: !!opts.history, beat: opts.beat });
      await query(
        `UPDATE cx_sa_accounts SET last_collected_at=now(), last_error=$3, history_at=CASE WHEN $4 THEN now() ELSE history_at END WHERE project_id=$1 AND network='instagram' AND account_id=$2`,
        [projectId, ig, errors.join("; ") || null, !!opts.history],
      );
      report.push({ account: ig, ok: true, error: errors.join("; ") || undefined });
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await query("UPDATE cx_sa_accounts SET last_error=$3, last_collected_at=now() WHERE project_id=$1 AND network='instagram' AND account_id=$2", [projectId, ig, msg]);
      report.push({ account: ig, ok: false, error: msg });
    }
  });
  if (opts.competitors !== false && !opts.history) {
    const comps = await query<{ id: string; handle: string }>("SELECT id, handle FROM cx_settings_social_profiles WHERE project_id=$1 AND network='instagram' AND active", [projectId]);
    for (const c of comps) {
      await opts.beat?.();
      try {
        await collectCompetitor(projectId, c);
        report.push({ account: c.handle, ok: true });
      } catch (e) {
        report.push({ account: c.handle, ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
      }
    }
  }
  return report;
}
