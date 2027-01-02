import { query } from "@/lib/db";
import { metaGraphUrl } from "@/lib/cx/channels";
import { pickInboxToken } from "@/lib/cx/providers";
import { decryptSecret } from "@/lib/secrets";
import { addInbound, createTicket, logEvent } from "./store";
import { channelSecret, setChannelResult } from "./channels";
import { isOwnSender, ownAccounts, type OwnAccounts } from "./own-accounts";
import type { InboundSocial, PendingMention } from "./webhooks";

type Obj = Record<string, any>;

/**
 * Page access token for a Facebook / Instagram inbox channel: its own token, else the brand's Publishing
 * token for the same Page / IG account, else META_PAGE_ACCESS_TOKEN (see pickInboxToken). `envMatchOnly`
 * (background polling) uses the env token only when META_PAGE_ID / INSTAGRAM_USER_ID names this account,
 * so another brand's tokenless channel is never polled with it.
 */
export async function metaToken(ch: { project_id: string; config: Obj | null; secret_enc: string | null }, kind: "facebook" | "instagram", opts: { envMatchOnly?: boolean } = {}) {
  const accountId = String(ch.config?.accountId ?? "");
  const own = channelSecret(ch);
  const [acc] = !own && accountId ? await query<{ external_id: string; token_enc: string | null }>("SELECT external_id, token_enc FROM cx_pub_accounts WHERE project_id=$1 AND kind=$2 AND external_id=$3", [ch.project_id, kind, accountId]) : [];
  let accToken: string | null = null;
  try {
    accToken = acc?.token_enc ? decryptSecret(acc.token_enc) : null;
  } catch {
    // undecryptable Publishing token (e.g. after an APP_SECRET rotation): fall through to the env token
  }
  const envId = process.env[kind === "instagram" ? "INSTAGRAM_USER_ID" : "META_PAGE_ID"];
  const env = opts.envMatchOnly && envId !== accountId ? { ...process.env, META_PAGE_ACCESS_TOKEN: undefined } : process.env;
  return pickInboxToken(kind, own, accountId, acc ? { externalId: acc.external_id, token: accToken } : null, env);
}

