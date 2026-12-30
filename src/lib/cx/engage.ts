import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";

/**
 * Engage from the platform itself: like a post / comment, or reply to it, as the brand's own profile on that
 * network. The profile is the one set in Publishing → Channels & roles (cx_pub_accounts), falling back to the
 * connected inbox profile (Facebook Page, LinkedIn page) where the network shares it.
 *
 * What each network's API allows apps to do:
 * - Facebook: a Page likes and comments on its own posts' comments and on posts that tag it.
 * - LinkedIn: an organization reacts (LIKE) to and comments on posts and comments (Community Management API).
 * - YouTube: like (rate) a VIDEO and reply to videos and comments with an OAuth token (youtube.force-ssl).
 *   YouTube's API has no way to like a comment.
 * - X: like and reply with the account's user-context token (likes.write, tweet.write).
 * - Instagram: no like endpoint exists for apps; replies go through the inbox (comments) instead.
 */
import { engageSupport, type EngageTarget } from "./engage-support";
export { engageSupport, type EngageTarget } from "./engage-support";

async function http(url: string, init: RequestInit & { json?: unknown } = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { ...(init.json !== undefined ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  let j: Record<string, any> = {};
  try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!r.ok) {
    const msg = j.error?.message ?? j.detail ?? j.title ?? j.message ?? (Array.isArray(j.errors) ? j.errors[0]?.message : null) ?? `HTTP ${r.status}`;
    throw new AppError(`${r.status === 401 || r.status === 403 ? "The profile's token was refused" : "The network refused"}: ${String(msg).slice(0, 240)}`, 400);
  }
  return j;
}

const NEED = {
  youtube: "Connect the YouTube channel with Google (Settings → Omni-Channel Setup → Add profile → YouTube) to like and reply as your channel.",
  x: "Connect the X account (Settings → Omni-Channel Setup → X → Connect with X) to like and reply as your account. A token pasted in Publishing → Channels & roles works too, but X expires those after about two hours.",
  facebook: "Connect the Facebook Page (Omni-Channel Setup or Publishing → Channels & roles) to act as the Page.",
  linkedin: "Connect the LinkedIn page (Omni-Channel Setup or Publishing → Channels & roles) to act as the page.",
};

async function creds(projectId: string, network: "facebook" | "linkedin" | "x" | "youtube") {
  if (network === "youtube") {
    const { youtubeUploadToken } = await import("@/lib/cx/publishing/data");
    const token = await youtubeUploadToken(projectId);
    if (!token) throw new AppError(NEED.youtube, 400);
    return { token, externalId: "" };
  }
  const { credsFor } = await import("@/lib/cx/publishing/data");
  const c = await credsFor(projectId, network);
  if (!c?.token || c.appOnly) throw new AppError(NEED[network], 400);
  return c;
}

/** The brand profile that acts on each network (its label in Publishing), for "Acting as …" in the UI. */
export async function actingProfiles(projectId: string): Promise<Record<string, string>> {
  const rows = await query<{ kind: string; label: string; external_id: string }>("SELECT kind, label, external_id FROM cx_pub_accounts WHERE project_id=$1", [projectId]);
  return Object.fromEntries(rows.map((r) => [r.kind, r.label || r.external_id]));
}

/** The network's own reason, not "Something went wrong": a refused token or permission needs a person to fix it. */
async function plainErrors<T>(network: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError) throw e;
    const name = network === "x" ? "X" : network === "linkedin" ? "LinkedIn" : network === "youtube" ? "YouTube" : network === "facebook" ? "Facebook" : network;
    throw new AppError(`${name} refused: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400), 400);
  }
}

/** Like as the brand. Returns the profile acted as. */
export const likeItem = (projectId: string, t: EngageTarget) => plainErrors(t.network, () => likeItemRaw(projectId, t));
async function likeItemRaw(projectId: string, t: EngageTarget): Promise<{ as: string }> {
  const s = engageSupport(t);
  if (!s.like) throw new AppError(s.why ?? "This item cannot be liked from the platform.", 400);
  switch (t.network) {
    case "facebook": {
      const { metaGraphUrl } = await import("@/lib/cx/channels");
      const c = await creds(projectId, "facebook");
      await http(`${metaGraphUrl()}/${encodeURIComponent(t.id)}/likes?access_token=${encodeURIComponent(c.token)}`, { method: "POST" });
      return { as: "your Facebook Page" };
    }
    case "linkedin": {
      const { li } = await import("@/lib/cx/inbox/linkedin");
      const c = await creds(projectId, "linkedin");
      const actor = c.externalId.startsWith("urn:li:") ? c.externalId : `urn:li:organization:${c.externalId}`;
      await li(`reactions?actor=${encodeURIComponent(actor)}`, c.token, { method: "POST", body: { root: t.id, reactionType: "LIKE" } });
      return { as: "your LinkedIn page" };
    }
    case "youtube": {
      const c = await creds(projectId, "youtube");
      await http(`https://www.googleapis.com/youtube/v3/videos/rate?id=${encodeURIComponent(t.id.slice(6))}&rating=like`, { method: "POST", headers: { authorization: `Bearer ${c.token}` } });
      return { as: "your YouTube channel" };
    }
    case "x": {
      const c = await creds(projectId, "x");
      const me = c.externalId && /^\d+$/.test(c.externalId) ? c.externalId : String((await http("https://api.x.com/2/users/me", { headers: { authorization: `Bearer ${c.token}` } })).data?.id ?? "");
      if (!me) throw new AppError("Could not tell which X account the token belongs to.", 400);
      await http(`https://api.x.com/2/users/${me}/likes`, { method: "POST", headers: { authorization: `Bearer ${c.token}` }, json: { tweet_id: t.id } });
      return { as: await xActingAs(projectId) };
    }
  }
  throw new AppError("This item cannot be liked from the platform.", 400);
}

