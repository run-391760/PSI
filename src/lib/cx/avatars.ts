import { query } from "@/lib/db";
import { mastodonAccount } from "./listening/connectors";

/**
 * Profile photos for every social network, so cards show the account's own picture instead of initials:
 * the brand's connected inbox profiles (Omni-Channel Setup) and the profiles it tracks (More Social Profiles).
 *
 * Most networks hand out time-limited CDN links (LinkedIn, Instagram, X, WhatsApp), so photos are refreshed when
 * missing or older than REFRESH_DAYS rather than fetched once. Facebook's public Page picture URL never expires
 * and needs no call (see profileAvatar). Every lookup is cosmetic: it returns null instead of throwing, and a
 * card falls back to initials.
 */
type Obj = Record<string, any>;
export const REFRESH_DAYS = 3;

/** An https image URL from an API field (Reddit HTML-escapes its icon URLs), else null. Pure; fixture-tested. */
export function photoUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const u = v.replace(/&amp;/g, "&").trim();
  return /^https:\/\/\S+$/.test(u) ? u : null;
}

/** X serves a 48px "_normal" image by default; the 400px one is the same URL with another suffix. Pure. */
export const xLargePhoto = (u: string) => u.replace(/_normal(\.\w+)$/, "_400x400$1");

async function json(url: string, init: RequestInit = {}): Promise<Obj | null> {
  try {
    const r = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "NerveSignal/1.0", Accept: "application/json", ...(init.headers ?? {}) } });
    return r.ok ? ((await r.json()) as Obj) : null;
  } catch {
    return null;
  }
}

