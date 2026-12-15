import { query } from "@/lib/db";

/**
 * Profile photos for Instagram and Facebook contacts (their comments and messages don't carry one), looked up a
 * few at a time on the inbox's 5-minute chain with the brand's own Page / Instagram token:
 * - Instagram: the messaging profile (`profile_pic`, for people who messaged the account), else Business
 *   Discovery by username (business and creator accounts only; personal accounts keep their initials);
 * - Facebook: the Messenger profile (`profile_pic`), else the public picture when it isn't the default silhouette.
 * Photo links expire, so found photos refresh every 3 days; contacts without one are retried weekly.
 * LinkedIn (from the comment when LinkedIn includes it), YouTube and X photos arrive with the item itself.
 */
type Obj = Record<string, any>;
const https = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v : null);

/** The photo URL from the lookups' answers, in order of preference (pure). */
export function pickPhoto(profile: Obj | null, fallback: Obj | null): string | null {
  return https(profile?.profile_pic) ?? https(fallback?.business_discovery?.profile_picture_url) ?? (fallback?.data?.is_silhouette ? null : https(fallback?.data?.url));
}

export async function refreshContactPhotos(projectId: string, limit = 15) {
  const { graph, metaToken } = await import("./social");
  const chans = await query<{ kind: string; project_id: string; config: Obj | null; secret_enc: string | null }>(
    "SELECT kind, project_id, config, secret_enc FROM cx_channels WHERE project_id=$1 AND kind IN ('instagram','facebook') AND status<>'paused' ORDER BY created_at",
    [projectId],
  );
  const tokens = new Map<string, { token: string; account: string }>();
  for (const ch of chans) {
    if (tokens.has(ch.kind)) continue;
    const token = await metaToken(ch, ch.kind as "instagram" | "facebook").catch(() => null);
    if (token) tokens.set(ch.kind, { token, account: String(ch.config?.accountId ?? "") });
  }
  if (!tokens.size) return 0;
  const rows = await query<{ id: string; handles: Record<string, string>; attributes: Record<string, string> | null }>(
    `SELECT id, handles, attributes FROM cx_contacts
      WHERE project_id=$1 AND (handles ? 'instagram' OR handles ? 'facebook')
        AND (avatar_at IS NULL OR (COALESCE(avatar_url,'')='' AND avatar_at < now() - interval '7 days') OR (COALESCE(avatar_url,'')<>'' AND avatar_at < now() - interval '3 days'))
      ORDER BY last_seen DESC NULLS LAST LIMIT $2`,
    [projectId, limit],
  );
  let found = 0;
  for (const c of rows) {
    const kind = c.handles.instagram ? "instagram" : "facebook";
    const t = tokens.get(kind);
    if (!t) continue;
    const id = encodeURIComponent(c.handles[kind]);
    const profile = await graph(`${id}?fields=profile_pic`, t.token).catch(() => null);
    let fallback: Obj | null = null;
    if (!https(profile?.profile_pic)) {
      const user = String(c.attributes?.username ?? "").replace(/^@/, "");
      fallback = kind === "instagram"
        ? (user && /^[\w.]{1,30}$/.test(user) && t.account ? await graph(`${encodeURIComponent(t.account)}?fields=${encodeURIComponent(`business_discovery.username(${user}){profile_picture_url}`)}`, t.token).catch(() => null) : null)
        : await graph(`${id}/picture?type=large&redirect=false`, t.token).catch(() => null);
    }
    const photo = pickPhoto(profile, fallback);
    if (photo) found++;
    await query("UPDATE cx_contacts SET avatar_url=$2, avatar_at=now() WHERE id=$1", [c.id, photo ?? ""]);
  }
  return found;
}