/** Reply / comment as the brand (YouTube and X; Facebook and LinkedIn replies go through the inbox composer). */
export const replyItem = (projectId: string, t: EngageTarget, text: string) => plainErrors(t.network, () => replyItemRaw(projectId, t, text));
async function replyItemRaw(projectId: string, t: EngageTarget, text: string): Promise<{ as: string; url: string | null; id?: string | null }> {
  const body = text.trim();
  if (!body) throw new AppError("Write a reply.", 400);
  if (!engageSupport(t).reply) throw new AppError(engageSupport(t).why ?? "Replies are not available here.", 400);
  if (t.network === "youtube") {
    const c = await creds(projectId, "youtube");
    const auth = { authorization: `Bearer ${c.token}` };
    if (t.id.startsWith("video:")) {
      const vid = t.id.slice(6);
      await http("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet", { method: "POST", headers: auth, json: { snippet: { videoId: vid, topLevelComment: { snippet: { textOriginal: body.slice(0, 10000) } } } } });
      return { as: "your YouTube channel", url: `https://www.youtube.com/watch?v=${vid}` };
    }
    await http("https://www.googleapis.com/youtube/v3/comments?part=snippet", { method: "POST", headers: auth, json: { snippet: { parentId: t.id.slice(8), textOriginal: body.slice(0, 10000) } } });
    return { as: "your YouTube channel", url: null };
  }
  if (t.network === "x") {
    const c = await creds(projectId, "x");
    // X refuses anything over 280 characters outright; truncating an agent's answer and calling it sent
    // would be worse than refusing, so the caller is told the real length.
    if (body.length > X_LIMIT) throw new AppError(`X posts are limited to ${X_LIMIT} characters and this reply is ${body.length}. Shorten it by ${body.length - X_LIMIT}.`, 400);
    const j = await http("https://api.x.com/2/tweets", { method: "POST", headers: { authorization: `Bearer ${c.token}` }, json: { text: body, reply: { in_reply_to_tweet_id: t.id } } });
    const id = j.data?.id ? String(j.data.id) : null;
    return { as: await xActingAs(projectId), url: id ? `https://x.com/i/web/status/${id}` : null, id };
  }
  throw new AppError("Reply to Facebook and LinkedIn items from the inbox (open the ticket).", 400);
}

