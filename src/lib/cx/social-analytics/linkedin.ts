import { query } from "@/lib/db";
import { pool, type CollectOpts } from "./collect";

/**
 * LinkedIn page analytics (Community Management API, rw_organization_admin) into cx_sa_*:
 * - daily: impressions, clicks, likes, comments, shares (organizationalEntityShareStatistics), page views by
 *   section (organizationPageStatistics), followers gained (organizationalEntityFollowerStatistics) and total
 *   followers (networkSizes);
 * - every post of the page with its own statistics.
 * LinkedIn keeps time-bound statistics for 12 months: the first collection fetches all of that (30 days per
 * request) and every post; later runs refresh the last few days and the latest posts.
 */
type Obj = Record<string, any>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const enc = encodeURIComponent;
/** Rest.li time intervals, daily, for [start, end). */
export const intervals = (start: number, end: number) => `timeIntervals=(timeRange:(start:${start},end:${end}),timeGranularityType:DAY)`;

/** Page views by section from one day's organizationPageStatistics element (pure). */
export function pageViews(el: Obj): Record<string, number> {
  const v = (el?.totalPageStatistics?.views ?? {}) as Obj;
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) {
    const views = num((x as Obj)?.pageViews);
    if (views != null) out[k] = views;
    const uniq = num((x as Obj)?.uniquePageViews);
    if (uniq != null) out[`${k}.unique`] = uniq;
  }
  return out;
}

/** A LinkedIn post's content type (pure). */
export function liKind(p: Obj): string {
  const c = (p?.content ?? {}) as Obj;
  if (c.multiImage) return "carousel";
  if (c.article) return "article";
  if (c.poll) return "poll";
  const media = String(c.media?.id ?? "");
  if (/urn:li:video:/.test(media)) return "video";
  if (/urn:li:image:/.test(media)) return "image";
  if (/urn:li:document:/.test(media)) return "document";
  return "text";
}

async function upsertDaily(projectId: string, org: string, day: string, v: Obj) {
  const cols = ["followers", "followers_gained", "impressions", "reach", "clicks", "likes", "comments", "shares", "interactions", "views"] as const;
  await query(
    `INSERT INTO cx_sa_daily(project_id,network,account_id,day,${cols.join(",")},extra) VALUES($1,'linkedin',$2,$3,${cols.map((_, i) => `$${i + 4}`).join(",")},$${cols.length + 4}::jsonb)
     ON CONFLICT(project_id,network,account_id,day) DO UPDATE SET ${cols.map((c) => `${c}=COALESCE(excluded.${c},cx_sa_daily.${c})`).join(", ")},
       extra=CASE WHEN excluded.extra IS NULL THEN cx_sa_daily.extra ELSE COALESCE(cx_sa_daily.extra,'{}'::jsonb) || excluded.extra END`,
    [projectId, org, day, ...cols.map((c) => (v[c] === undefined ? null : v[c])), v.extra ? JSON.stringify(v.extra) : null],
  );
}

/**
 * Routine pass: the last 30 days for new pages, the last 3 days otherwise, and the latest 50 posts. History pass:
 * 12 months and every post, only for pages without it yet (or all when `force`). Three pages at a time.
 */
