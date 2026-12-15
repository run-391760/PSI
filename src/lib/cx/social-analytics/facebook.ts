import { query } from "@/lib/db";
import { graph, metaToken } from "@/lib/cx/inbox/social";
import { pool, type CollectOpts } from "./collect";
import { saAccount, saDaily, saFinish, saPost } from "./store";

/**
 * Facebook Page analytics into cx_sa_* (job "cx.social.collect"), with the connected Page's token
 * (pages_read_engagement + read_insights):
 * - daily: views (page_media_view), unique viewers (page_total_media_view_unique), post engagements,
 *   follows / unfollows and video views; Meta retired page_impressions* and page_fans in 2025, so these are
 *   the current names. Each metric is asked for on its own, so one Meta retires doesn't stop the others;
 * - total followers (followers_count) once a day;
 * - posts with reactions, comments and shares, and their views / unique viewers (post_media_view,
 *   post_total_media_view_unique).
 * Meta keeps two years of insights and returns at most 90 days per request.
 */
type Obj = Record<string, any>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;
/** Daily Page metrics → where they go. */
export const FB_DAILY: [metric: string, col: string][] = [
  ["page_media_view", "views"],
  ["page_total_media_view_unique", "reach"],
  ["page_post_engagements", "interactions"],
  ["page_daily_follows_unique", "followers_gained"],
  ["page_daily_unfollows_unique", "extra.unfollows"],
  ["page_video_views", "extra.videoViews"],
];

/** A Facebook post's content type (pure). */
export function fbKind(p: Obj): string {
  const t = String(p?.attachments?.data?.[0]?.media_type ?? "").toLowerCase();
  if (t === "photo") return "image";
  if (t === "album") return "carousel";
  if (t === "video" || /video/.test(String(p?.status_type ?? ""))) return "video";
  if (t === "link") return "article";
  return "text";
}
/** Values of one daily metric: end_time is the end of the day measured, so each belongs to the day before (pure). */
export function fbValues(json: Obj): { day: string; value: number }[] {
  const vals = (json?.data?.[0]?.values ?? []) as Obj[];
  return vals.flatMap((v) => {
    const end = Date.parse(String(v.end_time ?? ""));
    const value = num(v.value);
    return Number.isFinite(end) && value != null ? [{ day: dayOf(end - DAY), value }] : [];
  });
}

