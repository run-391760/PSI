import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { commentSpans, hasLittleMarkup, parseLittleText, type LinkedInRich } from "./linkedin-text";
import { isLinkedInVersionError, linkedInVersion, linkedInVersionCandidates, rememberLinkedInVersion } from "@/lib/cx/linkedin-version";
import { pickInboxToken } from "@/lib/cx/providers";
import { decryptSecret } from "@/lib/secrets";
import { channelSecret, setChannelResult } from "./channels";
import type { InboundSocial } from "./webhooks";

/**
 * LinkedIn company-page inbox (Community Management API): comments and replies on the organization's posts
 * and @mentions of the organization become tickets; replies are posted as the organization.
 *
 * Thread keys (cx_tickets.external_thread_id): `lic|<postUrn>|<rootCommentUrn>` (comment thread, replies go
 * under the root comment) and `lip|<postUrn>` (a member's post that mentions the page; replies comment on it).
 * There is no public API for LinkedIn page messages (DMs).
 */
const API = "https://api.linkedin.com/rest";
const version = () => linkedInVersion();
type Obj = Record<string, any>;

export type LinkedInThread = { kind: "lic"; postUrn: string; commentUrn: string } | { kind: "lip"; postUrn: string };
export function parseLinkedInThread(key: string | null | undefined): LinkedInThread | null {
  const p = (key ?? "").split("|");
  if (p[0] === "lic" && p[1] && p[2]) return { kind: "lic", postUrn: p[1], commentUrn: p[2] };
  if (p[0] === "lip" && p[1]) return { kind: "lip", postUrn: p[1] };
  return null;
}
/** `urn:li:comment:(urn:li:activity:123,456)` → "456". */
export const commentIdOf = (urn: string) => /,(\d+)\)$/.exec(urn)?.[1] ?? null;

