import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { comparisonRow, engagementOf, instagramDashboard, previousRange, type DailyRow, type Network, type PostRow, type Range } from "./model";

/** Social analytics reads (server). Ranges are whole UTC days. */
export type SaAccount = { account_id: string; username: string; name: string; avatar: string; own: boolean; last_collected_at: string | null; last_error: string | null };

const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

export async function listAccounts(projectId: string, network = "instagram"): Promise<SaAccount[]> {
  const rows = await query<SaAccount>(
    "SELECT account_id, username, name, avatar, own, last_collected_at, last_error FROM cx_sa_accounts WHERE project_id=$1 AND network=$2 ORDER BY own DESC, lower(COALESCE(NULLIF(name,''),username))",
    [projectId, network],
  );
  return rows.map((r) => ({ ...r, last_collected_at: iso(r.last_collected_at) }));
}

async function posts(projectId: string, accountIds: string[], r: Range, network: Network = "instagram"): Promise<PostRow[]> {
  const rows = await query<PostRow & { published_at: string | null }>(
    `SELECT post_id, account_id, kind, caption, media_url, thumb_url, permalink, published_at, likes, comments, saves, shares, reach, views, interactions,
            replies, taps_forward, taps_back, exits, follows, profile_visits, tags, impressions, clicks
       FROM cx_sa_posts WHERE project_id=$1 AND network=$5 AND account_id = ANY($2) AND published_at >= $3::date AND published_at < $4::date + 1
      ORDER BY published_at DESC`,
    [projectId, accountIds, r.from, r.to, network],
  );
  return rows.map((p) => ({ ...p, published_at: iso(p.published_at), tags: Array.isArray(p.tags) ? p.tags : [] }));
}

async function daily(projectId: string, accountIds: string[], r: Range, network: Network = "instagram"): Promise<DailyRow[]> {
  // Back to 60 days before the range so "total followers" finds the last known count.
  const rows = await query<DailyRow & { day: string }>(
    `SELECT account_id, to_char(day,'YYYY-MM-DD') AS day, followers, following, media_count, reach, views, accounts_engaged, interactions, profile_views, followers_gained,
            impressions, clicks, likes, comments, shares, extra
       FROM cx_sa_daily WHERE project_id=$1 AND network=$5 AND account_id = ANY($2) AND day >= $3::date - 60 AND day <= $4::date ORDER BY day`,
    [projectId, accountIds, r.from, r.to, network],
  );
  return rows;
}

/** The Instagram dashboard of one account for a period, with the previous period for comparison. */
export async function accountDashboard(projectId: string, accountId: string, r: Range, network: Network = "instagram") {
  const [acc] = (await listAccounts(projectId, network)).filter((a) => a.account_id === accountId);
  if (!acc) throw new AppError("This account isn't collected for this brand yet.", 404);
  const prev = previousRange(r);
  const [p, pp, d] = await Promise.all([posts(projectId, [accountId], r, network), posts(projectId, [accountId], prev, network), daily(projectId, [accountId], { from: prev.from, to: r.to }, network)]);
  return { account: acc, network, range: r, previous: prev, now: instagramDashboard(p, d, r, network), before: instagramDashboard(pp, d, prev, network), posts: p, daily: d };
}

/** Instagram Comparison: every collected account (own and competitors) side by side. */
export async function comparison(projectId: string, r: Range, accountIds?: string[], network: Network = "instagram") {
  const accounts = (await listAccounts(projectId, network)).filter((a) => !accountIds?.length || accountIds.includes(a.account_id));
  if (!accounts.length) return { rows: [], series: [] as { date: string; [k: string]: number | string | null }[] };
  const ids = accounts.map((a) => a.account_id);
  const prev = previousRange(r);
  const [p, d] = await Promise.all([posts(projectId, ids, { from: prev.from, to: r.to }, network), daily(projectId, ids, { from: prev.from, to: r.to }, network)]);
  const rows = accounts.map((a) => comparisonRow(a, p.filter((x) => x.account_id === a.account_id), d.filter((x) => x.account_id === a.account_id), r));
  // Followers over time: one column per account.
  const days = [...new Set(d.filter((x) => x.day >= r.from && x.day <= r.to && x.followers != null).map((x) => x.day))].sort();
  const series = days.map((day) => Object.fromEntries([["date", day], ...accounts.map((a) => [a.account_id, d.find((x) => x.account_id === a.account_id && x.day === day)?.followers ?? null])]));
  return { rows, series };
}

/** The posts behind a click: a day, a content type, stories or the whole period; sorted for the drawer. */
export async function drillPosts(projectId: string, accountIds: string[], r: Range, f: { day?: string; kind?: string; stories?: boolean; sort?: string; q?: string }, network: Network = "instagram") {
  let list = await posts(projectId, accountIds, f.day ? { from: f.day, to: f.day } : r, network);
  if (f.stories) list = list.filter((p) => p.kind === "story");
  // Chart segments: "reel" covers Instagram videos (and Facebook videos), "other" text / link posts, "posts" every post.
  else if (f.kind && f.kind !== "posts") list = list.filter((p) => (f.kind === "reel" ? p.kind === "reel" || p.kind === "video" : f.kind === "other" ? ["text", "article", "document", "poll"].includes(String(p.kind)) : p.kind === f.kind));
  else if (f.kind === "posts") list = list.filter((p) => p.kind !== "story");
  else list = list.filter((p) => p.kind !== "story");
  if (f.q) { const q = f.q.toLowerCase(); list = list.filter((p) => p.caption.toLowerCase().includes(q) || p.tags.some((t) => t.toLowerCase().includes(q))); }
  const key = f.sort ?? "date";
  const val = (p: PostRow) => (key === "impressions" ? p.impressions ?? 0 : key === "clicks" ? p.clicks ?? 0 : key === "engagement" ? engagementOf(p) : key === "likes" ? p.likes ?? 0 : key === "comments" ? p.comments ?? 0 : key === "reach" ? p.reach ?? 0 : key === "views" ? p.views ?? 0 : Date.parse(p.published_at ?? "") || 0);
  return list.sort((a, b) => val(b) - val(a));
}

/** Content bucket tags on a post (Top Posts → Add tags). */
export async function setPostTags(projectId: string, postId: string, tags: string[]) {
  const clean = [...new Set(tags.map((t) => t.trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean))].slice(0, 12);
  await query("UPDATE cx_sa_posts SET tags=$3::jsonb WHERE project_id=$1 AND post_id=$2", [projectId, postId, JSON.stringify(clean)]);
  return clean;
}

/** Period from ?from=&to= or ?days= (default: last 7 days, like the reference). */
export function readRange(sp: Record<string, string | string[] | undefined>): Range & { days: number | null } {
  const g = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const ok = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (ok(g("from")) && ok(g("to")) && g("from") <= g("to")) return { from: g("from"), to: g("to"), days: null };
  const days = [7, 14, 30, 90].includes(Number(g("days"))) ? Number(g("days")) : 7;
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return { from, to, days };
}
