import { query } from "@/lib/db";
import { graph, metaToken } from "@/lib/cx/inbox/social";
import { mapInstagramHashtag, type RawMention } from "./connectors";

/**
 * Instagram Hashtag Search for the Listening module (server). Discovers public Business/Creator posts
 * that use the brand's hashtags, "as" the brand's connected IG business account.
 *
 * Meta limits (surface honestly, don't paper over): needs Instagram Hashtag Search approved in App
 * Review, returns public business/creator posts only, caps at 30 unique hashtags per 7 days per IG user,
 * and gives no comment text (only like/comment counts). resolved tag->id pairs are cached in
 * cx_ig_hashtags so repeat runs don't burn the weekly quota.
 */

type ChannelRow = { id: string; project_id: string; config: Record<string, unknown> | null; secret_enc: string | null };

/** The brand's connected IG business account id + a usable Page token, or null when none is connected. */
export async function resolveIgListening(projectId: string): Promise<{ igUserId: string; token: string } | null> {
  const rows = await query<ChannelRow>("SELECT id, project_id, config, secret_enc FROM cx_channels WHERE project_id=$1 AND kind='instagram' AND status<>'paused'", [projectId]);
  for (const ch of rows) {
    const igUserId = String((ch.config as { accountId?: unknown })?.accountId ?? "");
    if (!igUserId) continue;
    const token = await metaToken(ch, "instagram", { envMatchOnly: true });
    if (token) return { igUserId, token };
  }
  return null;
}

/** Resolve a hashtag to its Graph id (cached ~25 days; the id is stable, the 30/7-day cap is on new lookups). */
async function hashtagId(projectId: string, igUserId: string, token: string, tag: string): Promise<string | null> {
  const key = tag.toLowerCase();
  const [cached] = await query<{ hashtag_id: string }>("SELECT hashtag_id FROM cx_ig_hashtags WHERE project_id=$1 AND tag=$2 AND resolved_at > now() - interval '25 days'", [projectId, key]);
  if (cached) return cached.hashtag_id;
  const res = await graph(`ig_hashtag_search?user_id=${encodeURIComponent(igUserId)}&q=${encodeURIComponent(tag)}`, token);
  const id = res.data?.[0]?.id ? String(res.data[0].id) : null;
  if (id) await query("INSERT INTO cx_ig_hashtags(project_id,tag,hashtag_id,resolved_at) VALUES($1,$2,$3,now()) ON CONFLICT(project_id,tag) DO UPDATE SET hashtag_id=excluded.hashtag_id, resolved_at=now()", [projectId, key, id]);
  return id;
}

const MEDIA_FIELDS = "id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count";

/** Recent public posts for each of the brand's hashtags. Throws a clear error when no IG account is connected. */
export async function fetchInstagramHashtags(projectId: string, tags: string[], opts: { max?: number } = {}): Promise<RawMention[]> {
  const auth = await resolveIgListening(projectId);
  if (!auth) throw new Error("Connect an Instagram business account in Settings → Channels to collect hashtag posts.");
  const { igUserId, token } = auth;
  const out: RawMention[] = [];
  for (const raw of tags.slice(0, opts.max ?? 10)) {
    const tag = raw.replace(/^#/, "").trim();
    if (!tag) continue;
    const id = await hashtagId(projectId, igUserId, token, tag);
    if (!id) continue;
    const media = await graph(`${id}/recent_media?user_id=${encodeURIComponent(igUserId)}&fields=${encodeURIComponent(MEDIA_FIELDS)}&limit=25`, token);
    out.push(...mapInstagramHashtag(media, tag));
  }
  return out;
}

/**
 * Another Instagram account's public profile and recent posts, read "as" the brand's connected IG business account
 * through Business Discovery. Works for Business and Creator accounts only; personal and private accounts can't
 * be read by any app. Needs the connected account's token with instagram_basic and pages_read_engagement.
 */
export async function fetchInstagramProfile(projectId: string, handle: string) {
  const username = handle.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "").trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) throw new Error("Enter the Instagram username, e.g. @paruluniversity.");
  const auth = await resolveIgListening(projectId);
  if (!auth) throw new Error("Connect the brand's Instagram business account in Settings → Omni-Channel Setup: competitor profiles are read through it.");
  const fields = `business_discovery.username(${username}){id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count,media.limit(25){id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count}}`;
  const { mapInstagramBusinessDiscovery } = await import("./instagram-discovery");
  try {
    const json = await graph(`${encodeURIComponent(auth.igUserId)}?fields=${encodeURIComponent(fields)}`, auth.token);
    return mapInstagramBusinessDiscovery(json);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Meta answers a personal / private / unknown username with a generic "invalid user id" error.
    if (/110|invalid user id|cannot be found|does not exist|business_discovery/i.test(msg))
      throw new Error(`Instagram can't read @${username}: only public Business or Creator accounts can be analysed (this one is personal, private, or the username is wrong).`);
    if (/permission|OAuthException|\(#10\)|\(#200\)/i.test(msg))
      throw new Error(`Instagram refused: the connected account's token needs instagram_basic and pages_read_engagement. ${msg}`.slice(0, 300));
    throw e;
  }
}