async function send(path: string, token: string, init?: { method?: string; body?: unknown }, v = version()) {
  return fetch(`${API}/${path}`, {
    method: init?.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, "LinkedIn-Version": v, "X-Restli-Protocol-Version": "2.0.0", ...(init?.body ? { "content-type": "application/json" } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
}

/**
 * A LinkedIn access token expires after two months. When one is refused and a refresh token is
 * configured, the token is renewed and the call retried once, so the channel keeps working instead of
 * going quiet until somebody notices. The retry only applies to the server-wide token: a channel that
 * carries its own was pasted deliberately and is not ours to replace.
 */
export async function li(path: string, token: string, init?: { method?: string; body?: unknown }): Promise<{ json: Obj; id: string | null }> {
  let r = await send(path, token, init);
  if (r.status === 401 && token === process.env.LINKEDIN_ACCESS_TOKEN?.trim()) {
    const { refreshLinkedInToken } = await import("./linkedin-refresh");
    const fresh = await refreshLinkedInToken();
    if (fresh) r = await send(path, fresh, init);
  }
  let text = await r.text();
  // LinkedIn retires API versions: when the one sent is no longer active, try the previous months and keep
  // the first it accepts, instead of failing every call until someone edits a setting.
  if (!r.ok && isLinkedInVersionError(r.status, text)) {
    for (const v of linkedInVersionCandidates(version())) {
      const retry = await send(path, token, init, v);
      const body = await retry.text();
      if (retry.ok || !isLinkedInVersionError(retry.status, body)) {
        rememberLinkedInVersion(v);
        console.warn(`[cx] LinkedIn API version switched to ${v}`);
        r = retry;
        text = body;
        break;
      }
    }
  }
  let json: Obj = {};
  try { json = text ? (JSON.parse(text) as Obj) : {}; } catch { json = { message: text.slice(0, 200) }; }
  const details = json.errorDetails ? ` (${JSON.stringify(json.errorDetails).slice(0, 220)})` : "";
  if (!r.ok) throw new Error(linkedInError(r.status, `${String(json.message ?? "")}${details}`));
  return { json, id: r.headers.get("x-restli-id") ?? r.headers.get("x-linkedin-id") };
}

/**
 * LinkedIn's refusals in words that say what to do (pure; fixture-tested). LinkedIn's own message is kept
 * at the end, since it names the exact endpoint or permission.
 */
export function linkedInError(status: number, message: string) {
  const said = message ? ` LinkedIn said: "${message.slice(0, 400)}"` : "";
  // A token saved on the profile wins over the shared connection, so replacing LINKEDIN_ACCESS_TOKEN does
  // nothing while a stale one sits there — which reads as "I updated the token and it still asks for one".
  if (status === 401)
    return `the access token is expired or revoked (401). If this profile has its own saved token it is used in preference to the shared LinkedIn connection, so tick "Remove this profile's own token" on it to fall back. Otherwise generate a new token in the LinkedIn developer portal (Docs and tools → OAuth Token Tools) with the Community Management scopes, and set LINKEDIN_REFRESH_TOKEN so it renews itself.${said}`;
  if (status === 403)
    return `LinkedIn refused access (403). The token must come from the Nerve Signal app with Community Management API approved, carry r_organization_social, r_organization_social_feed and rw_organization_admin, and be generated by a super admin of this page. A token made before approval, or by someone who isn't a page admin, gets this error.${said}`;
  if (status === 404) return `LinkedIn could not find this organization (404). Check the Organization URN (urn:li:organization:<number from the page's admin URL>).${said}`;
  if (isLinkedInVersionError(status, message)) return `LinkedIn did not accept any recent API version (tried back to ${linkedInVersionCandidates(version()).at(-1)}). Set LINKEDIN_API_VERSION to a version listed in LinkedIn's API docs.${said}`;
  if (status === 429) return `LinkedIn's rate limit was reached (429); the next check will try again.${said}`;
  return `LinkedIn API error ${status}.${said}`;
}

type LiChannel = { id: string; project_id: string; config: Obj; secret_enc: string | null };
/** The channel's own token, else the brand's Publishing LinkedIn connection for the same organization, else LINKEDIN_ACCESS_TOKEN. */
export async function tokenFor(ch: LiChannel) {
  const own = channelSecret(ch);
  const orgUrn = String(ch.config.accountId ?? "");
  const [acc] = !own && orgUrn ? await query<{ external_id: string; token_enc: string | null }>("SELECT external_id, token_enc FROM cx_pub_accounts WHERE project_id=$1 AND kind='linkedin' AND external_id=$2", [ch.project_id, orgUrn]) : [];
  return pickInboxToken("linkedin", own, orgUrn, acc ? { externalId: acc.external_id, token: acc.token_enc ? decryptSecret(acc.token_enc) : null } : null, process.env);
}

const text = (c: Obj) => String(c.message?.text ?? c.commentary ?? "").trim() || "[no text]";
/** Clean text and mention / hashtag spans: posts use little text, comments plain text plus attributes. */
export function richOf(c: Obj): LinkedInRich {
  const raw = text(c);
  if (c.commentary != null || hasLittleMarkup(raw)) return parseLittleText(raw);
  return { text: raw, spans: commentSpans(raw, c.message?.attributes) };
}
const media = (c: Obj) => ((c.content ?? []) as Obj[]).map((x) => ({ type: "image", url: x.url ?? x.entity?.image ?? undefined })).filter((x) => x.url);
const author = (urn: string) => (urn.startsWith("urn:li:organization:") ? "LinkedIn page" : "LinkedIn member");

/** Map one comment element (pure; fixture-tested). Skips the organization's own comments. */
/**
 * The organization's own logo, as LinkedIn serves it. Returns null rather than throwing: a missing
 * picture is a cosmetic gap that falls back to initials, and must never fail a listening run.
 *
 * The URL LinkedIn returns is a time-limited CDN link, so it is re-resolved rather than treated as
 * permanent — KAvatar falls back to initials when a stale one stops loading.
 */
export async function organizationLogo(orgUrn: string, token: string): Promise<string | null> {
  const id = /urn:li:organization:(\d+)/.exec(orgUrn)?.[1];
  if (!id || !token) return null;
  try {
    const { json } = await li(`organizations/${id}?projection=(id,logoV2(original~:playableStreams))`, token);
    const elements = (json.logoV2?.["original~"]?.elements ?? []) as Obj[];
    for (const el of elements)
      for (const ident of (el.identifiers ?? []) as Obj[]) {
        const url = String(ident.identifier ?? "");
        if (/^https:\/\//.test(url)) return url;
      }
  } catch {
    // no access to this organization, or LinkedIn declined: initials are a fine answer
  }
  return null;
}

/** Who a LinkedIn member or page is, as far as LinkedIn tells this app: display name, username (vanity name), photo. */
export type LinkedInIdentity = { urn: string; name: string; username: string; photo: string };

/**
 * The commenter decorated inline on a comment ("actor~", as in LinkedIn's Comments API samples). Null when
 * LinkedIn did not decorate it. Pure; fixture-tested.
 */
export function actorIdentity(c: Obj): LinkedInIdentity | null {
  const urn = String(c.actor ?? c.created?.actor ?? "");
  const a = c["actor~"];
  if (!urn || !a || typeof a !== "object") return null;
  const local = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" ? String(Object.values((v as Obj).localized ?? {})[0] ?? "") : "");
  const name = urn.startsWith("urn:li:person:")
    ? [a.localizedFirstName ?? local(a.firstName), a.localizedLastName ?? local(a.lastName)].filter(Boolean).join(" ").trim()
    : String(a.localizedName ?? local(a.name) ?? "").trim();
  let photo = "";
  const pics = (a.profilePicture?.["displayImage~"]?.elements ?? a.logoV2?.["original~"]?.elements ?? []) as Obj[];
  for (const el of pics) for (const ident of (el.identifiers ?? []) as Obj[]) if (/^https:\/\//.test(String(ident.identifier ?? ""))) photo = String(ident.identifier); // last = largest
  const username = String(a.vanityName ?? "").trim();
  return name || username ? { urn, name, username, photo } : null;
}

/**
 * A post, asking LinkedIn to decorate its author (name, username, photo) the way it decorates commenters. If
 * LinkedIn refuses the decoration, the plain post is fetched; null when the post itself is not available.
 */
async function postWithAuthor(postUrn: string, token: string): Promise<Obj | null> {
  const path = `posts/${encodeURIComponent(postUrn)}`;
  if (Date.now() > decorateOffUntil) {
    try {
      return (await li(`${path}?projection=(*,author~(localizedFirstName,localizedLastName,localizedName,vanityName,profilePicture(displayImage~:playableStreams)))`, token)).json;
    } catch {
      /* decoration refused: plain post below */
    }
  }
  try {
    return (await li(path, token)).json;
  } catch {
    return null;
  }
}

/**
 * Names for "LinkedIn member" authors of mentions already stored: their posts are asked for again, decorated, a
 * few per check (LinkedIn only sends the name with the post when it decorates it).
 */
export async function backfillPostAuthors(projectId: string, token: string, limit = 15): Promise<LinkedInIdentity[]> {
  const rows = await query<{ post: string }>(
    `SELECT DISTINCT substring(t.external_thread_id from 5) AS post FROM cx_tickets t JOIN cx_contacts c ON c.id=t.contact_id
      WHERE t.project_id=$1 AND t.channel_kind='linkedin' AND t.external_thread_id LIKE 'lip|urn:li:%' AND c.name IN ('','LinkedIn member')
        AND NOT COALESCE((c.attributes->>'li_name_asked')::boolean, false)
      LIMIT $2`,
    [projectId, limit],
  );
  const found: LinkedInIdentity[] = [];
  for (const r of rows) {
    if (!/^urn:li:(share|ugcPost):/.test(r.post)) continue;
    const p = await postWithAuthor(r.post, token);
    const who = p ? actorIdentity({ actor: p.author, "actor~": p["author~"] }) : null;
    if (who) found.push(who);
    // Asked once: a post LinkedIn won't decorate is not asked for again on every check.
    await query(
      `UPDATE cx_contacts c SET attributes=COALESCE(c.attributes,'{}'::jsonb) || '{"li_name_asked":true}'::jsonb FROM cx_tickets t
        WHERE t.contact_id=c.id AND t.project_id=$1 AND t.external_thread_id=$2`,
      [projectId, `lip|${r.post}`],
    );
  }
  return found;
}

/** LinkedIn page names and usernames by organization URN (organizationsLookup needs no admin access). */
export async function organizationIdentities(urns: string[], token: string): Promise<Map<string, LinkedInIdentity>> {
  const ids = [...new Set(urns.map((u) => /^urn:li:organization:(\d+)$/.exec(u)?.[1]).filter(Boolean) as string[])].slice(0, 50);
  const out = new Map<string, LinkedInIdentity>();
  if (!ids.length) return out;
  try {
    const { json } = await li(`organizationsLookup?ids=List(${ids.join(",")})`, token);
    for (const [id, o] of Object.entries((json.results ?? {}) as Record<string, Obj>)) {
      const name = String(o.localizedName ?? Object.values(o.name?.localized ?? {})[0] ?? "").trim();
      if (name || o.vanityName) out.set(`urn:li:organization:${id}`, { urn: `urn:li:organization:${id}`, name, username: String(o.vanityName ?? ""), photo: "" });
    }
  } catch {
    // not allowed for this app or tier: pages keep "LinkedIn page"
  }
  return out;
}

export function mapComment(orgUrn: string, postUrn: string, c: Obj, postLink: string | null): InboundSocial | null {
  const urn = String(c.commentUrn ?? c.$URN ?? "");
  const actor = String(c.actor ?? c.created?.actor ?? "");
  if (!urn || actor === orgUrn) return null;
  const root = String(c.parentComment ?? urn);
  const r = richOf(c);
  return {
    platform: "linkedin", accountId: orgUrn, senderId: actor, senderName: actorIdentity(c)?.name || author(actor), senderUsername: actorIdentity(c)?.username || undefined, messageId: urn, text: r.text, rich: r.spans,
    timestamp: new Date(Number(c.created?.time) || Date.now()).toISOString(), attachments: media(c),
    thread: { key: `lic|${postUrn}|${root}`, label: "Comment on your LinkedIn post", link: postLink },
  };
}
/**
 * A URN as a Rest.li path segment. LinkedIn's docs show top-level URNs percent-encoded but nested comment
 * URNs ("urn:li:comment:(urn:li:activity:1,2)") with raw parentheses, and answer "Syntax exception in path
 * variables" to a mix. Forms are tried in order (fully encoded first) until LinkedIn parses one.
 */
export function urnPathForms(urn: string) {
  const full = encodeURIComponent(urn).replace(/[()!'*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return [...new Set([full, encodeURIComponent(urn), urn])];
}
/**
 * Comments ask LinkedIn to decorate each commenter (name, username, photo), as its Comments API samples show.
 * If LinkedIn refuses the decoration for this app, comments are fetched plain and the decoration is not asked
 * for again for an hour.
 */
const DECORATE = `projection=(paging,elements*(*,actor~(localizedFirstName,localizedLastName,localizedName,vanityName,profilePicture(displayImage~:playableStreams))))`;
let decorateOffUntil = 0;
async function commentsOf(urn: string, token: string): Promise<Obj[]> {
  let last: unknown = null;
  for (const form of urnPathForms(urn)) {
    try {
      if (Date.now() > decorateOffUntil) {
        try {
          return ((await li(`socialActions/${form}/comments?count=50&${DECORATE}`, token)).json.elements ?? []) as Obj[];
        } catch (e) {
          if (/syntax exception|path variable/i.test(e instanceof Error ? e.message : "")) throw e;
          decorateOffUntil = Date.now() + 60 * 60_000; // decoration refused: fall through to the plain request
        }
      }
      return ((await li(`socialActions/${form}/comments?count=50`, token)).json.elements ?? []) as Obj[];
    } catch (e) {
      last = e;
      if (!/syntax exception|path variable/i.test(e instanceof Error ? e.message : "")) throw e;
    }
  }
  throw last;
}
/**
 * The post a SHARE_MENTION notification is about, as a URN the Posts and Comments APIs accept. LinkedIn puts
 * the share / ugcPost URN in generatedActivity and an activity URN in sourcePost; the latter is the
 * fallback (it still makes a working feed link). Pure; fixture-tested.
 */
export function mentionPostUrn(n: Obj): string | null {
  const urns = [n.generatedActivity, n.sourcePost].map((u) => (u == null ? "" : String(u))).filter(Boolean);
  return urns.find((u) => /^urn:li:(share|ugcPost):/.test(u)) ?? urns[0] ?? null;
}
const postLink = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;
/** Every URN a mention notification gives for its post (share / ugcPost and activity): all name the same post (pure). */
export function mentionPostUrns(n: Obj): string[] {
  return [...new Set([n.generatedActivity, n.sourcePost].map((u) => (u == null ? "" : String(u))).filter((u) => u.startsWith("urn:li:")))];
}

/** Poll comments (last 25 posts) and mentions of every LinkedIn inbox channel of a brand; throttled to 5 minutes. */
export async function pollLinkedIn(projectId: string, force = false) {
  const { storeSocial } = await import("./social");
  const chans = await query<LiChannel>("SELECT id,project_id,config,secret_enc FROM cx_channels WHERE project_id=$1 AND kind='linkedin' AND status<>'paused'", [projectId]);
  let stored = 0;
  // Messages saved before LinkedIn text was parsed, and names learned since (cheap when nothing is left).
  if (chans.length) await import("./linkedin-people").then((p) => p.fixLinkedInBacklog(projectId)).catch((e) => console.error("[cx] linkedin backlog", e));
  for (const ch of chans) {
    const last = ch.config.liCheckedAt ? Date.parse(ch.config.liCheckedAt) : 0;
    if (!force && Date.now() - last < 5 * 60_000) continue;
    const orgUrn = String(ch.config.accountId ?? "");
    const token = await tokenFor(ch);
    if (!token || !orgUrn) {
      await setChannelResult(ch.id, "Add a LinkedIn access token (or connect LinkedIn in Publishing) to fetch comments and mentions.");
      continue;
    }
    // Import from the last fully successful check (overlapping an hour; duplicates are skipped), or the last
    // 30 days the first time. A failed check does not move this point, so nothing posted meanwhile is lost.
    const synced = ch.config.liSyncedAt ? Date.parse(ch.config.liSyncedAt) : 0;
    const startedAt = new Date().toISOString();
    const since = Math.max(synced || Date.now() - 30 * 86_400_000, Date.now() - 30 * 86_400_000) - 60 * 60_000;
    const items: InboundSocial[] = [];
    const errors: string[] = [];
    const fail = (what: string, e: unknown) => {
      const msg = `${what}: ${e instanceof Error ? e.message : String(e)}`;
      if (errors.length < 3 && !errors.includes(msg)) errors.push(msg);
    };
    // What LinkedIn returned this check (shown by "Check now" and kept on the channel), to tell "LinkedIn has
    // nothing new" apart from "we filtered it out".
    const stats = { posts: 0, comments: 0, mentions: 0, newestMention: 0, newMentions: 0, since };
    const identities = new Map<string, LinkedInIdentity>();
    const note = (c: Obj) => { const id = actorIdentity(c); if (id) identities.set(id.urn, id); };
    let posts: Obj[] = [];
    try {
      posts = ((await li(`posts?q=author&author=${encodeURIComponent(orgUrn)}&count=25&sortBy=LAST_MODIFIED`, token)).json.elements ?? []) as Obj[];
    } catch (e) {
      fail("posts", e);
    }
    stats.posts = posts.length;
    // One post or reply thread LinkedIn refuses no longer stops the others.
    for (const p of posts) {
      const postUrn = String(p.id);
      let comments: Obj[] = [];
      try {
        comments = await commentsOf(postUrn, token);
      } catch (e) {
        fail("comments", e);
        continue;
      }
      for (const c of comments) {
        note(c);
        if (Number(c.created?.time) > since) {
          stats.comments++;
          const m = mapComment(orgUrn, postUrn, c, postLink(postUrn));
          if (m) items.push(m);
        }
        // Replies under a comment (one level deep on LinkedIn).
        if (Number(c.commentsSummary?.totalFirstLevelComments) > 0 && Number(c.lastModified?.time ?? c.created?.time) > since) {
          try {
            for (const r of await commentsOf(String(c.commentUrn), token)) if ((note(r), Number(r.created?.time) > since)) {
              const m = mapComment(orgUrn, postUrn, { ...r, parentComment: r.parentComment ?? c.commentUrn }, postLink(postUrn));
              if (m) items.push(m);
            }
          } catch (e) {
            fail("replies", e);
          }
        }
      }
    }
    try {
      // Posts that @mention the page. LinkedIn's pull API accepts SHARE_MENTION (not COMMENT_MENTION) and keeps
      // notifications for 60 days; the date filter is applied here rather than with timeRange.
      // The pull API pages its results (10 by default) and does not document their order, so every page is
      // read: stopping at the first page could miss the newest mentions.
      const notes: Obj[] = [];
      for (let start = 0, page = 0; page < 30; page++) {
        const res = (await li(`organizationalEntityNotifications?q=criteria&organizationalEntity=${encodeURIComponent(orgUrn)}&actions=List(SHARE_MENTION)&count=50&start=${start}`, token)).json;
        const els = (res.elements ?? []) as Obj[];
        notes.push(...els);
        const next = ((res.paging?.links ?? []) as Obj[]).some((l) => l.rel === "next");
        if (!els.length || (!next && els.length < 50)) break;
        start += els.length;
      }
      for (const n of notes) {
        if (n.action === "SHARE_MENTION") { stats.mentions++; stats.newestMention = Math.max(stats.newestMention, Number(n.lastModifiedAt) || 0); }
        if (n.action !== "SHARE_MENTION" || !(Number(n.lastModifiedAt) > since)) continue;
        stats.newMentions++;
        const postUrn = mentionPostUrn(n);
        if (!postUrn) continue;
        const at = new Date(Number(n.lastModifiedAt) || Date.now()).toISOString();
        const label = "Mentioned your page in a LinkedIn post";
        // The Posts API reads share / ugcPost URNs only. Without one, or if LinkedIn won't return the post
        // (for example a member's post it does not expose), the mention is still recorded with its link.
        let p: Obj | null = null;
        if (/^urn:li:(share|ugcPost):/.test(postUrn)) {
          p = await postWithAuthor(postUrn, token);
          const who = p ? actorIdentity({ actor: p.author, "actor~": p["author~"] }) : null;
          if (who) identities.set(who.urn, who);
        }
        const aliases = mentionPostUrns(n).filter((u) => u !== postUrn);
        items.push(p
          ? { platform: "linkedin", accountId: orgUrn, senderId: String(p.author ?? ""), senderName: author(String(p.author ?? "")), messageId: postUrn, aliases, ...(({ text, spans }) => ({ text, rich: spans }))(richOf(p)),
              timestamp: new Date(Number(p.publishedAt ?? p.createdAt ?? n.lastModifiedAt) || Date.now()).toISOString(), attachments: [],
              thread: { key: `lip|${postUrn}`, label, link: postLink(postUrn) } }
          : { platform: "linkedin", accountId: orgUrn, senderId: "", senderName: "LinkedIn member", messageId: postUrn, aliases, text: "[A LinkedIn post mentioned your page. Open it on LinkedIn to read it.]",
              timestamp: at, attachments: [], thread: { key: `lip|${postUrn}`, label, link: postLink(postUrn) } });
      }
    } catch (e) {
      fail("mentions", e);
    }
    // Older mentions still showing "LinkedIn member": ask LinkedIn for their authors again (a few per check).
    for (const who of await backfillPostAuthors(projectId, token).catch(() => [] as LinkedInIdentity[])) identities.set(who.urn, who);
    // Members still without a name: LinkedIn's member lookup by ID (works when LinkedIn approved the app for it).
    const { backfillMemberNames, memberIdentities } = await import("./linkedin-members");
    const unnamed = items.map((i) => i.senderId).filter((u) => u.startsWith("urn:li:person:") && !identities.has(u));
    for (const who of await memberIdentities(projectId, unnamed, token).catch(() => [] as LinkedInIdentity[])) identities.set(who.urn, who);
    for (const who of await backfillMemberNames(projectId, token).catch(() => [] as LinkedInIdentity[])) identities.set(who.urn, who);
    items.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    // Everyone tagged in this content joins the brand's LinkedIn people; authors get their name when known.
    const { learnPeople, learnIdentities, identitiesFor } = await import("./linkedin-people");
    // Pages (authors, commenters, tagged pages): their names and usernames from organizationsLookup.
    const orgUrns = [...items.map((i) => i.senderId), ...items.flatMap((i) => (i.rich ?? []).flatMap((s) => (s.kind === "mention" ? [s.urn] : [])))].filter((u) => u.startsWith("urn:li:organization:") && u !== orgUrn && !identities.has(u));
    for (const [u, id] of await organizationIdentities(orgUrns, token)) identities.set(u, id);
    await learnPeople(projectId, items.flatMap((i) => i.rich ?? []), items.map((i) => i.senderId)).catch((e) => console.error("[cx] linkedin people", e));
    await learnIdentities(projectId, [...identities.values()]).catch((e) => console.error("[cx] linkedin identities", e));
    const known = await identitiesFor(projectId, items.map((i) => i.senderId)).catch(() => new Map<string, { name: string; username: string }>());
    for (const i of items) {
      const k = known.get(i.senderId);
      if (k?.name) i.senderName = k.name;
      if (k?.username) i.senderUsername = k.username;
      const photo = identities.get(i.senderId)?.photo;
      if (photo) i.senderAvatar = photo;
    }
    stored += await storeSocial(items);
    await setChannelResult(ch.id, errors.length ? `LinkedIn ${errors.join("; ")}`.slice(0, 600) : null, { liCheckedAt: new Date().toISOString(), liLast: { at: new Date().toISOString(), ...stats, newestMention: stats.newestMention ? new Date(stats.newestMention).toISOString() : null, since: new Date(since).toISOString(), errors }, ...(errors.length ? {} : { liSyncedAt: startedAt }) });
  }
  return stored;
}

/** Reply as the organization: under the root comment of a comment thread, or as a comment on a mention post. */
export async function sendLinkedInReply(projectId: string, channelId: string | null, threadKey: string | null, body: string, attributes: { start: number; length: number; value: Record<string, unknown> }[] = []) {
  const thread = parseLinkedInThread(threadKey);
  if (!thread) throw new AppError("This LinkedIn ticket has no post to reply to.");
  const [ch] = channelId ? await query<LiChannel>("SELECT id,project_id,config,secret_enc FROM cx_channels WHERE id=$1 AND project_id=$2", [channelId, projectId]) : [];
  const token = ch ? await tokenFor(ch) : null;
  if (!ch || !token) return null;
  const actor = String(ch.config.accountId);
  const target = thread.kind === "lic" ? thread.commentUrn : thread.postUrn;
  const r = await li(`socialActions/${encodeURIComponent(target)}/comments`, token, {
    method: "POST",
    body: { actor, object: thread.postUrn, message: { text: body, ...(attributes.length ? { attributes } : {}) }, ...(thread.kind === "lic" ? { parentComment: thread.commentUrn } : {}) },
  });
  return String(r.json.commentUrn ?? r.id ?? "") || null;
}

/**
 * Delete a comment the brand posted on LinkedIn, as the page that posted it (`channelId`). LinkedIn addresses a
 * comment by what it was posted on plus its id; replies to comments are tried under the parent comment first.
 */
export async function deleteLinkedInComment(projectId: string, channelId: string | null, threadKey: string | null, commentUrn: string) {
  const thread = parseLinkedInThread(threadKey);
  const id = commentIdOf(commentUrn);
  const inner = /^urn:li:comment:\((.+),\d+\)$/.exec(commentUrn)?.[1] ?? null;
  if (!thread || !id) throw new AppError("This isn't a LinkedIn comment the tool can delete.");
  const [ch] = channelId ? await query<LiChannel>("SELECT id,project_id,config,secret_enc FROM cx_channels WHERE id=$1 AND project_id=$2", [channelId, projectId]) : [];
  const token = ch ? await tokenFor(ch) : null;
  if (!ch || !token) throw new AppError("Add a LinkedIn access token to the page's channel (or connect LinkedIn in Publishing) to delete comments.");
  const actor = encodeURIComponent(String(ch.config.accountId));
  const targets = [...new Set([thread.kind === "lic" ? thread.commentUrn : thread.postUrn, inner, thread.postUrn].filter((x): x is string => !!x))];
  let failure: unknown = null;
  for (const target of targets) {
    try {
      await li(`socialActions/${encodeURIComponent(target)}/comments/${id}?actor=${actor}`, token, { method: "DELETE" });
      return;
    } catch (e) {
      failure ??= e;
      // Only "not found" means the comment may sit under another target; anything else (token, access) is final.
      if (!(e instanceof Error && /\(404\)/.test(e.message))) throw e;
    }
  }
  throw new AppError(`LinkedIn couldn't find this comment: it may already be deleted on LinkedIn. ${failure instanceof Error ? failure.message : ""}`.trim());
}
