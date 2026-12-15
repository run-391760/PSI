import { requireUser } from "@/lib/auth";
import { getCxBrand } from "@/lib/cx/context";
import { query } from "@/lib/db";
import { comparison, drillPosts } from "@/lib/cx/social-analytics/data";
import { engagementOf, isNetwork, KIND_LABEL, toCsv } from "@/lib/cx/social-analytics/model";

export const dynamic = "force-dynamic";

/**
 * Social analytics downloads (CSV): ?kind=posts | stories | daily | compare, with brand, accounts (comma list),
 * from, to and the same filters as the side panel (day, type, sort, q).
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const sp = new URL(req.url).searchParams;
    const project = await getCxBrand(user.id, sp.get("brand") ?? "");
    const ok = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
    const from = sp.get("from"), to = sp.get("to");
    if (!ok(from) || !ok(to)) return new Response("Choose a period.", { status: 400 });
    const r = { from: from!, to: to! };
    const accounts = (sp.get("accounts") ?? "").split(",").filter(Boolean).slice(0, 20);
    const kind = sp.get("kind") ?? "posts";
    const n = sp.get("network");
    const network = isNetwork(n) ? n : "instagram";
    let csv = "";
    if (kind === "compare") {
      const c = await comparison(project.id, r, accounts.length ? accounts : undefined, network);
      csv = toCsv(c.rows.map((x) => ({ profile: x.name || x.username, username: x.username, own: x.own ? "yes" : "no", posts: x.posts, likes: x.likes, comments: x.comments, engagement: x.engagement, er: x.er, followers: x.followers, following: x.following, added: x.added })),
        [{ key: "profile", label: "Profile" }, { key: "username", label: "Username" }, { key: "own", label: "Own account" }, { key: "posts", label: "Posts" }, { key: "likes", label: "Likes" }, { key: "comments", label: "Comments" }, { key: "engagement", label: "Engagement" }, { key: "er", label: "Engagement as % of followers" }, { key: "followers", label: "Followers" }, { key: "following", label: "Following" }, { key: "added", label: "Followers added" }]);
    } else if (kind === "daily") {
      const rows = await query<Record<string, unknown>>(
        `SELECT COALESCE(NULLIF(a.name,''),a.username) AS account, to_char(d.day,'YYYY-MM-DD') AS day, d.followers, d.followers_gained, d.following, d.reach, d.views, d.impressions, d.clicks, d.likes, d.comments, d.shares, d.accounts_engaged, d.interactions, d.profile_views
           FROM cx_sa_daily d JOIN cx_sa_accounts a ON a.project_id=d.project_id AND a.network=d.network AND a.account_id=d.account_id
          WHERE d.project_id=$1 AND d.network=$5 AND ($2::text[] = '{}' OR d.account_id = ANY($2)) AND d.day BETWEEN $3::date AND $4::date ORDER BY a.username, d.day`,
        [project.id, accounts, r.from, r.to, network],
      );
      csv = toCsv(rows);
    } else {
      const list = await drillPosts(project.id, accounts, r, { day: ok(sp.get("day")) ? sp.get("day")! : undefined, kind: sp.get("type") ?? undefined, stories: kind === "stories", sort: sp.get("sort") ?? undefined, q: sp.get("q") ?? undefined }, network);
      csv = toCsv(list.map((p) => ({ ...p, type: KIND_LABEL[p.kind] ?? p.kind, engagement: engagementOf(p), date: p.published_at })), [
        { key: "date", label: "Date" }, { key: "type", label: "Type" }, { key: "caption", label: "Caption" }, { key: "permalink", label: "Link" },
        { key: "likes", label: "Likes" }, { key: "comments", label: "Comments" }, { key: "saves", label: "Saves" }, { key: "shares", label: "Shares" }, { key: "engagement", label: "Engagement" },
        { key: "reach", label: "Reach" }, { key: "views", label: "Views" }, { key: "impressions", label: "Impressions" }, { key: "clicks", label: "Clicks" }, { key: "interactions", label: "Total interactions" },
        ...(kind === "stories" ? [{ key: "replies", label: "Replies" }, { key: "taps_forward", label: "Taps forward" }, { key: "taps_back", label: "Taps back" }, { key: "exits", label: "Exits" }, { key: "follows", label: "Follows" }, { key: "profile_visits", label: "Profile visits" }] : []),
        { key: "tags", label: "Content bucket" },
      ]);
    }
    const name = `${network}-${kind}-${r.from}-to-${r.to}.csv`;
    return new Response(`﻿${csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"` } });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "Export failed", { status: 400 });
  }
}