async function collectPage(projectId: string, ch: { id: string; project_id: string; name: string; config: Obj | null; secret_enc: string | null }, opts: CollectOpts) {
  const beat = opts.beat ?? (async () => {});
  const page = String(ch.config?.accountId ?? "");
  const token = await metaToken(ch, "facebook");
  if (!page || !token) throw new Error("This Facebook Page has no access token.");
  const errors: string[] = [];
  const note = (what: string, e: unknown) => { if (errors.length < 3) errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); };

  const prof = await graph(`${encodeURIComponent(page)}?fields=name,username,followers_count,fan_count,picture.type(large){url}`, token);
  await saAccount(projectId, "facebook", page, { name: String(prof.name ?? ch.name ?? ""), username: String(prof.username ?? ""), avatar: prof.picture?.data?.url ?? null, channelId: ch.id });
  await saDaily(projectId, "facebook", page, dayOf(Date.now()), { followers: num(prof.followers_count) ?? num(prof.fan_count) });

  // Daily insights: two years in history mode (90 days per request), else the last month (new) or 3 days.
  const [seen] = await query<{ n: number }>("SELECT count(*)::int n FROM cx_sa_daily WHERE project_id=$1 AND network='facebook' AND account_id=$2 AND views IS NOT NULL", [projectId, page]);
  const today = Date.parse(`${dayOf(Date.now())}T00:00:00Z`);
  const windows: [number, number][] = opts.history
    ? Array.from({ length: 8 }, (_, w) => [today - (w + 1) * 90 * DAY, today - w * 90 * DAY] as [number, number])
    : [[today - (seen?.n ? 3 : 30) * DAY, today]];
  for (const [since, until] of windows) {
    for (const [metric, col] of FB_DAILY) {
      await beat();
      try {
        const res = await graph(`${encodeURIComponent(page)}/insights?metric=${metric}&period=day&since=${Math.floor(since / 1000)}&until=${Math.floor(until / 1000)}`, token);
        for (const { day, value } of fbValues(res))
          await saDaily(projectId, "facebook", page, day, col.startsWith("extra.") ? { extra: { [col.slice(6)]: value } } : { [col]: value });
      } catch (e) { note(metric, e); }
    }
  }

  // Posts: the last 90 days (routine) or every post (history), insights for recent ones and those without.
  const cutoff = opts.history ? 0 : Date.now() - 90 * DAY;
  const known = new Set((await query<{ post_id: string }>("SELECT post_id FROM cx_sa_posts WHERE project_id=$1 AND network='facebook' AND account_id=$2 AND metrics_at IS NOT NULL", [projectId, page])).map((r) => r.post_id));
  let url: string | null = `${encodeURIComponent(page)}/posts?fields=${encodeURIComponent("id,message,created_time,permalink_url,full_picture,status_type,attachments{media_type},shares,reactions.limit(0).summary(total_count),comments.limit(0).summary(total_count)")}&limit=50`;
  let budget = opts.history ? 150 : 40;
  for (let pg = 0; url && pg < (opts.history ? 40 : 4); pg++) {
    await beat();
    let res: Obj;
    try { res = await graph(url, token); } catch (e) { note("posts", e); break; }
    let stop = false;
    for (const p of (res.data ?? []) as Obj[]) {
      const ts = Date.parse(String(p.created_time ?? ""));
      if (Number.isFinite(ts) && ts < cutoff) { stop = true; break; }
      const post = {
        id: String(p.id), kind: fbKind(p), caption: String(p.message ?? ""), media_url: p.full_picture ?? null, thumb_url: p.full_picture ?? null, permalink: p.permalink_url ?? null,
        published_at: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
        likes: num(p.reactions?.summary?.total_count), comments: num(p.comments?.summary?.total_count), shares: num(p.shares?.count) ?? 0,
      } as Parameters<typeof saPost>[3];
      const recent = Number.isFinite(ts) && ts > Date.now() - 30 * DAY;
      if (budget > 0 && (recent || !known.has(post.id))) {
        budget--;
        await beat();
        for (const [metric, key] of [["post_media_view", "views"], ["post_total_media_view_unique", "reach"]] as const) {
          try {
            const v = num((await graph(`${encodeURIComponent(post.id)}/insights?metric=${metric}`, token)).data?.[0]?.values?.[0]?.value);
            if (v != null) { post[key] = v; post.metrics_at = new Date().toISOString(); }
          } catch (e) { note(metric, e); }
        }
      }
      await saPost(projectId, "facebook", page, post);
    }
    url = !stop && res.paging?.next ? String(res.paging.next).replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "") : null;
  }
  return errors;
}

/** Every connected Facebook Page of the brand (three at a time); history pass only for Pages without it (or all when forced). */
export async function collectFacebook(projectId: string, opts: CollectOpts & { force?: boolean } = {}) {
  const chans = await query<{ id: string; project_id: string; name: string; config: Obj | null; secret_enc: string | null }>(
    "SELECT id, project_id, name, config, secret_enc FROM cx_channels WHERE project_id=$1 AND kind='facebook' AND status<>'paused'", [projectId]);
  for (const ch of chans) if (ch.config?.accountId) await saAccount(projectId, "facebook", String(ch.config.accountId), { name: ch.name, channelId: ch.id });
  const done = new Set((await query<{ account_id: string }>("SELECT account_id FROM cx_sa_accounts WHERE project_id=$1 AND network='facebook' AND history_at IS NOT NULL", [projectId])).map((r) => r.account_id));
  const report: { account: string; ok: boolean; error?: string }[] = [];
  await pool(chans, 3, async (ch) => {
    const page = String(ch.config?.accountId ?? "");
    if (!page || (opts.history && done.has(page) && !opts.force)) return;
    try {
      const errors = await collectPage(projectId, ch, opts);
      await saFinish(projectId, "facebook", page, errors, !!opts.history);
      report.push({ account: page, ok: true, error: errors.join("; ") || undefined });
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await query("UPDATE cx_sa_accounts SET last_error=$3, last_collected_at=now() WHERE project_id=$1 AND network='facebook' AND account_id=$2", [projectId, page, msg]);
      report.push({ account: page, ok: false, error: msg });
    }
  });
  return report;
}