export async function collectLinkedIn(projectId: string, opts: CollectOpts & { force?: boolean } = {}) {
  const beat = opts.beat ?? (async () => {});
  const { li, tokenFor, organizationLogo } = await import("@/lib/cx/inbox/linkedin");
  const { parseLittleText } = await import("@/lib/cx/inbox/linkedin-text");
  const chans = await query<{ id: string; project_id: string; name: string; config: Obj; secret_enc: string | null }>(
    "SELECT id, project_id, name, config, secret_enc FROM cx_channels WHERE project_id=$1 AND kind='linkedin' AND status<>'paused'",
    [projectId],
  );
  const report: { account: string; ok: boolean; error?: string }[] = [];
  // Every connected page is listed at once, so dashboards show them all while collecting.
  for (const ch of chans) {
    const org = String(ch.config?.accountId ?? "");
    if (/urn:li:organization:\d+/.test(org))
      await query("INSERT INTO cx_sa_accounts(project_id,network,account_id,own,name,channel_id) VALUES($1,'linkedin',$2,true,$3,$4) ON CONFLICT(project_id,network,account_id) DO UPDATE SET own=true, channel_id=$4", [projectId, org, ch.name ?? "", ch.id]);
  }
  const done = new Set((await query<{ account_id: string }>("SELECT account_id FROM cx_sa_accounts WHERE project_id=$1 AND network='linkedin' AND history_at IS NOT NULL", [projectId])).map((r) => r.account_id));
  await pool(chans, 3, async (ch) => {
    const org = String(ch.config?.accountId ?? "");
    const id = /urn:li:organization:(\d+)/.exec(org)?.[1];
    if (!id) return;
    if (opts.history && done.has(org) && !opts.force) return;
    const errors: string[] = [];
    const note = (what: string, e: unknown) => { if (errors.length < 3) errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); };
    try {
      const token = await tokenFor(ch);
      if (!token) throw new Error("This LinkedIn channel has no access token.");
      const [seen] = await query<{ n: number }>("SELECT count(*)::int n FROM cx_sa_daily WHERE project_id=$1 AND network='linkedin' AND account_id=$2 AND impressions IS NOT NULL", [projectId, org]);
      const history = !!opts.history;
      // Name and logo.
      const o = await li(`organizations/${id}`, token).then((r) => r.json).catch(() => ({} as Obj));
      const logo = await organizationLogo(org, token).catch(() => null);
      await query(
        `INSERT INTO cx_sa_accounts(project_id,network,account_id,own,username,name,avatar,channel_id) VALUES($1,'linkedin',$2,true,$3,$4,$5,$6)
         ON CONFLICT(project_id,network,account_id) DO UPDATE SET own=true, username=$3, name=$4, avatar=COALESCE(NULLIF($5,''),cx_sa_accounts.avatar), channel_id=$6`,
        [projectId, org, String(o.vanityName ?? ""), String(o.localizedName ?? ch.name ?? ""), logo ?? "", ch.id],
      );
      // Total followers today.
      try {
        const ns = (await li(`networkSizes/${enc(org)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, token)).json;
        await upsertDaily(projectId, org, dayOf(Date.now()), { followers: num(ns.firstDegreeSize) });
      } catch (e) { note("followers", e); }

      // Daily statistics: 12 months in history mode (30-day windows), else the last 3 days.
      const DAY = 86_400_000;
      const todayStart = Date.parse(`${dayOf(Date.now())}T00:00:00Z`);
      const windows: [number, number][] = [];
      if (history) for (let w = 0; w < 12; w++) windows.push([todayStart - (w + 1) * 30 * DAY, todayStart - w * 30 * DAY]);
      else windows.push([todayStart - (seen?.n ? 3 : 30) * DAY, todayStart]);
      for (const [start, end] of windows) {
        const ti = intervals(start, end);
        await beat();
        try {
          const share = (await li(`organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc(org)}&${ti}`, token)).json;
          for (const el of (share.elements ?? []) as Obj[]) {
            const t = el.totalShareStatistics ?? {};
            await upsertDaily(projectId, org, dayOf(Number(el.timeRange?.start)), {
              impressions: num(t.impressionCount), reach: num(t.uniqueImpressionsCount), clicks: num(t.clickCount), likes: num(t.likeCount), comments: num(t.commentCount), shares: num(t.shareCount),
              interactions: [t.likeCount, t.commentCount, t.shareCount, t.clickCount].reduce((a: number, v: unknown) => a + (num(v) ?? 0), 0),
            });
          }
        } catch (e) { note("share statistics", e); }
        try {
          const pages = (await li(`organizationPageStatistics?q=organization&organization=${enc(org)}&${ti}`, token)).json;
          for (const el of (pages.elements ?? []) as Obj[]) {
            const pv = pageViews(el);
            await upsertDaily(projectId, org, dayOf(Number(el.timeRange?.start)), { views: pv.allPageViews ?? null, extra: pv });
          }
        } catch (e) { note("page statistics", e); }
        try {
          const fol = (await li(`organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${enc(org)}&${ti}`, token)).json;
          for (const el of (fol.elements ?? []) as Obj[]) {
            const g = el.followerGains ?? {};
            await upsertDaily(projectId, org, dayOf(Number(el.timeRange?.start)), { followers_gained: (num(g.organicFollowerGain) ?? 0) + (num(g.paidFollowerGain) ?? 0) });
          }
        } catch (e) { note("follower statistics", e); }
      }

      // Posts: every post in history mode, else the latest 50; then their statistics, 20 per request.
      const posts: Obj[] = [];
      for (let start = 0; start < (history ? 2000 : 50); start += 50) {
        await beat();
        try {
          const els = ((await li(`posts?q=author&author=${enc(org)}&count=50&start=${start}&sortBy=LAST_MODIFIED`, token)).json.elements ?? []) as Obj[];
          posts.push(...els);
          if (els.length < 50) break;
        } catch (e) { note("posts", e); break; }
      }
      for (const p of posts) {
        const urn = String(p.id ?? "");
        if (!urn) continue;
        const text = parseLittleText(String(p.commentary ?? "")).text;
        await query(
          `INSERT INTO cx_sa_posts(project_id,network,account_id,post_id,kind,caption,permalink,published_at) VALUES($1,'linkedin',$2,$3,$4,$5,$6,$7)
           ON CONFLICT(project_id,network,post_id) DO UPDATE SET kind=excluded.kind, caption=excluded.caption, permalink=excluded.permalink, published_at=COALESCE(excluded.published_at,cx_sa_posts.published_at)`,
          [projectId, org, urn, liKind(p), text.slice(0, 4000), `https://www.linkedin.com/feed/update/${urn}/`, num(p.publishedAt ?? p.createdAt) ? new Date(Number(p.publishedAt ?? p.createdAt)).toISOString() : null],
        );
      }
      const urns = posts.map((p) => String(p.id ?? "")).filter(Boolean);
      for (let i = 0; i < urns.length; i += 20) {
        const batch = urns.slice(i, i + 20);
        await beat();
        const ugc = batch.filter((u) => u.startsWith("urn:li:ugcPost:"));
        const share = batch.filter((u) => u.startsWith("urn:li:share:"));
        const parts = [ugc.length ? `ugcPosts=List(${ugc.map(enc).join(",")})` : "", share.length ? `shares=List(${share.map(enc).join(",")})` : ""].filter(Boolean);
        for (const part of parts) {
          try {
            const res = (await li(`organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc(org)}&${part}`, token)).json;
            for (const el of (res.elements ?? []) as Obj[]) {
              const urn = String(el.ugcPost ?? el.share ?? "");
              const t = el.totalShareStatistics ?? {};
              if (!urn) continue;
              await query(
                `UPDATE cx_sa_posts SET likes=$3, comments=$4, shares=$5, clicks=$6, impressions=$7, reach=$8, metrics_at=now() WHERE project_id=$1 AND network='linkedin' AND post_id=$2`,
                [projectId, urn, num(t.likeCount), num(t.commentCount), num(t.shareCount), num(t.clickCount), num(t.impressionCount), num(t.uniqueImpressionsCount)],
              );
            }
          } catch (e) { note("post statistics", e); }
        }
      }
      await query("UPDATE cx_sa_accounts SET last_collected_at=now(), last_error=$3, history_at=CASE WHEN $4 THEN now() ELSE history_at END WHERE project_id=$1 AND network='linkedin' AND account_id=$2", [projectId, org, errors.join("; ") || null, history]);
      report.push({ account: org, ok: true, error: errors.join("; ") || undefined });
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await query(
        `INSERT INTO cx_sa_accounts(project_id,network,account_id,own,name,channel_id,last_error,last_collected_at) VALUES($1,'linkedin',$2,true,$3,$4,$5,now())
         ON CONFLICT(project_id,network,account_id) DO UPDATE SET last_error=$5, last_collected_at=now()`,
        [projectId, org, ch.name ?? "", ch.id, msg],
      );
      report.push({ account: org, ok: false, error: msg });
    }
  });
  return report;
}
