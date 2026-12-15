import type { RawMention } from "./connectors";

type J = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());
const httpsUrl = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v : null);
const iso = (v: unknown) => { const t = Date.parse(String(v ?? "")); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const eng = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => { const n = Number(v); return v == null || v === "" || !Number.isFinite(n) ? [] : [[k, n]]; }));

/** Account stats for competitor / page analysis (Instagram Business Discovery). */
export type ProfileStats = {
  name: string | null; followers: number | null; following: number | null; mediaCount: number | null; biography: string | null; website: string | null;
  /** Over the recent posts read (up to 25). */
  sample: number; avgLikes: number | null; avgComments: number | null; engagementRate: number | null; postsPerWeek: number | null;
  lastPostAt: string | null; topPost: { url: string | null; likes: number; comments: number; caption: string } | null; at: string;
};

/**
 * Instagram Business Discovery (another Business / Creator account, read "as" the brand's own IG account) →
 * the account's recent posts as mentions plus its stats. Pure; fixture-tested.
 */
export function mapInstagramBusinessDiscovery(json: J, now = Date.now()): { posts: RawMention[]; stats: ProfileStats; avatar: string | null; externalId: string } {
  const bd = (json?.business_discovery ?? {}) as J;
  const username = str(bd.username);
  const followers = typeof bd.followers_count === "number" ? bd.followers_count : null;
  const media = ((bd.media?.data ?? []) as J[]).filter((m) => str(m.id));
  const posts: RawMention[] = media.map((m) => {
    const video = ["VIDEO", "REELS"].includes(String(m.media_type ?? "").toUpperCase());
    const img = httpsUrl(m.media_url) ?? httpsUrl(m.thumbnail_url);
    return {
      source: "instagram" as const,
      externalId: `ig:${str(m.id)}`,
      url: httpsUrl(m.permalink),
      author: username ? `@${username}` : "Instagram",
      authorHandle: username ? `@${username}` : null,
      authorFollowers: followers,
      title: "",
      body: str(m.caption),
      language: null,
      country: null,
      publishedAt: iso(m.timestamp),
      engagement: eng({ likes: m.like_count, comments: m.comments_count }),
      media: img ? [{ type: video ? ("video" as const) : ("image" as const), url: httpsUrl(m.media_url) ?? img, preview: httpsUrl(m.thumbnail_url) ?? img, alt: null }] : [],
    };
  });
  const likes = media.map((m) => Number(m.like_count)).filter((n) => Number.isFinite(n));
  const comments = media.map((m) => Number(m.comments_count)).filter((n) => Number.isFinite(n));
  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
  const avgLikes = avg(likes), avgComments = avg(comments);
  const times = media.map((m) => Date.parse(String(m.timestamp ?? ""))).filter((t) => Number.isFinite(t)).sort((a, b) => b - a);
  const spanWeeks = times.length > 1 ? Math.max(1 / 7, (times[0] - times[times.length - 1]) / (7 * 86_400_000)) : null;
  const top = media
    .map((m) => ({ m, score: (Number(m.like_count) || 0) + (Number(m.comments_count) || 0) }))
    .sort((a, b) => b.score - a.score)[0];
  return {
    posts,
    avatar: httpsUrl(bd.profile_picture_url),
    externalId: str(bd.id),
    stats: {
      name: str(bd.name) || null, followers, following: typeof bd.follows_count === "number" ? bd.follows_count : null,
      mediaCount: typeof bd.media_count === "number" ? bd.media_count : null, biography: str(bd.biography) || null, website: httpsUrl(bd.website),
      sample: media.length, avgLikes, avgComments,
      engagementRate: followers && (avgLikes != null || avgComments != null) ? Math.round((((avgLikes ?? 0) + (avgComments ?? 0)) / followers) * 10000) / 100 : null,
      postsPerWeek: spanWeeks && times.length > 1 ? Math.round(((times.length - 1) / spanWeeks) * 10) / 10 : null,
      lastPostAt: times.length ? new Date(times[0]).toISOString() : null,
      topPost: top ? { url: httpsUrl(top.m.permalink), likes: Number(top.m.like_count) || 0, comments: Number(top.m.comments_count) || 0, caption: str(top.m.caption).slice(0, 160) } : null,
      at: new Date(now).toISOString(),
    },
  };
}