/** X's own hard limit on a post. */
export const X_LIMIT = 280;

/**
 * Which X account a reply actually went out as. "your X account" hides exactly the mistake worth catching —
 * a pasted token belonging to someone's personal account — so the handle is named whenever it is known.
 */
async function xActingAs(projectId: string): Promise<string> {
  const [link] = await query<{ username: string }>("SELECT username FROM cx_x_links WHERE project_id=$1", [projectId]).catch(() => []);
  return link?.username ? `@${link.username}` : "your X account";
}

const NETWORK_NAME: Record<string, string> = { facebook: "Facebook", linkedin: "LinkedIn", youtube: "YouTube", x: "X", instagram: "Instagram" };
/**
 * Activity history for an engagement: an event on the ticket (its History tab), the mention marked actioned,
 * and an audit-log entry under the person who did it.
 */
export async function recordEngagement(projectId: string, user: { id: string; name: string }, ref: { ticketId?: string; mentionId?: string }, action: "like" | "reply", network: string, as: string) {
  const [m] = ref.mentionId ? await query<{ ticket_id: string | null }>("SELECT ticket_id FROM cx_mentions WHERE id=$1 AND project_id=$2", [ref.mentionId, projectId]) : [];
  const ticketId = ref.ticketId || m?.ticket_id || null;
  const what = `${action === "like" ? "liked" : "replied to"} the ${ref.mentionId ? "mention" : "post / comment"} on ${NETWORK_NAME[network] ?? network} as ${as}`;
  if (ticketId) {
    const { logEvent } = await import("@/lib/cx/inbox/store");
    await logEvent(query, ticketId, user.name, action === "like" ? "liked" : "engaged", what);
    await query("UPDATE cx_tickets SET updated_at=now() WHERE id=$1 AND project_id=$2", [ticketId, projectId]);
  }
  if (ref.mentionId) await query("UPDATE cx_mentions SET status='actioned' WHERE id=$1 AND project_id=$2 AND status<>'ignored'", [ref.mentionId, projectId]);
  const { audit } = await import("@/lib/cx/admin/audit");
  await audit(projectId, user, `engage.${action}`, ticketId ? `ticket:${ticketId}` : `mention:${ref.mentionId}`, what).catch(() => {});
}

/** The engage target of a listening mention. */
export async function mentionTarget(projectId: string, mentionId: string): Promise<EngageTarget> {
  const [m] = await query<{ source: string; external_id: string }>("SELECT source, external_id FROM cx_mentions WHERE id=$1 AND project_id=$2", [mentionId, projectId]);
  if (!m) throw new AppError("Mention not found.", 404);
  return { network: m.source, id: m.external_id };
}

/**
 * The engage target of a ticket: the latest message from the customer (the comment or post itself), or the
 * listening mention the ticket was made from.
 */
export async function ticketTarget(projectId: string, ticketId: string): Promise<EngageTarget> {
  const [t] = await query<{ channel_kind: string; ext: string | null; m_source: string | null; m_ext: string | null }>(
    `SELECT t.channel_kind,
            (SELECT m.external_id FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='in' AND m.external_id IS NOT NULL ORDER BY m.created_at DESC LIMIT 1) AS ext,
            mn.source AS m_source, mn.external_id AS m_ext
       FROM cx_tickets t LEFT JOIN LATERAL (SELECT source, external_id FROM cx_mentions WHERE ticket_id=t.id LIMIT 1) mn ON true
      WHERE t.id=$1 AND t.project_id=$2`,
    [ticketId, projectId],
  );
  if (!t) throw new AppError("Ticket not found.", 404);
  if (t.m_source && t.m_ext) return { network: t.m_source, id: t.m_ext };
  // Inbox message ids: Facebook comment / post ids as-is; LinkedIn comment / share URNs; IG ids (not likeable).
  return { network: t.channel_kind, id: String(t.ext ?? "").replace(/^(tag|review):.*$/, "") };
}
