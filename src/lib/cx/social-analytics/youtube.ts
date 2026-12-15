import { query } from "@/lib/db";
import { pool, type CollectOpts } from "./collect";
import { saAccount, saDaily, saFinish, saPost } from "./store";

/**
 * YouTube channel analytics into cx_sa_* (job "cx.social.collect"):
 * - with the YouTube Data API (YOUTUBE_API_KEY, else the brand's "Connect with Google" token): subscribers,
 *   total views and video count once a day, and every upload with its views, likes and comments;
 * - with "Connect with Google" (yt-analytics.readonly, the channel's owner): daily views, watch time, likes,
 *   comments, shares and subscribers gained / lost from the YouTube Analytics API, for the channel that was
 *   connected. YouTube keeps the whole history; its newest days arrive a few days late.
 * Channels: the YouTube profiles of Omni-Channel Setup, the Publishing YouTube account and the Google connection.
 */
type Obj = Record<string, any>;
const API = "https://www.googleapis.com/youtube/v3";
const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const DAY = 86_400_000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** ISO 8601 duration (PT1H2M3S) → seconds (pure). */
export function seconds(iso: unknown): number | null {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso ?? ""));
  return m ? (Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)) : null;
}
/** A video's kind: YouTube Shorts are up to 3 minutes; the API has no Shorts flag, so this goes by length (pure). */
export const ytKind = (durationSec: number | null) => (durationSec != null && durationSec > 0 && durationSec <= 180 ? "short" : "video");

/** Analytics API rows (columnHeaders + rows) → objects keyed by column name (pure). */
export function analyticsRows(res: Obj): Record<string, string | number>[] {
  const cols = ((res?.columnHeaders ?? []) as Obj[]).map((c) => String(c.name));
  return ((res?.rows ?? []) as unknown[][]).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] as string | number])));
}

async function getJson(url: string, auth: { key?: string; token?: string }): Promise<Obj> {
  const u = auth.key ? `${url}${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(auth.key)}` : url;
  const res = await fetch(u, { headers: auth.token && !auth.key ? { authorization: `Bearer ${auth.token}` } : {}, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  const j = (await res.json().catch(() => ({}))) as Obj;
  if (!res.ok) throw new Error(String(j?.error?.message ?? `HTTP ${res.status}`));
  return j;
}

/** The brand's YouTube channel ids (or @handles) from every place one can be connected. */
async function channelsOf(projectId: string) {
  const rows = await query<{ id: string; name: string; channel_id: string | null }>(
    `SELECT config->>'accountId' AS id, name, id AS channel_id FROM cx_channels WHERE project_id=$1 AND kind='youtube' AND status<>'paused' AND COALESCE(config->>'accountId','')<>''
     UNION SELECT external_id, label, NULL FROM cx_pub_accounts WHERE project_id=$1 AND kind='youtube' AND COALESCE(external_id,'')<>''
     UNION SELECT account_id, account_name, NULL FROM cx_google_links WHERE project_id=$1 AND purpose='youtube' AND account_id<>''`,
    [projectId],
  ).catch(() => [] as { id: string; name: string; channel_id: string | null }[]);
  const seen = new Map<string, { id: string; name: string; channel_id: string | null }>();
  for (const r of rows) if (!seen.has(r.id) || r.channel_id) seen.set(r.id, r);
  return [...seen.values()];
}

async function collectChannel(projectId: string, c: { id: string; name: string; channel_id: string | null }, opts: CollectOpts, auth: { key?: string; token?: string }, analyticsToken: string | null, linkedChannel: string) {
  const beat = opts.beat ?? (async () => {});
  const errors: string[] = [];
  const note = (what: string, e: unknown) => { if (errors.length < 3) errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 220)); };
  const isHandle = c.id.startsWith("@");
  const ch = ((await getJson(`${API}/channels?part=snippet,statistics,contentDetails&${isHandle ? "forHandle" : "id"}=${encodeURIComponent(c.id)}`, auth)).items ?? [])[0] as Obj | undefined;
  if (!ch) throw new Error("YouTube didn't find this channel. Check the channel ID or @handle.");
  const id = String(ch.id);
  // A handle becomes the channel id (one account row per channel).
  if (isHandle && id !== c.id) await query("DELETE FROM cx_sa_accounts WHERE project_id=$1 AND network='youtube' AND account_id=$2", [projectId, c.id]);
  const st = (ch.statistics ?? {}) as Obj;
  await saAccount(projectId, "youtube", id, { name: String(ch.snippet?.title ?? c.name ?? ""), username: String(ch.snippet?.customUrl ?? "").replace(/^@/, ""), avatar: ch.snippet?.thumbnails?.default?.url ?? null, channelId: c.channel_id });
  await saDaily(projectId, "youtube", id, dayOf(Date.now()), {
    followers: st.hiddenSubscriberCount ? null : num(st.subscriberCount), media_count: num(st.videoCount), extra: num(st.viewCount) != null ? { totalViews: num(st.viewCount)! } : null,
  });

  // Daily analytics for the connected channel: views, watch time, likes, comments, shares, subscribers.
  if (analyticsToken && linkedChannel === id) {
    await beat();
    const end = dayOf(Date.now());
    const start = opts.history ? String(ch.snippet?.publishedAt ?? "2010-01-01").slice(0, 10) : dayOf(Date.now() - 35 * DAY);
    try {
      const q = new URLSearchParams({ ids: "channel==MINE", startDate: start, endDate: end, dimensions: "day", sort: "day", metrics: "views,estimatedMinutesWatched,likes,comments,shares,subscribersGained,subscribersLost" });
      for (const r of analyticsRows(await getJson(`https://youtubeanalytics.googleapis.com/v2/reports?${q}`, { token: analyticsToken }))) {
        await saDaily(projectId, "youtube", id, String(r.day), {
          views: num(r.views), likes: num(r.likes), comments: num(r.comments), shares: num(r.shares), followers_gained: num(r.subscribersGained),
          extra: { watchMinutes: num(r.estimatedMinutesWatched) ?? 0, subscribersLost: num(r.subscribersLost) ?? 0 },
        });
      }
    } catch (e) {
      note("YouTube Analytics", /insufficient|scope|permission|forbidden/i.test(String((e as Error)?.message)) ? new Error("Reconnect YouTube with Google (Omni-Channel Setup) to allow YouTube Analytics: daily views, watch time and subscribers.") : e);
    }
  }

  // Uploads: the latest 50 (routine) or every video (history), with their views, likes and comments.
  const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
  let page = "";
  for (let i = 0; uploads && i < (opts.history ? 60 : 1); i++) {
    await beat();
    let pl: Obj;
    try { pl = await getJson(`${API}/playlistItems?part=contentDetails&maxResults=50&playlistId=${uploads}${page ? `&pageToken=${page}` : ""}`, auth); } catch (e) { note("videos", e); break; }
    const ids = ((pl.items ?? []) as Obj[]).map((x) => x.contentDetails?.videoId).filter(Boolean);
    if (ids.length) {
      try {
        const v = await getJson(`${API}/videos?part=snippet,statistics,contentDetails&id=${ids.join(",")}`, auth);
        for (const x of (v.items ?? []) as Obj[]) {
          const s = (x.statistics ?? {}) as Obj;
          await saPost(projectId, "youtube", id, {
            id: String(x.id), kind: ytKind(seconds(x.contentDetails?.duration)), caption: String(x.snippet?.title ?? ""),
            thumb_url: x.snippet?.thumbnails?.medium?.url ?? x.snippet?.thumbnails?.default?.url ?? null, media_url: null,
            permalink: `https://www.youtube.com/watch?v=${x.id}`, published_at: x.snippet?.publishedAt ?? null,
            views: num(s.viewCount), likes: num(s.likeCount), comments: num(s.commentCount), metrics_at: new Date().toISOString(),
          });
        }
      } catch (e) { note("video statistics", e); }
    }
    page = String(pl.nextPageToken ?? "");
    if (!page) break;
  }
  return { id, errors };
}

