/**
 * Social analytics: pure aggregation of collected rows into the dashboard (Instagram first). Fixture-tested.
 *
 * Definitions (shown in the UI's glossary):
 * - Engagement = likes + comments + saves + shares of feed posts / reels in the period (Instagram), or
 *   likes + comments + shares + clicks (LinkedIn).
 * - Engagement rate = engagement ÷ reach (Instagram) or ÷ impressions (LinkedIn) of those posts (×100). Engagement as % of followers (comparison) =
 *   engagement ÷ followers (×100), for accounts whose reach isn't public (competitors).
 * - Followers added = followers gained per day (own accounts, from Instagram's insights) or, when that isn't
 *   available, the change between the first and last follower count in the period.
 */
export type PostKind = "image" | "carousel" | "reel" | "video" | "story";
export type PostRow = {
  post_id: string; account_id: string; kind: PostKind | string; caption: string; media_url: string | null; thumb_url: string | null; permalink: string | null;
  published_at: string | null; likes: number | null; comments: number | null; saves: number | null; shares: number | null; reach: number | null; views: number | null;
  interactions: number | null; replies: number | null; taps_forward: number | null; taps_back: number | null; exits: number | null; follows: number | null;
  profile_visits: number | null; tags: string[]; impressions?: number | null; clicks?: number | null;
};
export type DailyRow = {
  account_id: string; day: string; followers: number | null; following: number | null; media_count: number | null; reach: number | null; views: number | null;
  accounts_engaged: number | null; interactions: number | null; profile_views: number | null; followers_gained: number | null;
  impressions?: number | null; clicks?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; extra?: Record<string, number> | null;
};
export type Network = "instagram" | "linkedin" | "facebook" | "youtube";
export const NETWORKS: Network[] = ["instagram", "linkedin", "facebook", "youtube"];
export const isNetwork = (v: unknown): v is Network => NETWORKS.includes(v as Network);
/** What engagement rate is measured against: impressions (LinkedIn), views (YouTube), reach (Instagram, Facebook). */
export const rateBase = (network: Network) => (network === "linkedin" ? "impressions" : network === "youtube" ? "views" : "reach") as "impressions" | "views" | "reach";
export type Range = { from: string; to: string };

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const sum = <T>(rows: T[], f: (r: T) => number | null | undefined) => rows.reduce((a, r) => a + n(f(r)), 0);
/** Sum of a metric the network may refuse (insights): null (shown "–") when no row has it, not a misleading 0. */
const known = <T>(rows: T[], f: (r: T) => number | null | undefined) => (rows.some((r) => f(r) != null) ? sum(rows, f) : null);
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const inRange = (iso: string | null, r: Range) => { const d = day(iso); return !!d && d >= r.from && d <= r.to; };
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) / 100 : null);

/** Engagement of one post: likes + comments + saves + shares, plus clicks on LinkedIn (saves stay null there). */
export const engagementOf = (p: Pick<PostRow, "likes" | "comments" | "saves" | "shares"> & { clicks?: number | null }) => n(p.likes) + n(p.comments) + n(p.saves) + n(p.shares) + n(p.clicks);
export const isStory = (p: Pick<PostRow, "kind">) => p.kind === "story";
export const KIND_LABEL: Record<string, string> = { image: "Photo", carousel: "Carousel", reel: "Reel", video: "Video", story: "Story", short: "Short", text: "Text", article: "Article", document: "Document", poll: "Poll" };