/** GET/POST the Graph API with a Page access token (sent in the body or header, never logged). */
export async function graph(path: string, token: string, post?: Record<string, string> | "DELETE"): Promise<Obj> {
  const del = post === "DELETE";
  if (del) post = undefined;
  const r = await fetch(`${metaGraphUrl()}/${path}`, {
    method: del ? "DELETE" : post ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(post ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: post && typeof post === "object" ? new URLSearchParams(post).toString() : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const d = (await r.json().catch(() => ({}))) as Obj;
  if (!r.ok || d.error) throw new Error(d.error?.message ?? `Graph API ${r.status}`);
  return d;
}

/**
 * Store inbound WhatsApp / Messenger / Instagram messages: the channel is the cx_channels row whose
 * config.accountId equals the phone number id / page id / IG account id. One open ticket per sender.
 */
const permalinks = new Map<string, string>();
/** The public link of an Instagram post or reel (cached per process; null when the token can't read it). */
async function instagramPermalink(ch: { project_id: string; config: Obj | null; secret_enc: string | null }, mediaId: string): Promise<string | null> {
  const hit = permalinks.get(mediaId);
  if (hit) return hit;
  try {
    const token = await metaToken(ch, "instagram");
    if (!token) return null;
    const link = (await graph(`${encodeURIComponent(mediaId)}?fields=permalink`, token)).permalink;
    if (typeof link !== "string" || !link.startsWith("https://")) return null;
    if (permalinks.size > 2000) permalinks.clear();
    permalinks.set(mediaId, link);
    return link;
  } catch {
    return null; // the comment is still stored, just without the post link
  }
}

/** Keep a message's LinkedIn mention / hashtag spans next to it (found by its external id). */
async function saveRich(projectId: string, m: InboundSocial) {
  if (!m.rich?.length || !m.messageId) return;
  await query(
    `INSERT INTO cx_inbox_message_meta(message_id, rich)
       SELECT mm.id, $3::jsonb FROM cx_messages mm JOIN cx_tickets t ON t.id=mm.ticket_id WHERE t.project_id=$1 AND mm.external_id=$2
     ON CONFLICT(message_id) DO UPDATE SET rich=$3::jsonb`,
    [projectId, m.messageId, JSON.stringify(m.rich)],
  );
}

/**
 * The sender's public identity on their contact, for every network: the username the network gave (shown as
 * "@username" under the name) and a real name in place of a placeholder ("LinkedIn member").
 */
async function saveIdentity(projectId: string, m: InboundSocial) {
  if (!m.senderId) return;
  if (m.senderAvatar && /^https:\/\//.test(m.senderAvatar))
    await query("UPDATE cx_contacts SET avatar_url=$4, avatar_at=now() WHERE project_id=$1 AND handles->>$2=$3", [projectId, m.platform, m.senderId, m.senderAvatar.slice(0, 2000)]);
  const username = (m.senderUsername ?? "").replace(/^@/, "").trim().slice(0, 100);
  const placeholder = /^(LinkedIn member|LinkedIn page)$/.test(m.senderName) || !m.senderName;
  if (!username && placeholder) return;
  await query(
    `UPDATE cx_contacts SET
       attributes = CASE WHEN $4<>'' THEN COALESCE(attributes,'{}'::jsonb) || jsonb_build_object('username', $4::text) ELSE attributes END,
       name = CASE WHEN $5<>'' AND (name IS NULL OR name IN ('','LinkedIn member','LinkedIn page')) THEN $5 ELSE name END
     WHERE project_id=$1 AND handles->>$2=$3`,
    [projectId, m.platform, m.senderId, username, placeholder ? "" : m.senderName.slice(0, 200)],
  );
}

/**
 * Store inbound social items as tickets. Each item is stored once per account: a post that tags the same account
 * twice (or is fetched again) is one ticket, while a post that tags several of the brand's accounts gives each
 * account its own ticket, so each can answer. What the brand's own accounts post (replies the team sent, one page
 * tagging another) is never a customer ticket.
 */
export async function storeSocial(items: InboundSocial[]) {
  let stored = 0;
  const own = new Map<string, OwnAccounts>();
  for (const m of items) {
    const [ch] = await query<{ id: string; project_id: string; config: Obj | null; secret_enc: string | null }>("SELECT id,project_id,config,secret_enc FROM cx_channels WHERE kind=$1 AND config->>'accountId'=$2 AND status<>'paused' LIMIT 1", [m.platform, m.accountId]);
    if (!ch) continue;
    const ownKey = `${ch.project_id}:${m.platform}`;
    if (!own.has(ownKey)) own.set(ownKey, await ownAccounts(ch.project_id, m.platform));
    if (isOwnSender(own.get(ownKey)!, { id: m.senderId, username: m.senderUsername })) continue;
    if (m.messageId) {
      const [dupe] = await query("SELECT 1 FROM cx_messages mm JOIN cx_tickets t ON t.id=mm.ticket_id WHERE t.project_id=$1 AND mm.external_id=$2 AND (t.channel_id=$3 OR t.channel_id IS NULL)", [ch.project_id, m.messageId, ch.id]);
      if (dupe) continue;
    }
    if (m.thread) {
      // Instagram comment events carry only the media id: look up the post's link so staff can open it.
      if (m.platform === "instagram" && !m.thread.link && m.thread.mediaId) m.thread.link = await instagramPermalink(ch, m.thread.mediaId);
      // The same post under another of its ids (LinkedIn sends share and activity URNs): one ticket, not two.
      const ids = [...new Set([m.messageId, ...(m.aliases ?? [])].filter(Boolean))];
      if (m.aliases && (await knownPost(ch, ids, m))) continue;
      const ticketId = await storeThreaded(ch, { ...m, thread: m.thread });
      if (!ticketId) continue;
      if (m.aliases) await rememberPost(ch, ids, ticketId);
      await saveRich(ch.project_id, m);
      await saveIdentity(ch.project_id, m);
      stored++;
      continue;
    }
    const [open] = await query<{ id: string }>(
      `SELECT t.id FROM cx_tickets t JOIN cx_contacts c ON c.id=t.contact_id WHERE t.project_id=$1 AND t.channel_kind=$2 AND c.handles->>$2=$3 AND t.status<>'closed' ORDER BY t.updated_at DESC LIMIT 1`,
      [ch.project_id, m.platform, m.senderId],
    );
    const attachments = m.attachments.map((a) => ({ name: a.type, type: a.type, url: a.url }));
    if (open) await addInbound(ch.project_id, open.id, { body: m.text, authorName: m.senderName || m.senderId, attachments, externalId: m.messageId, createdAt: m.timestamp });
    else
      await createTicket({
        projectId: ch.project_id, channelKind: m.platform, channelId: ch.id,
        contact: { name: m.senderName || null, phone: m.platform === "whatsapp" ? `+${m.senderId}` : null, handle: { kind: m.platform, id: m.senderId } },
        subject: m.text.split("\n")[0].slice(0, 90), body: m.text, attachments, externalId: m.messageId, authorName: m.senderName || m.senderId, createdAt: m.timestamp,
      });
    await saveRich(ch.project_id, m);
    await saveIdentity(ch.project_id, m);
    stored++;
  }
  return stored;
}

/**
 * The other thread keys that are the same Instagram post for one account: an @mention in the caption
 * (`igm:<media>:`) and a tag in the photo (`igt:<media>`) of one post are one conversation (pure).
 */
export function samePostKeys(key: string): string[] {
  const m = /^ig(?:t:([^:]+)|m:([^:]+):)$/.exec(key);
  const media = m?.[1] ?? m?.[2];
  return media ? [`igt:${media}`, `igm:${media}:`] : [key];
}

/**
 * Comments, mentions and tags: one ticket per public thread and account; later comments in the thread join it.
 * Returns false when nothing was stored (the same post was already ticketed for this account).
 */
async function storeThreaded(ch: { id: string; project_id: string }, m: InboundSocial & { thread: NonNullable<InboundSocial["thread"]> }): Promise<string | null> {
  const keys = samePostKeys(m.thread.key);
  if (keys.length > 1) {
    const [seen] = await query("SELECT 1 FROM cx_tickets WHERE project_id=$1 AND external_thread_id = ANY($2::text[]) AND (channel_id=$3 OR channel_id IS NULL) LIMIT 1", [ch.project_id, keys, ch.id]);
    if (seen) return null;
  }
  const [open] = await query<{ id: string }>("SELECT id FROM cx_tickets WHERE project_id=$1 AND external_thread_id=$2 AND (channel_id=$3 OR channel_id IS NULL) AND status<>'closed' ORDER BY updated_at DESC LIMIT 1", [ch.project_id, m.thread.key, ch.id]);
  const attachments = m.attachments.map((a) => ({ name: a.type, type: a.type, url: a.url }));
  const author = m.senderName || m.senderId || "Unknown";
  if (open) return (await addInbound(ch.project_id, open.id, { body: m.text, authorName: author, attachments, externalId: m.messageId, createdAt: m.timestamp }), open.id);
  const body = m.thread.link ? `${m.text}\n\n${m.thread.label}: ${m.thread.link}` : m.text;
  const t = await createTicket({
    projectId: ch.project_id, channelKind: m.platform, channelId: ch.id,
    contact: { name: m.senderName || null, handle: m.senderId ? { kind: m.platform, id: m.senderId } : undefined },
    subject: `${m.thread.label}: ${m.text.split("\n")[0]}`.slice(0, 90), body, attachments, externalId: m.messageId, externalThreadId: m.thread.key,
    authorName: author, createdAt: m.timestamp,
  });
  return t.id;
}

/**
 * Whether this account already has a ticket for the post under any of its ids: remembered aliases, the thread
 * key, or a stored message id (tickets from before aliases were kept). A match learns the other ids too.
 */
async function knownPost(ch: { id: string; project_id: string }, ids: string[], m: InboundSocial) {
  // Backstop when the network gives unrelated ids: the same author's same text to this account (last 14 days).
  const text = m.text.trim();
  const sameText = m.senderId && text.length >= 20 && !text.startsWith("[") ? { sender: m.senderId, text } : null;
  const [hit] = await query<{ ticket_id: string }>(
    `SELECT ticket_id FROM cx_inbox_post_aliases WHERE project_id=$1 AND channel_id=$2 AND alias = ANY($3::text[])
     UNION ALL
     SELECT t.id FROM cx_tickets t WHERE t.project_id=$1 AND (t.channel_id=$2 OR t.channel_id IS NULL) AND t.external_thread_id = ANY($4::text[])
     UNION ALL
     SELECT t.id FROM cx_messages mm JOIN cx_tickets t ON t.id=mm.ticket_id WHERE t.project_id=$1 AND (t.channel_id=$2 OR t.channel_id IS NULL) AND mm.external_id = ANY($3::text[])
     UNION ALL
     SELECT t.id FROM cx_tickets t JOIN cx_contacts c ON c.id=t.contact_id JOIN cx_messages mm ON mm.ticket_id=t.id AND mm.direction='in'
      WHERE $5::text IS NOT NULL AND t.project_id=$1 AND t.channel_id=$2 AND t.external_thread_id LIKE 'lip|%' AND t.created_at > now() - interval '14 days'
        AND c.handles->>'linkedin' = $5 AND left(mm.body, length($6::text)) = $6::text
     LIMIT 1`,
    [ch.project_id, ch.id, ids, ids.map((id) => `lip|${id}`), m.platform === "linkedin" ? sameText?.sender ?? null : null, sameText?.text ?? ""],
  );
  if (hit) await rememberPost(ch, ids, hit.ticket_id);
  return !!hit;
}
async function rememberPost(ch: { id: string; project_id: string }, ids: string[], ticketId: string) {
  for (const alias of ids)
    await query("INSERT INTO cx_inbox_post_aliases(project_id,channel_id,alias,ticket_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", [ch.project_id, ch.id, alias, ticketId]);
}

async function metaChannel(kind: "facebook" | "instagram", accountId: string) {
  const [ch] = await query<{ id: string; project_id: string; config: Obj; secret_enc: string | null }>(
    "SELECT id,project_id,config,secret_enc FROM cx_channels WHERE kind=$1 AND config->>'accountId'=$2 AND status<>'paused' LIMIT 1", [kind, accountId]);
  return ch ?? null;
}

/** Fetch the text of IG @mentions (captions or comments) and store them; needs a Page access token (see metaToken). */
export async function storeMentions(pending: PendingMention[]) {
  let stored = 0;
  for (const p of pending) {
    const ch = await metaChannel("instagram", p.accountId);
    const token = ch ? await metaToken(ch, "instagram") : null;
    if (!ch || !token) continue;
    try {
      const item = p.commentId
        ? (await graph(`${p.accountId}?fields=${encodeURIComponent(`mentioned_comment.comment_id(${p.commentId}){id,text,username,timestamp,media{id,permalink}}`)}`, token)).mentioned_comment
        : (await graph(`${p.accountId}?fields=${encodeURIComponent(`mentioned_media.media_id(${p.mediaId}){id,caption,username,timestamp,permalink,media_type,media_url}`)}`, token)).mentioned_media;
      if (!item) continue;
      const link = item.permalink ?? item.media?.permalink ?? null;
      await storeSocial([{
        platform: "instagram", accountId: p.accountId, senderId: item.username ? `@${item.username}` : "", senderName: item.username ? `@${item.username}` : "", senderUsername: item.username || undefined,
        messageId: String(item.id), text: String((p.commentId ? item.text : item.caption) ?? "[mention]"), timestamp: item.timestamp ?? new Date().toISOString(),
        attachments: item.media_url ? [{ type: String(item.media_type ?? "image").toLowerCase(), url: item.media_url }] : [],
        thread: { key: `igm:${p.mediaId}:${p.commentId ?? ""}`, label: p.commentId ? "Mentioned you in a comment" : "Mentioned you in a post", link },
      }]);
      stored++;
    } catch (e) {
      await setChannelResult(ch.id, `Instagram mention: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    }
  }
  return stored;
}

/**
 * Posts the IG account is tagged in (no webhook exists): polled at most every 15 minutes. The first check
 * only imports the last 3 days so connecting an account doesn't flood the inbox.
 */
export async function pollInstagramTags(projectId: string) {
  const chans = await query<{ id: string; project_id: string; config: Obj; secret_enc: string | null }>(
    "SELECT id,project_id,config,secret_enc FROM cx_channels WHERE project_id=$1 AND kind='instagram' AND status<>'paused'", [projectId]);
  let stored = 0;
  for (const ch of chans) {
    const last = ch.config.tagsCheckedAt ? Date.parse(ch.config.tagsCheckedAt) : 0;
    if (Date.now() - last < 15 * 60_000) continue;
    const accountId = String(ch.config.accountId ?? "");
    const token = accountId ? await metaToken(ch, "instagram", { envMatchOnly: true }) : null;
    if (!token) continue;
    try {
      const d = await graph(`${accountId}/tags?fields=id,caption,username,timestamp,permalink,media_type,media_url&limit=25`, token);
      const since = last || Date.now() - 3 * 86_400_000;
      const fresh = ((d.data ?? []) as Obj[]).filter((x) => Date.parse(x.timestamp) > since - 60 * 60_000).reverse();
      stored += await storeSocial(fresh.map((x) => ({
        platform: "instagram" as const, accountId, senderId: x.username ? `@${x.username}` : "", senderName: x.username ? `@${x.username}` : "", senderUsername: x.username || undefined, messageId: `tag:${x.id}`,
        text: String(x.caption ?? "[tagged post]"), timestamp: x.timestamp, attachments: x.media_url ? [{ type: String(x.media_type ?? "image").toLowerCase(), url: x.media_url }] : [],
        thread: { key: `igt:${x.id}`, label: "Tagged you in a post", link: x.permalink ?? null },
      })));
      await setChannelResult(ch.id, null, { tagsCheckedAt: new Date().toISOString() });
    } catch (e) {
      await setChannelResult(ch.id, `Instagram tags: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300), { tagsCheckedAt: new Date().toISOString() });
    }
  }
  return stored;
}

/** The webhook fields the inbox actually reads: messages, comments and posts, Page mentions, reviews. */
export const PAGE_WEBHOOK_FIELDS = ["messages", "feed", "mention", "ratings"] as const;

const FIELD_MEANS: Record<string, string> = {
  messages: "messages",
  feed: "comments on your posts",
  mention: "mentions of the Page",
  ratings: "Facebook reviews",
};

/** Of the fields we asked for, the ones Meta did not grant. Pure. */
export function missingWebhookFields(granted: readonly string[]): string[] {
  const got = new Set(granted.map((f) => String(f).trim().toLowerCase()).filter(Boolean));
  return PAGE_WEBHOOK_FIELDS.filter((f) => !got.has(f));
}

/**
 * What to show on the profile when Meta grants less than we asked for — a silent gap otherwise, since the
 * events simply never arrive. Null when everything was granted. Pure.
 */
export function webhookGapNote(granted: readonly string[]): string | null {
  const missing = missingWebhookFields(granted);
  if (!missing.length) return null;
  const means = missing.map((f) => FIELD_MEANS[f] ?? f).join(", ");
  return `Webhook subscription: Meta did not grant ${missing.join(", ")} on this profile, so ${means} will not arrive as tickets. Re-save the access token to ask again; if it keeps refusing, the token is missing a permission.`;
}

/** Subscribe the app to a Page's webhook fields (messages, comments/posts, mentions, reviews). */
export async function subscribePage(pageId: string, token: string) {
  await graph(`${pageId}/subscribed_apps`, token, { subscribed_fields: PAGE_WEBHOOK_FIELDS.join(",") });
}

/** The fields Meta says this app holds on a Page, read back after subscribing. */
export async function subscribedFields(pageId: string, token: string): Promise<string[]> {
  const d = await graph(`${pageId}/subscribed_apps?fields=subscribed_fields`, token);
  const rows = Array.isArray(d.data) ? (d.data as Obj[]) : [];
  const fields = rows.flatMap((r) => (Array.isArray(r.subscribed_fields) ? (r.subscribed_fields as unknown[]).map(String) : []));
  return [...new Set(fields)];
}

/**
 * Subscribe a profile's Page and report what Meta actually granted.
 *
 * An Instagram profile stores the Instagram account id, not a Page id — but its token is the linked Page's
 * token, so the Page is read from the token itself. Instagram webhooks are delivered through that Page, which
 * is why an Instagram profile that never subscribed one receives no comments or mentions.
 */
export async function subscribeForChannel(kind: string, accountId: string, token: string): Promise<{ pageId: string; granted: string[] }> {
  let pageId = String(accountId ?? "").trim();
  if (kind === "instagram") {
    const me = await graph("me?fields=id", token);
    pageId = me.id ? String(me.id) : "";
    if (!pageId)
      throw new Error("This token does not belong to a Facebook Page, so Instagram webhooks cannot be subscribed. Use the Page token of the Page linked to this Instagram account.");
  }
  if (!pageId) throw new Error("No Page id on this profile.");
  await subscribePage(pageId, token);
  const granted = await subscribedFields(pageId, token).catch(() => []);
  return { pageId, granted };
}

export type Moderation = "hide" | "unhide" | "delete";

/**
 * Hide, unhide or delete a Facebook / Instagram comment that arrived in a ticket. Only comments on the
 * brand's own posts can be moderated (Meta rule); the result is stored on the message and logged.
 */
export async function moderateComment(projectId: string, ticketId: string, messageId: string, action: Moderation, actor: { id: string; name: string }) {
  const { AppError } = await import("@/lib/domain");
  const { parseMetaThread } = await import("./webhooks");
  const { can } = await import("@/lib/cx/admin/roles");
  const { metaModerationError } = await import("./model");
  const [m] = await query<{ external_id: string | null; direction: string; channel_kind: string; channel_id: string | null; external_thread_id: string | null }>(
    `SELECT m.external_id,m.direction,t.channel_kind,t.channel_id,t.external_thread_id FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id
      WHERE m.id=$1 AND m.ticket_id=$2 AND t.project_id=$3`, [messageId, ticketId, projectId]);
  if (!m) throw new AppError("Message not found.", 404);
  const thread = parseMetaThread(m.external_thread_id);
  // Only comments on the brand's own posts: Page comments (fbc) and IG comments (igc), not @mentions elsewhere.
  if (!thread || (thread.kind !== "fbc" && thread.kind !== "igc") || m.direction !== "in" || !m.external_id) throw new AppError("Only comments on your own Facebook and Instagram posts can be hidden or deleted.");
  if (!(await can(projectId, actor.id, "moderate_comments"))) throw new AppError("Your role can't hide or delete customers' comments.", 403);
  const [ch] = m.channel_id ? await query<{ project_id: string; config: Obj; secret_enc: string | null }>("SELECT project_id,config,secret_enc FROM cx_channels WHERE id=$1 AND project_id=$2", [m.channel_id, projectId]) : [];
  const token = ch ? await metaToken(ch, m.channel_kind === "instagram" ? "instagram" : "facebook") : null;
  if (!token) throw new AppError("Add a Page access token to the channel (or connect the Page in Publishing) to moderate comments.");
  try {
    if (action === "delete") await graph(m.external_id, token, "DELETE");
    else if (m.channel_kind === "instagram") await graph(m.external_id, token, { hide: action === "hide" ? "true" : "false" });
    else await graph(m.external_id, token, { is_hidden: action === "hide" ? "true" : "false" });
  } catch (e) {
    throw new AppError(metaModerationError(e instanceof Error ? e.message : String(e), m.channel_kind));
  }
  const state = action === "unhide" ? null : action === "hide" ? "hidden" : "deleted";
  await query("INSERT INTO cx_inbox_message_meta(message_id,moderation) VALUES($1,$2) ON CONFLICT(message_id) DO UPDATE SET moderation=$2", [messageId, state]);
  await logEvent(query, ticketId, actor.name, "update", `${action === "delete" ? "deleted" : action === "hide" ? "hid" : "unhid"} a ${m.channel_kind === "instagram" ? "Instagram" : "Facebook"} comment`);
  return state;
}

/**
 * Delete a comment ticket's comment on Facebook / Instagram (Reports drill-down): the thread's root comment,
 * else its first inbound comment. Same rules and log entry as deleting it from the conversation.
 */
export async function deleteTicketComment(projectId: string, ticketId: string, actor: { id: string; name: string }) {
  const { AppError } = await import("@/lib/domain");
  const [m] = await query<{ id: string; moderation: string | null }>(
    `SELECT m.id, mm.moderation FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id LEFT JOIN cx_inbox_message_meta mm ON mm.message_id=m.id
      WHERE t.project_id=$1 AND m.ticket_id=$2 AND m.direction='in' AND m.external_id IS NOT NULL AND t.external_thread_id ~ '^(fbc|igc):'
      ORDER BY (m.external_id = split_part(t.external_thread_id, ':', 2)) DESC, m.created_at, m.id LIMIT 1`,
    [projectId, ticketId],
  );
  if (!m) throw new AppError("This ticket isn't a Facebook or Instagram comment on your own post, so it can't be deleted from here.");
  if (m.moderation === "deleted") throw new AppError("This comment was already deleted on the platform.");
  return moderateComment(projectId, ticketId, m.id, "delete", actor);
}

/**
 * Edit or delete a reply the team already posted, on the platform itself (see model.sentReplyActions for where).
 * Allowed for anyone's replies with manage_replies, and for one's own with manage_own_replies. The message stays in
 * the ticket history: an edit replaces its text and marks it edited, a delete marks it deleted.
 */
export async function manageSentReply(projectId: string, ticketId: string, messageId: string, action: "edit" | "delete", text: string | null, actor: { id: string; name: string }) {
  const { AppError } = await import("@/lib/domain");
  const { sentReplyActions, replyPlace, toPlainText } = await import("./model");
  const { can } = await import("@/lib/cx/admin/roles");
  const [m] = await query<{ external_id: string | null; direction: string; delivery: string; delivery_error: string | null; moderation: string | null; author_user_id: string | null; channel_kind: string; channel_id: string | null; via_channel_id: string | null; external_thread_id: string | null; latest: boolean }>(
    `SELECT m.external_id,m.direction,m.delivery,m.delivery_error,mm.moderation,m.author_user_id,t.channel_kind,t.channel_id,mm.via_channel_id,t.external_thread_id,
            NOT EXISTS (SELECT 1 FROM cx_messages n WHERE n.ticket_id=m.ticket_id AND n.direction='out' AND n.delivery='sent' AND (n.created_at, n.id) > (m.created_at, m.id)) AS latest
       FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id LEFT JOIN cx_inbox_message_meta mm ON mm.message_id=m.id
      WHERE m.id=$1 AND m.ticket_id=$2 AND t.project_id=$3`, [messageId, ticketId, projectId]);
  if (!m) throw new AppError("Message not found.", 404);
  const [any, own] = await Promise.all([can(projectId, actor.id, "manage_replies"), can(projectId, actor.id, "manage_own_replies")]);
  if (!any && !(own && m.author_user_id === actor.id)) throw new AppError(own ? "You can only edit or delete replies you sent yourself." : "Your role can't edit or delete posted replies.", 403);
  const allowed = sentReplyActions(m, m.channel_kind, m.external_thread_id ?? "", { latest: m.latest });
  const net = replyPlace(m.channel_kind);
  if (action === "edit" && !allowed.edit) throw new AppError(m.channel_kind === "facebook" ? "Only public replies that were posted on Facebook can be edited." : `${net} doesn't allow editing a posted reply. Delete it and send a new one.`);
  if (action === "delete" && !allowed.delete)
    throw new AppError(m.channel_kind === "gbp" ? "Google keeps one reply per review and this one was already replaced by a newer reply." : "This reply can't be deleted: it wasn't posted, or it's an email, a private message or a DM, which can't be unsent.");
  const body = (text ?? "").trim();
  if (action === "edit" && !body) throw new AppError("The reply can't be empty. Delete it instead.");
  if (body.length > 8000) throw new AppError("The reply is too long (8,000 characters at most).");
  if (action === "delete") {
    if (m.channel_kind === "linkedin") {
      const { deleteLinkedInComment } = await import("./linkedin");
      await deleteLinkedInComment(projectId, m.via_channel_id ?? m.channel_id, m.external_thread_id, m.external_id!);
    } else if (m.channel_kind === "gbp") {
      const { parseReviewThread } = await import("@/lib/cx/google/model");
      const { deleteReviewReply } = await import("@/lib/cx/google/gbp");
      await deleteReviewReply(projectId, parseReviewThread(m.external_thread_id) ?? "");
    } else if (m.channel_kind !== "livechat") {
      await graph(m.external_id!, await metaReplyToken(projectId, m.via_channel_id ?? m.channel_id, m.channel_kind), "DELETE");
    }
    await query("INSERT INTO cx_inbox_message_meta(message_id,moderation) VALUES($1,'deleted') ON CONFLICT(message_id) DO UPDATE SET moderation='deleted'", [messageId]);
    await logEvent(query, ticketId, actor.name, "update", m.channel_kind === "livechat" ? "deleted a chat reply" : `deleted a ${net} reply`);
    return null;
  }
  await graph(m.external_id!, await metaReplyToken(projectId, m.via_channel_id ?? m.channel_id, m.channel_kind), { message: toPlainText(body) });
  await query("UPDATE cx_messages SET body=$1, html=NULL WHERE id=$2", [body, messageId]);
  await query("INSERT INTO cx_inbox_message_meta(message_id,edited_at) VALUES($1,now()) ON CONFLICT(message_id) DO UPDATE SET edited_at=now()", [messageId]);
  await logEvent(query, ticketId, actor.name, "update", `edited a ${net} reply`);
  return body;
}
/** Page token of the Facebook / Instagram profile a reply was posted from. */
async function metaReplyToken(projectId: string, channelId: string | null, kind: string) {
  const { AppError } = await import("@/lib/domain");
  const net = kind === "instagram" ? "Instagram" : "Facebook";
  const [ch] = channelId ? await query<{ project_id: string; config: Obj; secret_enc: string | null }>("SELECT project_id,config,secret_enc FROM cx_channels WHERE id=$1 AND project_id=$2", [channelId, projectId]) : [];
  const token = ch ? await metaToken(ch, kind === "instagram" ? "instagram" : "facebook") : null;
  if (!token) throw new AppError(`Add a Page access token to the ${net} channel to change replies on ${net}.`);
  return token;
}