/** Every YouTube channel of the brand (three at a time). */
export async function collectYouTube(projectId: string, opts: CollectOpts & { force?: boolean } = {}) {
  const chans = await channelsOf(projectId);
  const report: { account: string; ok: boolean; error?: string }[] = [];
  if (!chans.length) return report;
  const { brandGoogleToken } = await import("@/lib/cx/google/connect");
  const [link] = await query<{ account_id: string; scopes: string }>("SELECT account_id, scopes FROM cx_google_links WHERE project_id=$1 AND purpose='youtube'", [projectId]).catch(() => []);
  const token = link ? await brandGoogleToken(projectId, "youtube").catch(() => null) : null;
  const key = process.env.YOUTUBE_API_KEY?.trim() || undefined;
  const analytics = token && /yt-analytics\.readonly/.test(link?.scopes ?? "") ? token : null;
  for (const c of chans) if (!c.id.startsWith("@")) await saAccount(projectId, "youtube", c.id, { name: c.name, channelId: c.channel_id });
  const done = new Set((await query<{ account_id: string }>("SELECT account_id FROM cx_sa_accounts WHERE project_id=$1 AND network='youtube' AND history_at IS NOT NULL", [projectId])).map((r) => r.account_id));
  await pool(chans, 3, async (c) => {
    if (opts.history && done.has(c.id) && !opts.force) return;
    if (!key && !token) {
      await query("UPDATE cx_sa_accounts SET last_error=$3, last_collected_at=now() WHERE project_id=$1 AND network='youtube' AND account_id=$2", [projectId, c.id, "Connect the channel with Google (Omni-Channel Setup → YouTube) or set YOUTUBE_API_KEY on the server."]);
      report.push({ account: c.id, ok: false, error: "no YouTube access" });
      return;
    }
    try {
      const { id, errors } = await collectChannel(projectId, c, opts, { key, token: token ?? undefined }, analytics, link?.account_id ?? "");
      if (link && !analytics && link.account_id === id && errors.length < 3) errors.push("Reconnect YouTube with Google (Omni-Channel Setup) to allow YouTube Analytics: daily views, watch time and subscribers.");
      await saFinish(projectId, "youtube", id, errors, !!opts.history);
      report.push({ account: id, ok: true, error: errors.join("; ") || undefined });
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await query("UPDATE cx_sa_accounts SET last_error=$3, last_collected_at=now() WHERE project_id=$1 AND network='youtube' AND account_id=$2", [projectId, c.id, msg]);
      report.push({ account: c.id, ok: false, error: msg });
    }
  });
  return report;
}