/** Days of a range, oldest first (inclusive). */
export function daysOf(r: Range): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${r.from}T00:00:00Z`); t <= Date.parse(`${r.to}T00:00:00Z`) && out.length < 400; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/** The same length of time just before a range (for "vs previous period"). */
export function previousRange(r: Range): Range {
  const len = daysOf(r).length;
  const to = new Date(Date.parse(`${r.from}T00:00:00Z`) - 86_400_000);
  const from = new Date(to.getTime() - (len - 1) * 86_400_000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}
/** Change in percent from `before` to `now` (null when there is nothing to compare with). */
export const change = (now: number, before: number) => (before ? Math.round(((now - before) / Math.abs(before)) * 10000) / 100 : null);

/** Followers at the end of the range, and followers added during it. */
export function followerStats(daily: DailyRow[], r: Range) {
  const rows = daily.filter((d) => d.day >= r.from && d.day <= r.to).sort((a, b) => a.day.localeCompare(b.day));
  const withF = rows.filter((d) => d.followers != null);
  const latest = [...daily].filter((d) => d.day <= r.to && d.followers != null).sort((a, b) => b.day.localeCompare(a.day))[0]?.followers ?? null;
  const gained = rows.some((d) => d.followers_gained != null) ? sum(rows, (d) => d.followers_gained) : withF.length > 1 ? n(withF[withF.length - 1].followers) - n(withF[0].followers) : null;
  const following = [...daily].filter((d) => d.day <= r.to && d.following != null).sort((a, b) => b.day.localeCompare(a.day))[0]?.following ?? null;
  return { followers: latest, added: gained, following };
}

/** Everything the Instagram dashboard shows for one account and period. */
export function instagramDashboard(postsAll: PostRow[], daily: DailyRow[], r: Range, network: Network = "instagram") {
  const inR = postsAll.filter((p) => inRange(p.published_at, r));
  const posts = inR.filter((p) => !isStory(p));
  const stories = inR.filter(isStory);
  const reels = posts.filter((p) => p.kind === "reel" || p.kind === "video");
  const engagement = sum(posts, engagementOf);
  const reach = known(posts, (p) => p.reach);
  const views = known(posts, (p) => p.views);
  const impressions = known(posts, (p) => p.impressions);
  const f = followerStats(daily, r);
  const dRows = daily.filter((d) => d.day >= r.from && d.day <= r.to);
  const top = [...posts].sort((a, b) => engagementOf(b) - engagementOf(a))[0] ?? null;
  // Most engaging content type: total engagement per type.
  const byType = new Map<string, { posts: number; engagement: number }>();
  for (const p of posts) {
    // On Instagram every video is a reel; LinkedIn videos stay videos.
    const k = network === "instagram" && p.kind === "video" ? "reel" : String(p.kind);
    const e = byType.get(k) ?? { posts: 0, engagement: 0 };
    e.posts++;
    e.engagement += engagementOf(p);
    byType.set(k, e);
  }
  const bestType = [...byType.entries()].sort((a, b) => b[1].engagement - a[1].engagement)[0] ?? null;
  return {
    kpis: {
      posts: posts.length,
      stories: stories.length,
      engagementPerPost: posts.length ? Math.round(engagement / posts.length) : 0,
      engagement,
      views,
      reach,
      engagementRate: pct(engagement, n({ impressions, views, reach }[rateBase(network)])),
      impressions,
      followers: f.followers,
      followersAdded: f.added,
      mostEngagedOn: (() => { const best = dailySeries(inR, daily, r).sort((a, b) => b.engagement - a.engagement)[0]; return best && best.engagement > 0 ? best.date : null; })(),
      mostFollowedOn: (() => { const best = dRows.filter((d) => (d.followers_gained ?? 0) > 0).sort((a, b) => n(b.followers_gained) - n(a.followers_gained))[0]; return best?.day ?? null; })(),
    },
    // LinkedIn page views by section (sum of each day's breakdown).
    pageViews: (() => {
      const out: Record<string, number> = {};
      for (const d of dRows) for (const [k, v] of Object.entries(d.extra ?? {})) if (k !== "totalViews") out[k] = (out[k] ?? 0) + n(v);
      return out;
    })(),
    profile: {
      reach: dRows.some((d) => d.reach != null) ? sum(dRows, (d) => d.reach) : null,
      views: dRows.some((d) => d.views != null) ? sum(dRows, (d) => d.views) : null,
      followers: f.followers,
      followersAdded: f.added,
      accountsEngaged: dRows.some((d) => d.accounts_engaged != null) ? sum(dRows, (d) => d.accounts_engaged) : null,
      contentInteractions: dRows.some((d) => d.interactions != null) ? sum(dRows, (d) => d.interactions) : null,
      profileViews: dRows.some((d) => d.profile_views != null) ? sum(dRows, (d) => d.profile_views) : null,
    },
    postsOverview: {
      posts: posts.length, comments: sum(posts, (p) => p.comments), likes: sum(posts, (p) => p.likes), saves: known(posts, (p) => p.saves),
      clicks: known(posts, (p) => p.clicks), impressions,
      engagement, engagementRate: pct(engagement, n({ impressions, views, reach }[rateBase(network)])), views, reach, reels: reels.length, reelViews: known(reels, (p) => p.views),
      interactions: known(posts, (p) => p.interactions), shares: known(posts, (p) => p.shares),
    },
    storiesOverview: {
      stories: stories.length, replies: known(stories, (p) => p.replies), views: known(stories, (p) => p.views), reach: known(stories, (p) => p.reach),
      tapsForward: known(stories, (p) => p.taps_forward), tapsBack: known(stories, (p) => p.taps_back), exits: known(stories, (p) => p.exits),
      follows: known(stories, (p) => p.follows), profileVisits: known(stories, (p) => p.profile_visits), shares: known(stories, (p) => p.shares),
      interactions: known(stories, (p) => p.interactions),
    },
    topPost: top,
    bestType: bestType ? { kind: bestType[0], label: KIND_LABEL[bestType[0]] ?? bestType[0], engagement: bestType[1].engagement, posts: bestType[1].posts } : null,
    byType: [...byType.entries()].map(([kind, v]) => ({ kind, label: KIND_LABEL[kind] ?? kind, ...v })),
    series: dailySeries(inR, daily, r),
  };
}

/** One row per day: posts by type, stories, engagement, reach, views and followers (for the activity charts). */
export function dailySeries(rows: PostRow[], daily: DailyRow[], r: Range) {
  return daysOf(r).map((d) => {
    const ps = rows.filter((p) => day(p.published_at) === d);
    const feed = ps.filter((p) => !isStory(p));
    const dr = daily.find((x) => x.day === d);
    return {
      date: d,
      posts: feed.length,
      photos: feed.filter((p) => p.kind === "image").length,
      carousels: feed.filter((p) => p.kind === "carousel").length,
      reels: feed.filter((p) => p.kind === "reel" || p.kind === "video").length,
      videos: feed.filter((p) => p.kind === "video").length,
      shorts: feed.filter((p) => p.kind === "short").length,
      other: feed.filter((p) => ["text", "article", "document", "poll"].includes(String(p.kind))).length,
      stories: ps.filter(isStory).length,
      engagement: sum(feed, engagementOf),
      postReach: sum(feed, (p) => p.reach),
      postViews: sum(feed, (p) => p.views),
      impressions: sum(feed, (p) => p.impressions) || (dr?.impressions ?? 0),
      reach: dr?.reach ?? null,
      views: dr?.views ?? null,
      followers: dr?.followers ?? null,
      followersGained: dr?.followers_gained ?? null,
    };
  });
}

/** A comparison row (Instagram Comparison): own accounts and competitors side by side, with change vs the previous period. */
export function comparisonRow(account: { account_id: string; username: string; name: string; avatar: string; own: boolean }, posts: PostRow[], daily: DailyRow[], r: Range) {
  const calc = (range: Range) => {
    const ps = posts.filter((p) => !isStory(p) && inRange(p.published_at, range));
    const likes = sum(ps, (p) => p.likes), comments = sum(ps, (p) => p.comments);
    const engagement = likes + comments; // saves / shares aren't public for competitors: compare like with like
    const f = followerStats(daily, range);
    return { posts: ps.length, likes, comments, engagement, followers: f.followers, following: f.following, added: f.added, er: f.followers ? pct(engagement, f.followers) : null };
  };
  const now = calc(r), before = calc(previousRange(r));
  const ch = (k: keyof typeof now) => change(n(now[k] as number | null), n(before[k] as number | null));
  return {
    ...account,
    ...now,
    change: { posts: ch("posts"), likes: ch("likes"), comments: ch("comments"), engagement: ch("engagement"), er: ch("er"), followers: ch("followers"), following: ch("following"), added: ch("added") },
  };
}

/** CSV text of rows (header from the first row's keys or the given columns). */
export function toCsv(rows: Record<string, unknown>[], columns?: { key: string; label: string }[]): string {
  const cols = columns ?? Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }));
  const esc = (v: unknown) => {
    const s = v == null ? "" : Array.isArray(v) ? v.join(", ") : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map((c) => esc(c.label)).join(","), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(","))].join("\n");
}
