import type { Query } from "@/lib/db";
import { bucketOf, type Bucket, type IncomingItem, type OwnProfile } from "./bucket";

/**
 * The database side of ticket bucketing (see ./bucket.ts for the rules and why they exist).
 *
 * Every function takes the caller's `Query`, so it works inside the transaction that creates the ticket: on PGlite
 * the shared `query` helper runs on its own connection and would not see the transaction's rows.
 */

/** The brand's connected profiles and the handles people write to reach them. */
export async function ownProfiles(q: Query, projectId: string): Promise<OwnProfile[]> {
  const rows = await q<{ id: string; kind: string; name: string; account: string | null; label: string | null; username: string | null }>(
    `SELECT id, kind, name, config->>'accountId' AS account, config->>'label' AS label, config->>'username' AS username
       FROM cx_channels WHERE project_id=$1 AND status <> 'paused'`,
    [projectId],
  );
  return rows.map((r) => ({
    channelId: r.id,
    kind: r.kind,
    name: r.name,
    accountId: r.account,
    handles: [r.name, r.label, r.username].filter((h): h is string => !!h),
  }));
}

/** How long a conversation key keeps gathering new items into the same open ticket. */
export const BUCKET_WINDOW_DAYS = 30;

export type BucketDecision =
  | { action: "duplicate"; ticketId: string; itemKey: string }
  | { action: "thread"; ticketId: string; conversationKey: string; bucket: Bucket }
  | { action: "create"; bucket: Bucket };

/**
 * What to do with an incoming item:
 *  - "duplicate": this exact post or comment is already in the inbox, by whatever route. Nothing is created.
 *  - "thread": the same person already has an open ticket for the same page. The item joins it as a new message.
 *  - "create": a new conversation, so a new ticket.
 */
export async function decideBucket(q: Query, projectId: string, item: IncomingItem, profiles: OwnProfile[]): Promise<BucketDecision> {
  const bucket = bucketOf(item, profiles);
  const [seen] = await q<{ ticket_id: string }>("SELECT ticket_id FROM cx_inbox_item_keys WHERE project_id=$1 AND item_key=$2", [projectId, bucket.itemKey]);
  if (seen?.ticket_id) return { action: "duplicate", ticketId: seen.ticket_id, itemKey: bucket.itemKey };
  // The first audience is the ticket this item is filed under; any others get their own ticket from the caller.
  const key = bucket.conversationKeys[0];
  const [open] = await q<{ ticket_id: string }>(
    `SELECT tm.ticket_id FROM cx_inbox_ticket_meta tm JOIN cx_tickets t ON t.id=tm.ticket_id
      WHERE t.project_id=$1 AND tm.conversation_key=$2 AND t.status NOT IN ('solved','closed')
        AND t.created_at > now() - ($3::int * interval '1 day')
      ORDER BY t.created_at DESC LIMIT 1`,
    [projectId, key, BUCKET_WINDOW_DAYS],
  );
  if (open?.ticket_id) return { action: "thread", ticketId: open.ticket_id, conversationKey: key, bucket };
  return { action: "create", bucket };
}

/** Remember that this exact item is in the inbox, so no later route can turn it into a second ticket. */
export async function rememberItem(q: Query, projectId: string, itemKey: string, ticketId: string, messageId: string | null) {
  await q(
    `INSERT INTO cx_inbox_item_keys(project_id,item_key,ticket_id,message_id) VALUES($1,$2,$3,$4)
     ON CONFLICT(project_id,item_key) DO NOTHING`,
    [projectId, itemKey, ticketId, messageId],
  );
}

/** Stamp the conversation a ticket belongs to, so the next item from the same person and page joins it. */
export async function setConversationKey(q: Query, ticketId: string, key: string, reason: string) {
  await q(
    `INSERT INTO cx_inbox_ticket_meta(ticket_id,conversation_key,bucket_reason) VALUES($1,$2,$3)
     ON CONFLICT(ticket_id) DO UPDATE SET conversation_key=excluded.conversation_key, bucket_reason=excluded.bucket_reason, updated_at=now()`,
    [ticketId, key, reason],
  );
}

export type DuplicateGroup = {
  conversationKey: string;
  authorKey: string;
  audience: string;
  /** The brand's label for the page addressed, or "the brand" for a hashtag / keyword bucket. */
  audienceName: string;
  tickets: { id: string; number: number; subject: string; status: string; createdAt: string; assignee: string | null }[];
};

/**
 * Tickets that the bucketing rules would have put together, so a supervisor can see the backlog of duplicates
 * before anything is merged. Read-only: it changes nothing. Tickets created before bucketing existed have no
 * conversation key, so the key is rebuilt here from the contact's handle and the ticket's channel. Tickets already
 * folded into another one (tagged "merged") are left out: they are dealt with, not waiting.
 */
export async function duplicateGroups(q: Query, projectId: string, opts: { days?: number; limit?: number } = {}): Promise<DuplicateGroup[]> {
  const rows = await q<{ conversation_key: string; audience: string; audience_name: string | null; id: string; number: number; subject: string; status: string; created_at: string; assignee: string | null }>(
    `WITH keyed AS (
       SELECT t.id, t.number, t.subject, t.status, t.created_at, COALESCE(NULLIF(u.name,''), u.email) AS assignee,
              COALESCE(t.channel_id, 'brand') AS audience, ch.name AS audience_name,
              t.channel_kind || ':' || lower(COALESCE(NULLIF(c.handles->>t.channel_kind, ''), NULLIF(c.name, ''), 'unknown'))
                || '|' || COALESCE(t.channel_id, 'brand') AS conversation_key
         FROM cx_tickets t
         LEFT JOIN cx_contacts c ON c.id = t.contact_id
         LEFT JOIN cx_channels ch ON ch.id = t.channel_id
         LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.project_id = $1 AND t.created_at > now() - ($2::int * interval '1 day') AND t.contact_id IS NOT NULL
          AND NOT (t.tags ? 'merged')
     )
     SELECT * FROM keyed WHERE conversation_key IN (SELECT conversation_key FROM keyed GROUP BY 1 HAVING count(*) > 1)
      ORDER BY conversation_key, created_at
      LIMIT $3`,
    [projectId, Math.max(1, opts.days ?? 90), Math.min(5000, Math.max(1, opts.limit ?? 2000))],
  );
  const groups = new Map<string, DuplicateGroup>();
  for (const r of rows) {
    let g = groups.get(r.conversation_key);
    if (!g) {
      groups.set(r.conversation_key, (g = {
        conversationKey: r.conversation_key,
        authorKey: r.conversation_key.split("|")[0],
        audience: r.audience,
        audienceName: r.audience === "brand" ? "the brand" : r.audience_name ?? r.audience,
        tickets: [],
      }));
    }
    g.tickets.push({ id: r.id, number: r.number, subject: r.subject, status: r.status, createdAt: new Date(r.created_at).toISOString(), assignee: r.assignee });
  }
  return [...groups.values()].sort((a, b) => b.tickets.length - a.tickets.length);
}
