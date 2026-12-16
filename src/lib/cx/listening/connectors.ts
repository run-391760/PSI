import { XMLParser } from "fast-xml-parser";
import { fetchFollow } from "@/lib/crawler";
import type { LiveReview } from "@/lib/local/dfs-map";
import { booleanQuery, hashtagsFor, parseAppId, simpleQueries, type ListenSource } from "./sources";
import { engineQueries, hashtagsOf, newsEditions, plainQueries, type TopicSpec, newsEditionList, newsQueries } from "./topic-query";

/**
 * Listening connectors: pure mappers (API response → RawMention, fixture-tested) and fetchers.
 * Free: Google News RSS, Hacker News Algolia, Mastodon hashtag timelines, Apple customer reviews RSS.
 * Keyed: Reddit (REDDIT_CLIENT_ID/SECRET), YouTube (YOUTUBE_API_KEY), Bluesky (BLUESKY_HANDLE/APP_PASSWORD).
 * Paid: Google reviews (DataForSEO, through the SEO Local reviews fetcher, loaded lazily).
 * No static database or AI imports here.
 */
export type RawMention = {
  source: ListenSource;
  externalId: string;
  url: string | null;
  author: string;
  authorHandle: string | null;
  authorFollowers: number | null;
  /** true/false when the source reports verification (Mastodon verified links, Bluesky verification); absent when unknown. */
  authorVerified?: boolean | null;
  title: string;
  body: string;
  language: string | null;
  country: string | null;
  publishedAt: string | null;
  engagement: Record<string, number>;
  /** Images/videos attached to the post (UGC board). */
  media?: MediaItem[];
  /**
   * The mention comes from a place that is about the brand by definition — its own subreddit, say — so
   * it is kept even when the text never spells the brand's name out. Without this, strict keyword
   * matching throws away most of a brand's own community: a post titled "Embarrassing moment" in
   * r/paruluniversity contains no keyword at all.
   */
  trusted?: boolean;
};
export type MediaItem = { type: "image" | "video"; url: string; preview: string | null; alt: string | null };

/**
 * A fetch that failed part-way but had already collected something. The mentions travel with the
 * error so the caller can store them AND report the failure: for a paid source, throwing the batch
 * away means the brand pays again next run for results it has already bought.
 */
export class PartialFetchError extends Error {
  readonly mentions: RawMention[];
  /** The run stopped on purpose (budget, time limit, a result still being collected) and continues next fetch. */
  readonly resumable: boolean;
  constructor(message: string, mentions: RawMention[], resumable = false) {
    super(message);
    this.name = "PartialFetchError";
    this.mentions = mentions;
    this.resumable = resumable;
  }
}

type J = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const iso = (v: unknown) => {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v * 1000) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const httpsUrl = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v : null);
/** Mastodon media_attachments → media. */
export function mastodonMedia(list: J[] | undefined): MediaItem[] {
  return (Array.isArray(list) ? list : []).flatMap((m) => {
    const url = httpsUrl(m.url) ?? httpsUrl(m.remote_url);
    if (!url || !["image", "video", "gifv"].includes(str(m.type))) return [];
    return [{ type: m.type === "image" ? ("image" as const) : ("video" as const), url, preview: httpsUrl(m.preview_url), alt: str(m.description) || null }];
  });
}
/** Bluesky embed views (images, video, record-with-media) → media. */
export function blueskyMedia(embed: J | undefined): MediaItem[] {
  if (!embed) return [];
  const t = str(embed.$type);
  if (t.startsWith("app.bsky.embed.images")) return ((embed.images ?? []) as J[]).flatMap((i) => (httpsUrl(i.fullsize) ? [{ type: "image" as const, url: i.fullsize, preview: httpsUrl(i.thumb), alt: str(i.alt) || null }] : []));
  if (t.startsWith("app.bsky.embed.video")) return httpsUrl(embed.playlist) ? [{ type: "video", url: embed.playlist, preview: httpsUrl(embed.thumbnail), alt: str(embed.alt) || null }] : [];
  if (t.startsWith("app.bsky.embed.recordWithMedia")) return blueskyMedia(embed.media);
  return [];
}
const eng = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (numOrNull(v) == null ? [] : [[k, numOrNull(v) as number]])));