/** Photo of a public profile the brand tracks, by network. Null when the network or its key is unavailable. */
export async function socialProfilePhoto(network: string, handle: string, externalId = "", loadMastodon = mastodonAccount): Promise<string | null> {
  const h = handle.replace(/^@/, "").trim();
  try {
    switch (network) {
      case "bluesky":
        return photoUrl((await json(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(externalId || h)}`))?.avatar);
      case "mastodon": {
        const [user, instance = "mastodon.social"] = h.split("@");
        return photoUrl((await loadMastodon(user, instance))?.avatar);
      }
      case "youtube": {
        const key = process.env.YOUTUBE_API_KEY?.trim();
        if (!key) return null;
        const id = externalId || (/^UC[\w-]{22}$/.test(h) ? h : "");
        const q = id ? `id=${encodeURIComponent(id)}` : `forHandle=${encodeURIComponent(`@${h}`)}`;
        const d = await json(`https://www.googleapis.com/youtube/v3/channels?part=snippet&${q}&key=${encodeURIComponent(key)}`);
        const t = d?.items?.[0]?.snippet?.thumbnails;
        return photoUrl(t?.medium?.url ?? t?.default?.url);
      }
      case "reddit": {
        if (!process.env.REDDIT_CLIENT_ID || !process.env.REDDIT_CLIENT_SECRET) return null;
        const { redditAuth } = await import("@/lib/cx/listening/connectors");
        const token = await redditAuth();
        const path = /^r\//i.test(h) ? `/r/${encodeURIComponent(h.slice(2))}/about` : `/user/${encodeURIComponent(h.replace(/^u\//i, ""))}/about`;
        const d = (await json(`https://oauth.reddit.com${path}?raw_json=1`, { headers: { Authorization: `Bearer ${token}` } }))?.data;
        return photoUrl(d?.community_icon) ?? photoUrl(d?.icon_img) ?? photoUrl(d?.snoovatar_img);
      }
      case "x": {
        const { xAuthConfigured, xBearerToken } = await import("@/lib/cx/x-auth");
        if (!xAuthConfigured()) return null;
        const d = await json(`https://api.x.com/2/users/by/username/${encodeURIComponent(h)}?user.fields=profile_image_url`, { headers: { Authorization: `Bearer ${await xBearerToken()}` } });
        const u = photoUrl(d?.data?.profile_image_url);
        return u ? xLargePhoto(u) : null;
      }
      case "linkedin": {
        const token = process.env.LINKEDIN_ACCESS_TOKEN?.trim();
        if (!token) return null;
        const { organizationLogo } = await import("@/lib/cx/inbox/linkedin");
        return await organizationLogo(externalId || h, token);
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/** Fill or refresh tracked-profile photos (missing, or older than REFRESH_DAYS); `id` limits it to one profile. */
export async function refreshSocialProfileAvatars(projectId: string, id?: string) {
  const rows = await query<{ id: string; network: string; handle: string; external_id: string }>(
    `SELECT id, network, handle, external_id FROM cx_settings_social_profiles
      WHERE project_id=$1 AND active AND ($2::text IS NULL OR id=$2)
        AND (avatar_url='' OR avatar_at IS NULL OR avatar_at < now() - interval '${REFRESH_DAYS} days')
      ORDER BY (avatar_url='') DESC, avatar_at NULLS FIRST LIMIT 25`,
    [projectId, id ?? null],
  );
  let updated = 0;
  for (const r of rows) {
    const url = await socialProfilePhoto(r.network, r.handle, r.external_id);
    // A miss still records the attempt, so an account without a photo is not re-asked on every run.
    await query("UPDATE cx_settings_social_profiles SET avatar_url=COALESCE($2, avatar_url), avatar_at=now() WHERE id=$1", [r.id, url]);
    if (url) updated++;
  }
  return updated;
}

/**
 * Fill or refresh connected inbox profiles' photos (cx_channels.config.avatar): Instagram account picture,
 * LinkedIn page logo, WhatsApp business photo. Facebook needs none (its Page picture URL is permanent).
 */
export async function refreshChannelAvatars(projectId: string, channelId?: string) {
  const stale = new Date(Date.now() - REFRESH_DAYS * 86_400_000).toISOString();
  const rows = await query<{ id: string; kind: string; config: Obj | null; secret_enc: string | null; project_id: string }>(
    `SELECT id, kind, config, secret_enc, project_id FROM cx_channels
      WHERE project_id=$1 AND kind IN ('instagram','linkedin','whatsapp') AND status<>'paused' AND ($3::text IS NULL OR id=$3)
        AND (config->>'avatarAt' IS NULL OR config->>'avatarAt' < $2)
      ORDER BY (config->>'avatar') NULLS FIRST LIMIT 20`,
    [projectId, stale, channelId ?? null],
  );
  let updated = 0;
  for (const ch of rows) {
    const accountId = String(ch.config?.accountId ?? "");
    if (!accountId) continue;
    let url: string | null = null;
    try {
      if (ch.kind === "instagram") {
        const { graph, metaToken } = await import("@/lib/cx/inbox/social");
        const token = await metaToken({ ...ch, config: ch.config ?? {} }, "instagram");
        if (token) url = photoUrl((await graph(`${encodeURIComponent(accountId)}?fields=profile_picture_url`, token)).profile_picture_url);
      } else if (ch.kind === "linkedin") {
        const { organizationLogo, tokenFor } = await import("@/lib/cx/inbox/linkedin");
        const token = await tokenFor({ ...ch, config: ch.config ?? {} });
        if (token) url = await organizationLogo(accountId, token);
      } else if (ch.kind === "whatsapp") {
        const token = process.env.WHATSAPP_TOKEN?.trim();
        const { metaGraphUrl } = await import("@/lib/cx/channels");
        if (token) url = photoUrl((await json(`${metaGraphUrl()}/${encodeURIComponent(accountId)}/whatsapp_business_profile?fields=profile_picture_url`, { headers: { Authorization: `Bearer ${token}` } }))?.data?.[0]?.profile_picture_url);
      }
    } catch {
      url = null; // token or permission problem: keep the current photo or initials
    }
    const patch = url ? { avatar: url, avatarAt: new Date().toISOString() } : { avatarAt: new Date().toISOString() };
    await query("UPDATE cx_channels SET config = COALESCE(config,'{}'::jsonb) || $2::jsonb WHERE id=$1", [ch.id, JSON.stringify(patch)]);
    if (url) updated++;
  }
  return updated;
}
