import { normalizePostUrl } from "@/lib/cx/ops/model";
import { normHandle } from "./own-accounts";

/**
 * Ticket bucketing (pure, fixture-tested): which ticket an incoming public item belongs to.
 *
 * The audit found 239 of 3,360 tickets (7.1%) were duplicates, because the same post could reach the inbox by more
 * than one route — a listening topic matched it, a second topic matched it too, and the page's own comment feed
 * carried it as well — and each route created its own ticket. Three keys sort that out:
 *
 *   itemKey          the exact post or comment. One item is one message, however many routes bring it in.
 *   authorKey        the person, per network.
 *   conversationKey  (author + the profile they addressed). A ticket is one conversation key.
 *
 * The brand's rule, in those terms: one author writing to one of our pages is one ticket, whether they tagged us
 * once or used a hashtag; an author who tags two different pages of ours gets one ticket per page, because two
 * different teams answer them.
 */

/** One of the brand's connected profiles, with the handles people write to reach it. */
export type OwnProfile = { channelId: string; kind: string; name: string; accountId: string | null; handles: string[] };

/** A public item on its way in: a listening mention, or a comment on one of the brand's own posts. */
export type IncomingItem = {
  /** Network: facebook, instagram, x, linkedin, news… */
  source: string;
  /** The network's own id for the item. */
  externalId: string;
  url: string | null;
  author: string;
  authorHandle: string | null;
  title?: string | null;
  body: string;
  /** Set when the item arrived through one of the brand's own channels (a comment on our post, a DM). */
  channelId?: string | null;
  /** Public-thread key of the ticket it would join (fbc:…, igc:…), when the route already knows it. */
  threadKey?: string | null;
};

/** Why an item bucketed the way it did. Shown on the ticket, so an agent can see how it was grouped. */
export type BucketReason = "comment_on_post" | "tagged_profiles" | "hashtag_or_keyword";
export type Bucket = {
  itemKey: string;
  authorKey: string;
  /** The profiles addressed: channel ids, or the single value "brand" when no page was named. */
  audiences: string[];
  /** One per audience, in the same order: each is a ticket. */
  conversationKeys: string[];
  reason: BucketReason;
};

// The "@" must start a word, or "asha@example.com" reads as a mention of a page called "example.com". A trailing
// dot or underscore belongs to the sentence, not the handle.
const AT_MENTION = /(?<![A-Za-z0-9._%+-])@([A-Za-z0-9._][A-Za-z0-9._-]{1,48})/g;
const HASHTAG = /#([\p{L}\p{N}_]{2,60})/gu;

/** Hashtags in a text, lowercased and without the "#" (pure). */
export function hashtagsOf(text: string | null | undefined): string[] {
  return [...new Set([...String(text ?? "").matchAll(HASHTAG)].map((m) => m[1].toLowerCase()))];
}

/** Handles @-mentioned in a text, normalised the same way the brand's own handles are (pure). */
export function mentionedHandles(text: string | null | undefined): string[] {
  return [...new Set([...String(text ?? "").matchAll(AT_MENTION)].map((m) => normHandle(m[1]).replace(/[._-]+$/, "")).filter((h) => h.length >= 3))];
}

/**
 * Which of the brand's profiles a text names. A profile matches on any of its handles; a bare profile *name* only
 * counts when it was written as an @-mention, so an article that merely says the university's name in prose is not
 * treated as addressing a particular page.
 */
export function taggedProfiles(item: Pick<IncomingItem, "title" | "body">, profiles: OwnProfile[]): string[] {
  const named = new Set(mentionedHandles(`${item.title ?? ""} ${item.body ?? ""}`));
  if (!named.size) return [];
  const hit = profiles.filter((p) => p.handles.map(normHandle).some((h) => h.length >= 3 && named.has(h)));
  return [...new Set(hit.map((p) => p.channelId))];
}

/**
 * The exact item, however it reached us. A canonical URL beats the network's id, because the same post carries a
 * different id on each route in (a page-comment webhook, a search result, a second topic's result) but one URL.
 */
export function itemKeyOf(item: Pick<IncomingItem, "source" | "externalId" | "url">): string {
  const url = normalizePostUrl(item.url);
  return url ? `url:${url}` : `${item.source}:${item.externalId}`;
}

/** The person, per network. Falls back to the display name when the network gave no handle. */
export function authorKeyOf(item: Pick<IncomingItem, "source" | "author" | "authorHandle">): string {
  const h = normHandle(item.authorHandle) || normHandle(item.author);
  return `${item.source}:${h || "unknown"}`;
}

/**
 * Where an item belongs. One conversation key per profile addressed:
 *  - a comment or message on one of the brand's own posts belongs to the page that owns the post;
 *  - a mention that @-tags the brand's pages belongs to each page tagged — two pages, two tickets;
 *  - anything else (a hashtag, a keyword, the brand's name in prose) belongs to the brand as a whole, which is
 *    one bucket, so a hashtag campaign does not open a ticket per post.
 */
export function bucketOf(item: IncomingItem, profiles: OwnProfile[]): Bucket {
  const itemKey = itemKeyOf(item);
  const authorKey = authorKeyOf(item);
  const tagged = item.channelId ? [item.channelId] : taggedProfiles(item, profiles);
  const reason: BucketReason = item.channelId ? "comment_on_post" : tagged.length ? "tagged_profiles" : "hashtag_or_keyword";
  const audiences = tagged.length ? tagged : ["brand"];
  return { itemKey, authorKey, audiences, reason, conversationKeys: audiences.map((a) => `${authorKey}|${a}`) };
}