export function stripHtml(s: string) {
  return s
    .replace(/<br\s*\/?>|<\/p>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;|&#x22;/g, '"')
    .replace(/&#x2F;/g, "/")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------------------------------------------ Google News RSS

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", htmlEntities: true, parseTagValue: false, trimValues: true });
const xtext = (v: unknown): string => (v == null ? "" : typeof v === "object" ? str((v as J)["#text"]) : str(v));

export function mapNewsRss(body: string): RawMention[] {
  const doc = xml.parse(body) as J;
  const raw = doc?.rss?.channel?.item;
  const items: J[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: RawMention[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const link = xtext(it.link);
    const guid = xtext(it.guid) || link;
    if (!link || seen.has(guid)) continue;
    seen.add(guid);
    const publisher = xtext(it.source);
    const publisherUrl = typeof it.source === "object" ? str(it.source?.["@_url"]) || null : null;
    let title = stripHtml(xtext(it.title));
    if (publisher && title.endsWith(` - ${publisher}`)) title = title.slice(0, -(publisher.length + 3)).trim();
    let snippet = stripHtml(xtext(it.description));
    if (snippet.startsWith(title)) snippet = snippet.slice(title.length).trim();
    if (publisher && snippet.endsWith(publisher)) snippet = snippet.slice(0, -publisher.length).trim();
    out.push({
      source: "news",
      externalId: guid,
      url: link,
      author: publisher || "Unknown publisher",
      authorHandle: publisherUrl ? publisherUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : null,
      authorFollowers: null,
      title,
      body: snippet,
      language: null,
      country: null,
      publishedAt: iso(xtext(it.pubDate)),
      engagement: {},
    });
  }
  return out;
}

// ------------------------------------------------------------------ Hacker News (Algolia)

export function mapHackerNews(json: J): RawMention[] {
  return ((json?.hits ?? []) as J[]).flatMap((h) => {
    const id = str(h.objectID);
    if (!id) return [];
    const isComment = !!h.comment_text;
    const title = stripHtml(str(h.title) || (isComment ? `Comment on: ${str(h.story_title)}` : ""));
    const body = stripHtml(str(h.comment_text) || str(h.story_text) || "");
    return [
      {
        source: "hackernews" as const,
        externalId: id,
        url: `https://news.ycombinator.com/item?id=${id}`,
        author: str(h.author) || "unknown",
        authorHandle: str(h.author) || null,
        authorFollowers: null,
        title,
        body: body || (h.url ? str(h.url) : ""),
        language: null,
        country: null,
        publishedAt: iso(h.created_at) ?? iso(h.created_at_i),
        engagement: eng({ points: h.points, comments: h.num_comments }),
      },
    ];
  });
}

// ------------------------------------------------------------------ Mastodon

export function mapMastodon(statuses: J[], instance = "mastodon.social"): RawMention[] {
  return (Array.isArray(statuses) ? statuses : []).flatMap((s) => {
    const id = str(s.id);
    if (!id) return [];
    const acct = str(s.account?.acct);
    return [
      {
        source: "mastodon" as const,
        externalId: s.uri ? str(s.uri) : `${instance}:${id}`,
        url: str(s.url) || str(s.uri) || null,
        author: str(s.account?.display_name) || acct || "unknown",
        authorHandle: acct ? `@${acct.includes("@") ? acct : `${acct}@${instance}`}` : null,
        authorFollowers: numOrNull(s.account?.followers_count),
        authorVerified: Array.isArray(s.account?.fields) ? (s.account.fields as J[]).some((f) => !!f?.verified_at) : null,
        title: "",
        body: stripHtml(str(s.content)) || stripHtml(str(s.spoiler_text)),
        language: str(s.language) || null,
        country: null,
        publishedAt: iso(s.created_at),
        engagement: eng({ likes: s.favourites_count, reposts: s.reblogs_count, replies: s.replies_count }),
        media: mastodonMedia(s.media_attachments),
      },
    ];
  });
}

// ------------------------------------------------------------------ Apple customer reviews RSS (JSON)

export function mapAppStore(json: J, appId: string, country = "us"): RawMention[] {
  const raw = json?.feed?.entry;
  const entries: J[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return entries.flatMap((e) => {
    const id = str(e.id?.label);
    const rating = numOrNull(e["im:rating"]?.label);
    // The first entry of older feeds is the app itself (no rating).
    if (!id || rating == null) return [];
    const body = str(e.content?.label);
    return [
      {
        source: "appstore" as const,
        externalId: `${appId}:${id}`,
        url: `https://apps.apple.com/${country}/app/id${appId}?see-all=reviews`,
        author: str(e.author?.name?.label) || "App Store user",
        authorHandle: null,
        authorFollowers: null,
        title: str(e.title?.label),
        body,
        language: null,
        country: country.toUpperCase(),
        publishedAt: iso(e.updated?.label),
        engagement: eng({ rating, votes: e["im:voteCount"]?.label }),
      },
    ];
  });
}

// ------------------------------------------------------------------ Reddit

export function mapReddit(json: J): RawMention[] {
  return ((json?.data?.children ?? []) as J[]).flatMap((c) => {
    const d = c?.data ?? {};
    const name = str(d.name) || (d.id ? `${c.kind ?? "t3"}_${d.id}` : "");
    if (!name) return [];
    return [
      {
        source: "reddit" as const,
        externalId: name,
        url: d.permalink ? `https://www.reddit.com${d.permalink}` : str(d.url) || null,
        author: str(d.author) || "[deleted]",
        authorHandle: d.author ? `u/${d.author}` : null,
        authorFollowers: null,
        title: str(d.title) ? `${d.subreddit_name_prefixed ? `${d.subreddit_name_prefixed}: ` : ""}${str(d.title)}` : "",
        body: str(d.selftext) || str(d.body),
        language: null,
        country: null,
        publishedAt: iso(numOrNull(d.created_utc)),
        engagement: eng({ score: d.score, comments: d.num_comments }),
        media: d.post_hint === "image" && httpsUrl(d.url) ? [{ type: "image" as const, url: d.url, preview: httpsUrl(d.thumbnail), alt: null }] : d.is_video && httpsUrl(d.url) ? [{ type: "video" as const, url: d.url, preview: httpsUrl(d.thumbnail), alt: null }] : [],
      },
    ];
  });
}

// ------------------------------------------------------------------ Reddit via Monid (scraper aggregator)

/** The first array inside a Monid `output`, whatever key the underlying provider used. */
const listOf = (o: unknown): J[] => {
  if (Array.isArray(o)) return o as J[];
  const obj = (o ?? {}) as J;
  for (const k of ["items", "results", "posts", "data", "children", "records"]) if (Array.isArray(obj[k])) return obj[k] as J[];
  return [];
};

/**
 * Monid Reddit endpoints → mentions. Monid fronts several Reddit providers and does not publish a
 * per-endpoint result schema, so every field is read tolerantly across the naming variants those
 * providers use; confirm a given endpoint with monidInspect (free) before relying on one. External ids
 * are normalised to Reddit's own `t3_…` fullname so these de-duplicate against the official connector.
 */
/**
 * A Reddit comment permalink carries its parent post's title as a slug:
 * /r/sub/comments/<postId>/parul_university_online_mca_2026/<commentId>. Reading it gives a comment the
 * context it otherwise arrives without — the endpoint returns no parent title, and asking for one would
 * mean a billed call per comment.
 */
export function parentPostTitle(url: string): string {
  const m = /\/comments\/[a-z0-9]+\/([a-z0-9_]+)/i.exec(url);
  const words = m?.[1]?.replace(/_/g, " ").trim() ?? "";
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

export function mapMonidReddit(output: unknown, opts: { trusted?: boolean } = {}): RawMention[] {
  return listOf(output).flatMap((row) => {
    const d = ((row as J)?.data ?? row) as J; // some providers wrap each row in { data: … }
    const id = str(d.name) || str(d.id) || str(d.post_id) || str(d.postId);
    if (!id || d.isAd === true) return []; // promoted posts are not mentions
    const link = str(d.permalink) || str(d.url) || str(d.link) || str(d.post_url);
    const community = str(d.subreddit_name_prefixed) || str(d.communityName) || str(d.subreddit) || str(d.parsedCommunityName);
    const subreddit = community ? `r/${community.replace(/^r\//, "")}` : "";
    const isComment = /^t1_/.test(id) || String(d.dataType ?? "") === "comment";
    const parent = isComment ? parentPostTitle(link) : "";
    // Comments arrive with no title at all, so without this they show as a bare quote with no subject.
    const title = str(d.title) || (isComment ? (parent ? `Comment on: ${parent}` : "Comment") : "");
    const author = str(d.author) || str(d.author_name) || str(d.username);
    return [
      {
        source: "reddit" as const,
        externalId: /^t\d_/.test(id) ? id : `t3_${id}`,
        url: link ? (/^https?:\/\//.test(link) ? link : `https://www.reddit.com${link.startsWith("/") ? "" : "/"}${link}`) : null,
        author: author || "[deleted]",
        authorHandle: author ? `u/${author.replace(/^u\//, "")}` : null,
        authorFollowers: null,
        title: title ? `${subreddit ? `${subreddit}: ` : ""}${title}` : "",
        body: str(d.selftext) || str(d.body) || str(d.text) || str(d.description),
        language: null,
        country: null,
        publishedAt: iso(d.created_utc ?? d.created ?? d.createdAt ?? d.created_at ?? d.timestamp),
        trusted: opts.trusted || undefined,
        engagement: eng({
          score: d.score ?? d.ups ?? d.upVotes ?? d.upvotes,
          comments: d.num_comments ?? d.numberOfComments ?? d.numComments ?? d.comment_count ?? d.comments,
          replies: d.numberOfreplies ?? d.numberOfReplies,
        }),
        media: [],
      },
    ];
  });
}

// ------------------------------------------------------------------ Instagram (hashtag search)

/**
 * Instagram Hashtag Search `recent_media`/`top_media` → mentions. The Graph API returns the public
 * media (caption, counts, permalink) but NOT the author username or the comment text, so the author is
 * the hashtag itself and comments stay as a count only.
 */
export function mapInstagramHashtag(json: J, tag: string): RawMention[] {
  return ((json?.data ?? []) as J[]).flatMap((m) => {
    const id = str(m.id);
    if (!id) return [];
    const video = String(m.media_type ?? "").toUpperCase() === "VIDEO";
    return [
      {
        source: "instagram" as const,
        externalId: `ig:${id}`,
        url: httpsUrl(m.permalink),
        author: `#${tag}`,
        authorHandle: null,
        authorFollowers: null,
        title: "",
        body: str(m.caption),
        language: null,
        country: null,
        publishedAt: iso(m.timestamp),
        engagement: eng({ likes: m.like_count, comments: m.comments_count }),
        media: httpsUrl(m.media_url) ? [{ type: video ? ("video" as const) : ("image" as const), url: m.media_url, preview: httpsUrl(m.media_url), alt: null }] : [],
      },
    ];
  });
}

// ------------------------------------------------------------------ YouTube

export function mapYouTubeSearch(json: J): RawMention[] {
  return ((json?.items ?? []) as J[]).flatMap((it) => {
    const vid = str(it.id?.videoId);
    if (!vid) return [];
    const s = it.snippet ?? {};
    return [
      {
        source: "youtube" as const,
        externalId: `video:${vid}`,
        url: `https://www.youtube.com/watch?v=${vid}`,
        author: stripHtml(str(s.channelTitle)) || "YouTube channel",
        authorHandle: str(s.channelId) || null,
        authorFollowers: null,
        title: stripHtml(str(s.title)),
        body: stripHtml(str(s.description)),
        language: str(s.defaultLanguage) || null,
        country: null,
        publishedAt: iso(s.publishedAt),
        engagement: {},
        media: httpsUrl(s.thumbnails?.high?.url ?? s.thumbnails?.medium?.url) ? [{ type: "video" as const, url: `https://www.youtube.com/watch?v=${vid}`, preview: s.thumbnails?.high?.url ?? s.thumbnails?.medium?.url, alt: null }] : [],
      },
    ];
  });
}

export function mapYouTubeComments(json: J, videoTitle = ""): RawMention[] {
  return ((json?.items ?? []) as J[]).flatMap((it) => {
    const c = it.snippet?.topLevelComment?.snippet ?? {};
    const id = str(it.snippet?.topLevelComment?.id) || str(it.id);
    const vid = str(it.snippet?.videoId) || str(c.videoId);
    if (!id) return [];
    return [
      {
        source: "youtube" as const,
        externalId: `comment:${id}`,
        url: vid ? `https://www.youtube.com/watch?v=${vid}&lc=${id}` : null,
        author: str(c.authorDisplayName) || "YouTube user",
        authorHandle: str(c.authorChannelId?.value) || null,
        authorFollowers: null,
        title: videoTitle ? `Comment on: ${videoTitle}` : "",
        body: str(c.textOriginal) || stripHtml(str(c.textDisplay)),
        language: null,
        country: null,
        publishedAt: iso(c.publishedAt),
        engagement: eng({ likes: c.likeCount, replies: it.snippet?.totalReplyCount }),
      },
    ];
  });
}

// ------------------------------------------------------------------ Bluesky

export function mapBluesky(json: J): RawMention[] {
  return ((json?.posts ?? []) as J[]).flatMap((p) => {
    const uri = str(p.uri);
    if (!uri) return [];
    const handle = str(p.author?.handle);
    const rkey = uri.split("/").pop();
    const langs = p.record?.langs;
    return [
      {
        source: "bluesky" as const,
        externalId: uri,
        url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : null,
        author: str(p.author?.displayName) || handle || "unknown",
        authorHandle: handle ? `@${handle}` : null,
        authorFollowers: numOrNull(p.author?.followersCount),
        authorVerified: p.author ? str(p.author.verification?.verifiedStatus) === "valid" : null,
        title: "",
        body: str(p.record?.text),
        language: Array.isArray(langs) && langs[0] ? str(langs[0]).slice(0, 2) : null,
        country: null,
        publishedAt: iso(p.record?.createdAt) ?? iso(p.indexedAt),
        engagement: eng({ likes: p.likeCount, reposts: p.repostCount, replies: p.replyCount }),
        media: blueskyMedia(p.embed),
      },
    ];
  });
}

// ------------------------------------------------------------------ X (Twitter)

/** X media attachments (includes.media, joined by `attachments.media_keys`) → media. */
export function xMedia(keys: unknown, byKey: Map<string, J>): MediaItem[] {
  return (Array.isArray(keys) ? keys : []).flatMap((k): MediaItem[] => {
    const m = byKey.get(str(k));
    if (!m) return [];
    const preview = httpsUrl(m.preview_image_url);
    const type = str(m.type);
    if (type === "photo") {
      const url = httpsUrl(m.url) ?? preview;
      return url ? [{ type: "image" as const, url, preview, alt: str(m.alt_text) || null }] : [];
    }
    // Videos and GIFs expose variants rather than a single url; the preview frame is always there.
    const variant = (Array.isArray(m.variants) ? (m.variants as J[]) : []).filter((v) => str(v.content_type) === "video/mp4").sort((a, b) => (numOrNull(b.bit_rate) ?? 0) - (numOrNull(a.bit_rate) ?? 0))[0];
    const url = httpsUrl(variant?.url) ?? preview;
    return url && ["video", "animated_gif"].includes(type) ? [{ type: "video" as const, url, preview, alt: str(m.alt_text) || null }] : [];
  });
}

/**
 * X API v2 search/mentions response → mentions. Authors and media arrive in `includes` rather than on
 * each post, so they are indexed by id first; a post whose author was not expanded still maps, with
 * the handle unknown.
 */
export function mapX(json: J): RawMention[] {
  const users = new Map<string, J>(((json?.includes?.users ?? []) as J[]).map((u) => [str(u.id), u]));
  const media = new Map<string, J>(((json?.includes?.media ?? []) as J[]).map((m) => [str(m.media_key), m]));
  return ((json?.data ?? []) as J[]).flatMap((p) => {
    const id = str(p.id);
    if (!id) return [];
    const u = users.get(str(p.author_id));
    const handle = str(u?.username);
    const m = p.public_metrics ?? {};
    return [
      {
        source: "x" as const,
        externalId: id,
        url: `https://x.com/${handle || "i"}/status/${id}`,
        author: str(u?.name) || handle || "unknown",
        authorHandle: handle ? `@${handle}` : null,
        authorFollowers: numOrNull(u?.public_metrics?.followers_count),
        // `verified` is the paid-subscription badge on X, which is what the "verified only" filter means here.
        authorVerified: u ? !!u.verified : null,
        title: "",
        body: str(p.text),
        // X returns "und" for posts it cannot classify; that is not a language.
        language: str(p.lang) && str(p.lang) !== "und" ? str(p.lang).slice(0, 2) : null,
        country: null,
        publishedAt: iso(p.created_at),
        engagement: eng({ likes: m.like_count, reposts: m.retweet_count, replies: m.reply_count, quotes: m.quote_count, views: m.impression_count }),
        media: xMedia(p.attachments?.media_keys, media),
      },
    ];
  });
}

// ------------------------------------------------------------------ Google reviews (SEO Local, DataForSEO)

/** Stored SEO Local reviews (newest first) → mentions; `placeUrl` links the business on Google Maps. */
export function mapGoogleReviews(reviews: LiveReview[], place: { name?: string | null; url?: string | null } = {}): RawMention[] {
  return (Array.isArray(reviews) ? reviews : []).flatMap((r) => {
    if (!r?.id) return [];
    const rating = numOrNull(r.rating);
    return [
      {
        source: "google-reviews" as const,
        externalId: `review:${r.id}`,
        url: place.url ?? null,
        author: str(r.author) || "Google user",
        authorHandle: null,
        authorFollowers: null,
        title: `${rating == null ? "" : `${rating}★ `}Google review${place.name ? ` of ${place.name}` : ""}`,
        body: str(r.text),
        language: null,
        country: null,
        publishedAt: iso(r.date),
        engagement: eng({ rating, replied: r.ownerReply ? 1 : 0 }),
      },
    ];
  });
}

/** Google Maps link of a stored listing (place id, else CID). */
export const googlePlaceUrl = (l: { placeId?: string | null; cid?: string | null } | null | undefined) =>
  l?.placeId ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(l.placeId)}` : l?.cid ? `https://maps.google.com/?cid=${encodeURIComponent(l.cid)}` : null;

/** Stored reviews are refreshed through DataForSEO at most this often (task-based, ~$0.0075 per 100 reviews). */
export const REVIEWS_REFRESH_MS = 24 * 3600_000;
/** After a refresh attempt (failed, cancelled or still running) no new paid task is posted for this long. */
export const REVIEWS_RETRY_HOURS = 6;

/**
 * The brand's Google reviews: the reviews SEO Local already stored (local_reviews), refreshed through the
 * same fetcher (budgeted dfs() call, stored for SEO too) when missing or older than a day. The business is
 * found from the Local SEO business profile (or its matched Google listing). Every refresh attempt is
 * recorded in provider_cache first, so a failed or slow task is not re-posted (and paid for) by the next
 * topic or run for REVIEWS_RETRY_HOURS. A failed refresh keeps the stored reviews; a brand with no profile
 * and no stored reviews has nothing to collect, so the source is skipped quietly.
 */
async function fetchGoogleReviewMentions(brand: ListenBrand, cancelled?: () => Promise<boolean>): Promise<RawMention[]> {
  const [live, { getProfile }, { query }] = await Promise.all([import("@/lib/local/live"), import("@/lib/local/profile"), import("@/lib/db")]);
  let data = await live.getLiveReviews(brand.projectId);
  if (!data || Date.now() - Date.parse(data.fetchedAt) > REVIEWS_REFRESH_MS) {
    const stored = await getProfile(brand.projectId);
    const key = `cx-reviews-attempt:${brand.projectId}`;
    const [recent] = stored ? await query("SELECT 1 FROM provider_cache WHERE key=$1 AND expires_at>now()", [key]) : [];
    if (stored && !recent) {
      await query(
        `INSERT INTO provider_cache(key,source,payload,fetched_at,expires_at) VALUES($1,'dataforseo','{}'::jsonb,now(),now()+($2 * interval '1 hour'))
         ON CONFLICT(key) DO UPDATE SET fetched_at=now(), expires_at=excluded.expires_at`,
        [key, REVIEWS_RETRY_HOURS],
      );
      try {
        const fresh = await live.fetchGoogleReviews(brand.ownerId, { id: brand.projectId, country: brand.country }, stored.profile, async () => (await cancelled?.()) ?? false);
        if (fresh) data = await live.getLiveReviews(brand.projectId);
      } catch (e) {
        if (!data) throw e;
      }
    }
  }
  if (!data) return [];
  const listing = (await live.getGoogleListing(brand.projectId))?.listing;
  return mapGoogleReviews(data.reviews, { name: listing?.name, url: googlePlaceUrl(listing) });
}

// ------------------------------------------------------------------ fetchers

export type TopicQuery = {
  keywords: string[];
  excluded: string[];
  appIds: string[];
  country: string;
  language: string;
  /** Full topic spec (AND CONTAINS, exclusions, regional). When set, queries are built from it with chunking. */
  spec?: TopicSpec;
  /** The brand being listened for (needed by brand-owned sources such as Google reviews). */
  brand?: ListenBrand;
  /** Topic kind: Google reviews belong to the brand's own business, so only brand topics collect them. */
  topicKind?: string;
  /** The listening job's cancel check; long waits (the Google reviews task) stop when it returns true. */
  cancelled?: () => Promise<boolean>;
};
export type ListenBrand = { projectId: string; ownerId: string; country: string };

const UA = "Mozilla/5.0 (compatible; SynapseSEO-Listening/1.0)";
async function get(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { cache: "no-store", ...init, signal: AbortSignal.timeout(20_000), headers: { "User-Agent": UA, Accept: "application/json, application/rss+xml, */*;q=0.5", ...(init.headers ?? {}) } });
  if (!res.ok) {
    const detail = errorDetail(await res.text().catch(() => ""));
    throw new HttpError(res.status, `HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return res;
}
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "HttpError";
  }
}
/** A short, readable reason from an error body: JSON "message"/"error" fields, never an HTML page. Pure. */
export function errorDetail(body: string): string {
  const s = body.trim();
  if (!s || /^<|<html|<!doctype/i.test(s.slice(0, 200))) return "";
  try {
    const j = JSON.parse(s) as { message?: unknown; error?: unknown };
    const m = typeof j.message === "string" ? j.message : typeof j.error === "string" ? j.error : (j.error as { message?: unknown })?.message;
    if (typeof m === "string") return m.replace(/\s+/g, " ").slice(0, 160);
  } catch { /* not JSON */ }
  return s.replace(/\s+/g, " ").slice(0, 160);
}

// Google News answers bursts with 429 ("Sorry… unusual traffic"). Requests are spaced out, and after a 429 every
// topic skips Google News for a while instead of hammering it (which extends the block).
const NEWS_GAP_MS = 1500;
const NEWS_COOLDOWN_MS = 45 * 60_000;
const newsState = globalThis as unknown as { synapseNewsBlockedUntil?: number };
const NEWS_LIMITED = "Google News is limiting requests for now (too many searches in a short time). What was collected is kept; the rest is fetched automatically on a later run";
const getJson = async (url: string, init?: RequestInit) => (await get(url, init)).json() as Promise<J>;

async function mastodonJson(instance: string, path: string): Promise<J> {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(instance)) throw new Error("Use the form @user@instance.social.");
  const { response } = await fetchFollow(`https://${instance}${path}`, {
    userAgent: UA, accept: "application/json", timeoutMs: 15_000, maxRedirects: 5,
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
  if (response.truncated) throw new Error("Mastodon response exceeds the 2 MB limit.");
  return JSON.parse(response.body.toString("utf8"));
}

export const mastodonAccount = (user: string, instance: string) =>
  mastodonJson(instance, `/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`);

let redditToken: { token: string; exp: number } | null = null;
export async function redditAuth() {
  if (redditToken && redditToken.exp > Date.now() + 60_000) return redditToken.token;
  const basic = Buffer.from(`${process.env.REDDIT_CLIENT_ID}:${process.env.REDDIT_CLIENT_SECRET}`).toString("base64");
  const d = await getJson("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!d.access_token) throw new Error("Reddit did not return an access token (check REDDIT_CLIENT_ID/SECRET).");
  redditToken = { token: String(d.access_token), exp: Date.now() + Number(d.expires_in ?? 3600) * 1000 };
  return redditToken.token;
}

let bskySession: { jwt: string; at: number } | null = null;
async function blueskyAuth() {
  if (bskySession && Date.now() - bskySession.at < 60 * 60_000) return bskySession.jwt;
  const d = await getJson("https://bsky.social/xrpc/com.atproto.server.createSession", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: process.env.BLUESKY_HANDLE, password: process.env.BLUESKY_APP_PASSWORD }),
  });
  if (!d.accessJwt) throw new Error("Bluesky login failed (check BLUESKY_HANDLE/APP_PASSWORD).");
  bskySession = { jwt: String(d.accessJwt), at: Date.now() };
  return bskySession.jwt;
}

/**
 * One X API v2 recent-search page (the last 7 days, newest first). Retweets are excluded: they carry
 * the original's text, so counting them would report one post as dozens of mentions.
 *
 * X answers an unentitled key with 403 rather than 401, and its body explains nothing a user can act
 * on, so what to do about each status is spelled out here — an opaque failure is the single most
 * common reason this source returns nothing after the token has been added.
 */
async function xSearch(q: string, token: string): Promise<Record<string, any>> {
  const params = new URLSearchParams({
    query: `${q} -is:retweet`.slice(0, 512),
    max_results: "100",
    "tweet.fields": "created_at,lang,public_metrics,author_id,attachments",
    expansions: "author_id,attachments.media_keys",
    "user.fields": "name,username,verified,public_metrics",
    "media.fields": "type,url,preview_image_url,alt_text,variants",
  });
  // Not through `get`, which turns every non-2xx into the same opaque HTTP error: X's status codes are
  // the whole diagnosis here, so they are read before the body is touched.
  const res = await fetch(`https://api.x.com/2/tweets/search/recent?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: { "User-Agent": UA, Accept: "application/json", Authorization: `Bearer ${token}` },
  });
  if (res.status === 403) throw new Error("X refused the search: this app is not entitled to v2 recent search. Free tier has no search at all; Basic, Pro and Pay Per Use do. Check the app's API access plan in the X developer portal.");
  if (res.status === 401) throw new Error("X rejected the token (401). It must be an app-only Bearer Token, not a Consumer Key, Consumer Secret or user access token.");
  if (res.status === 429) throw new Error("X rate limit reached; the next fetch picks up where this one stopped.");
  if (!res.ok) throw new Error(`X search failed (HTTP ${res.status}): ${(await res.text().catch(() => "")).slice(0, 160).replace(/\s+/g, " ")}`);
  return (await res.json()) as Record<string, any>;
}

const MAX_RULES = 5;

/** Queries per source for a topic: from the full spec when present, else from the legacy keyword rules. */
function topicPlan(t: TopicQuery) {
  if (!t.spec) {
    const rules = t.keywords.slice(0, MAX_RULES);
    return {
      boolean: (_sites: boolean, max = MAX_RULES) => rules.slice(0, max).map((k) => booleanQuery(k, t.excluded)),
      plain: (max = 2) => rules.flatMap((k) => simpleQueries(k, max)),
      hashtags: () => [...new Set(rules.flatMap(hashtagsFor))].slice(0, 6),
      editions: [(t.country || "US").toUpperCase()],
      newsQueries: (max = 12) => newsQueries({ contains: rules, andContains: [], excluded: t.excluded, excludeSites: [] }, max),
      newsEditions: newsEditionList({ countries: [], languages: [] }, t.country || "US"),
    };
  }
  const spec = t.spec;
  return {
    boolean: (sites: boolean, max = MAX_RULES) => engineQueries(spec, { maxQueries: max, sites }).queries,
    plain: () => plainQueries(spec, 6),
    hashtags: () => hashtagsOf(spec, 6),
    editions: newsEditions(spec, t.country || "US"),
    newsQueries: (max = 12) => newsQueries(spec, max),
    newsEditions: newsEditionList(spec, t.country || "US"),
  };
}

/** Fetch raw mentions of one topic from one source. Throws on transport/API errors. */
export async function fetchSource(source: ListenSource, t: TopicQuery): Promise<RawMention[]> {
  const plan = topicPlan(t);
  const out: RawMention[] = [];
  switch (source) {
    case "news": {
      // One search per rule (Google News returns far fewer results for combined OR queries), in each edition the
      // topic needs: English for its countries, plus the Hindi / Gujarati… editions of its selected languages.
      const eds = plan.newsEditions;
      // At most 24 Google News requests per topic and fetch, shared across its editions.
      const qs = plan.newsQueries(Math.max(3, Math.floor(16 / Math.max(1, eds.length))));
      if ((newsState.synapseNewsBlockedUntil ?? 0) > Date.now()) throw new PartialFetchError(NEWS_LIMITED, [], true);
      const seen = new Set<string>();
      let first = true;
      for (const ed of eds)
        for (const q of qs) {
          if (!first) await new Promise((r) => setTimeout(r, NEWS_GAP_MS));
          first = false;
          let res: Response;
          try {
            res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:30d`)}&hl=${ed.hl}&gl=${ed.gl}&ceid=${ed.ceid}`);
          } catch (e) {
            if (e instanceof HttpError && (e.status === 429 || e.status === 503)) {
              newsState.synapseNewsBlockedUntil = Date.now() + NEWS_COOLDOWN_MS;
              throw new PartialFetchError(NEWS_LIMITED, out, true);
            }
            throw e;
          }
          for (const m of mapNewsRss(await res.text())) {
            if (seen.has(m.externalId)) continue;
            seen.add(m.externalId);
            out.push({ ...m, ...(eds.length > 1 || t.spec?.countries.length ? { country: ed.gl } : {}), ...(ed.language ? { language: ed.language } : {}) });
          }
        }
      break;
    }
    case "hackernews":
      for (const q of plan.plain(2).slice(0, 6)) out.push(...mapHackerNews(await getJson(`https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=(story,comment)&hitsPerPage=50`)));
      break;
    case "mastodon":
      for (const tag of plan.hashtags()) out.push(...mapMastodon((await getJson(`https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=40`)) as unknown as J[]));
      break;
    case "appstore":
      for (const raw of t.appIds.slice(0, 5)) {
        const app = parseAppId(raw);
        if (!app) continue;
        out.push(...mapAppStore(await getJson(`https://itunes.apple.com/${app.country}/rss/customerreviews/page=1/id=${app.id}/sortBy=mostRecent/json`), app.id, app.country));
      }
      break;
    case "reddit": {
      // The official API is free and the only route that can also reply, so it wins when configured;
      // Monid's scraper is the fallback for brands without a Reddit app (listen-only).
      if (process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET) {
        const token = await redditAuth();
        for (const q of plan.boolean(true))
          out.push(...mapReddit(await getJson(`https://oauth.reddit.com/search?q=${encodeURIComponent(q)}&sort=new&t=month&limit=50&raw_json=1`, { headers: { Authorization: `Bearer ${token}` } })));
      } else {
        const { fetchMonidReddit } = await import("./monid-reddit");
        const r = await fetchMonidReddit(plan.boolean(true), { projectId: t.brand?.projectId });
        out.push(...r.mentions);
        // Monid bills per result, so a run that stopped short still hands back what it bought.
        if (r.error) throw new PartialFetchError(`Reddit: ${r.error}`, out, r.resumable);
      }
      break;
    }
    case "youtube": {
      const key = encodeURIComponent(process.env.YOUTUBE_API_KEY ?? "");
      const after = new Date(Date.now() - 30 * 86400000).toISOString();
      for (const q of plan.boolean(false, 3)) {
        const videos = mapYouTubeSearch(await getJson(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=date&maxResults=25&publishedAfter=${after}&q=${encodeURIComponent(q)}&key=${key}`));
        out.push(...videos);
        for (const v of videos.slice(0, 5)) {
          const vid = v.externalId.slice(6);
          const c = await getJson(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&order=time&maxResults=20&videoId=${vid}&key=${key}`).catch(() => null); // comments may be disabled
          if (c) out.push(...mapYouTubeComments(c, v.title));
        }
      }
      break;
    }
    case "bluesky": {
      const jwt = await blueskyAuth();
      for (const q of plan.plain(2).slice(0, 6)) out.push(...mapBluesky(await getJson(`https://bsky.social/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&sort=latest&limit=50`, { headers: { Authorization: `Bearer ${jwt}` } })));
      break;
    }
    case "x": {
      // Recent search covers the last 7 days. The token is either the saved one or minted from the
      // app's consumer credentials, because X only ever shows a Bearer Token once (see x-auth.ts).
      const { forgetMintedXToken, xBearerToken } = await import("@/lib/cx/x-auth");
      let token = await xBearerToken();
      for (const q of plan.boolean(true, 4)) {
        try {
          out.push(...mapX(await xSearch(q, token)));
        } catch (e) {
          // A minted token that X now rejects was revoked or rotated behind us: mint a fresh one and
          // try this query once more, rather than failing the whole fetch over a stale credential.
          if (!(e instanceof Error && e.message.includes("(401)")) || !forgetMintedXToken()) throw e;
          token = await xBearerToken();
          out.push(...mapX(await xSearch(q, token)));
        }
      }
      break;
    }
    case "instagram": {
      // Hashtag discovery runs "as" the brand's own IG business account, so it needs a brand context.
      if (!t.brand) break;
      const tags = plan.hashtags();
      if (!tags.length) break;
      const { fetchInstagramHashtags } = await import("./instagram");
      out.push(...(await fetchInstagramHashtags(t.brand.projectId, tags)));
      break;
    }
    case "google-reviews":
      // Reviews belong to the brand's own business; a fetch without a brand (or for another topic kind) skips them.
      if (!t.brand || (t.topicKind && t.topicKind !== "brand")) break;
      out.push(...(await fetchGoogleReviewMentions(t.brand, t.cancelled)));
      break;
  }
  return out;
}

// ------------------------------------------------------------------ public profile feeds (More Social Profiles, no login)

/** YouTube channel Atom feed (https://www.youtube.com/feeds/videos.xml?channel_id=UC…) → videos. Free, no key. */
export function mapYouTubeFeed(body: string): RawMention[] {
  const doc = xml.parse(body) as J;
  const feed = doc?.feed ?? {};
  const raw = feed.entry;
  const entries: J[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const channel = xtext(feed.author?.name) || xtext(feed.title);
  return entries.flatMap((e) => {
    const vid = xtext(e["yt:videoId"]);
    if (!vid) return [];
    const group = e["media:group"] ?? {};
    const thumb = typeof group["media:thumbnail"] === "object" ? str(group["media:thumbnail"]?.["@_url"]) : "";
    const stats = group["media:community"]?.["media:statistics"];
    const views = typeof stats === "object" ? numOrNull(stats?.["@_views"]) : null;
    return [
      {
        source: "youtube" as const,
        externalId: `video:${vid}`,
        url: `https://www.youtube.com/watch?v=${vid}`,
        author: xtext(e.author?.name) || channel || "YouTube channel",
        authorHandle: xtext(e["yt:channelId"]) || null,
        authorFollowers: null,
        title: stripHtml(xtext(e.title)),
        body: stripHtml(xtext(group["media:description"])).slice(0, 4000),
        language: null,
        country: null,
        publishedAt: iso(xtext(e.published)),
        engagement: (views == null ? {} : { views }) as Record<string, number>,
        media: httpsUrl(thumb) ? [{ type: "video" as const, url: `https://www.youtube.com/watch?v=${vid}`, preview: thumb, alt: null }] : [],
      },
    ];
  });
}

/** Bluesky public author feed (public.api.bsky.app getAuthorFeed) → posts. */
export const mapBlueskyAuthorFeed = (json: J) => mapBluesky({ posts: ((json?.feed ?? []) as J[]).map((f) => f?.post).filter(Boolean) });

/**
 * Latest posts of one public profile tracked without login. Free: Mastodon, Bluesky (public AppView),
 * YouTube (channel RSS; @handles need YOUTUBE_API_KEY to resolve), Hacker News. Keyed: Reddit (REDDIT_CLIENT_ID/SECRET).
 * Returns the resolved external id (e.g. a YouTube channel id) so it can be stored.
 */
export async function fetchProfileFeed(network: string, handle: string, externalId = ""): Promise<{ posts: RawMention[]; externalId: string }> {
  const h = handle.trim().replace(/^@/, "");
  switch (network) {
    case "mastodon": {
      const [user, instance = "mastodon.social"] = h.split("@");
      const id = externalId || str((await mastodonAccount(user, instance)).id);
      if (!id) throw new Error("Account not found on that instance.");
      const statuses = (await mastodonJson(instance, `/api/v1/accounts/${encodeURIComponent(id)}/statuses?limit=40&exclude_reblogs=true`)) as unknown as J[];
      return { posts: mapMastodon(statuses, instance), externalId: id };
    }
    case "bluesky": {
      const json = await getJson(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(h)}&limit=50&filter=posts_no_replies`);
      return { posts: mapBlueskyAuthorFeed(json), externalId: externalId || h };
    }
    case "youtube": {
      let id = externalId || (/^UC[\w-]{22}$/.test(h) ? h : "");
      if (!id) {
        const key = process.env.YOUTUBE_API_KEY;
        if (!key) throw new Error("Enter the channel id (UC…) or set YOUTUBE_API_KEY to resolve @handles.");
        const d = await getJson(`https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(`@${h}`)}&key=${encodeURIComponent(key)}`);
        id = str(d?.items?.[0]?.id);
        if (!id) throw new Error("YouTube channel not found.");
      }
      const res = await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`);
      return { posts: mapYouTubeFeed(await res.text()), externalId: id };
    }
    case "hackernews":
      return { posts: mapHackerNews(await getJson(`https://hn.algolia.com/api/v1/search_by_date?tags=author_${encodeURIComponent(h)}&hitsPerPage=50`)), externalId: h };
    case "reddit": {
      const token = await redditAuth();
      const path = /^r\//i.test(h) ? `/r/${encodeURIComponent(h.slice(2))}/new` : `/user/${encodeURIComponent(h.replace(/^u\//i, ""))}/submitted`;
      return { posts: mapReddit(await getJson(`https://oauth.reddit.com${path}?limit=50&raw_json=1`, { headers: { Authorization: `Bearer ${token}` } })), externalId: h };
    }
    default:
      throw new Error("This network has no free public API; connect its API to track this profile.");
  }
}
