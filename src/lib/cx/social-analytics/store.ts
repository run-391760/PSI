import { query } from "@/lib/db";

/** Shared writes for the social analytics collectors (any network). Missing values never erase stored ones. */
type V = number | null | undefined;
const DAILY = ["followers", "following", "media_count", "reach", "views", "accounts_engaged", "interactions", "profile_views", "followers_gained", "impressions", "clicks", "likes", "comments", "shares"] as const;
export type DailyValues = Partial<Record<(typeof DAILY)[number], V>> & { extra?: Record<string, number> | null };

export async function saDaily(projectId: string, network: string, account: string, day: string, v: DailyValues) {
  await query(
    `INSERT INTO cx_sa_daily(project_id,network,account_id,day,${DAILY.join(",")},extra) VALUES($1,$2,$3,$4,${DAILY.map((_, i) => `$${i + 5}`).join(",")},$${DAILY.length + 5}::jsonb)
     ON CONFLICT(project_id,network,account_id,day) DO UPDATE SET ${DAILY.map((c) => `${c}=COALESCE(excluded.${c},cx_sa_daily.${c})`).join(", ")},
       extra=CASE WHEN excluded.extra IS NULL THEN cx_sa_daily.extra ELSE COALESCE(cx_sa_daily.extra,'{}'::jsonb) || excluded.extra END`,
    [projectId, network, account, day, ...DAILY.map((c) => (v[c] === undefined ? null : v[c])), v.extra ? JSON.stringify(v.extra) : null],
  );
}

export type PostValues = {
  id: string; kind: string; caption?: string | null; media_url?: string | null; thumb_url?: string | null; permalink?: string | null; published_at?: string | null;
  likes?: V; comments?: V; shares?: V; saves?: V; reach?: V; views?: V; impressions?: V; clicks?: V; interactions?: V; metrics_at?: string | null;
};
const NUMS = ["likes", "comments", "shares", "saves", "reach", "views", "impressions", "clicks", "interactions"] as const;

export async function saPost(projectId: string, network: string, account: string, p: PostValues) {
  await query(
    `INSERT INTO cx_sa_posts(project_id,network,account_id,post_id,kind,caption,media_url,thumb_url,permalink,published_at,${NUMS.join(",")},metrics_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,${NUMS.map((_, i) => `$${i + 11}`).join(",")},$${NUMS.length + 11})
     ON CONFLICT(project_id,network,post_id) DO UPDATE SET kind=excluded.kind, caption=excluded.caption,
       media_url=COALESCE(excluded.media_url,cx_sa_posts.media_url), thumb_url=COALESCE(excluded.thumb_url,cx_sa_posts.thumb_url),
       permalink=COALESCE(excluded.permalink,cx_sa_posts.permalink), published_at=COALESCE(excluded.published_at,cx_sa_posts.published_at),
       ${NUMS.map((c) => `${c}=COALESCE(excluded.${c},cx_sa_posts.${c})`).join(", ")}, metrics_at=COALESCE(excluded.metrics_at,cx_sa_posts.metrics_at)`,
    [projectId, network, account, p.id, p.kind, (p.caption ?? "").slice(0, 4000), p.media_url ?? null, p.thumb_url ?? null, p.permalink ?? null, p.published_at ?? null,
      ...NUMS.map((c) => p[c] ?? null), p.metrics_at ?? null],
  );
}

/** Register an own account (listed at once, before its first collection). */
export async function saAccount(projectId: string, network: string, account: string, v: { name?: string; username?: string; avatar?: string | null; channelId?: string | null }) {
  await query(
    `INSERT INTO cx_sa_accounts(project_id,network,account_id,own,username,name,avatar,channel_id) VALUES($1,$2,$3,true,$4,$5,$6,$7)
     ON CONFLICT(project_id,network,account_id) DO UPDATE SET own=true,
       username=CASE WHEN $4<>'' THEN $4 ELSE cx_sa_accounts.username END, name=CASE WHEN $5<>'' THEN $5 ELSE cx_sa_accounts.name END,
       avatar=COALESCE(NULLIF($6,''),cx_sa_accounts.avatar), channel_id=COALESCE($7,cx_sa_accounts.channel_id)`,
    [projectId, network, account, v.username ?? "", v.name ?? "", v.avatar ?? "", v.channelId ?? null],
  );
}

export async function saFinish(projectId: string, network: string, account: string, errors: string[], history: boolean) {
  await query(
    "UPDATE cx_sa_accounts SET last_collected_at=now(), last_error=$4, history_at=CASE WHEN $5 THEN now() ELSE history_at END WHERE project_id=$1 AND network=$2 AND account_id=$3",
    [projectId, network, account, errors.join("; ").slice(0, 600) || null, history],
  );
}
