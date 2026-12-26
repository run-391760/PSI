import { query } from "@/lib/db";
import { exportDateTime } from "@/lib/format";
import { ticketLink } from "@/lib/cx/inbox/links";
import { crmLabel } from "@/lib/cx/inbox/model";
import { CRM_SQL, type TicketFilters } from "@/lib/cx/inbox/store";
import { MEDIA_SQL, MENTION_MEDIA_SQL } from "@/lib/cx/ops/media";
import type { ResolvedScope } from "@/lib/cx/ops/scope-model";
import { headerRow, messageColumns, resolveColumns, type ColumnDef } from "./templates";
import type { DownloadSpec } from "./spec";

type Cell = string | number | null;

/** Date-range SQL in IST, matching the rest of CX: whole days unless a time is given. */
function rangeWhere(col: string, s: Pick<DownloadSpec, "from" | "to" | "fromTime" | "toTime">, p: (v: unknown) => string) {
  const w: string[] = [];
  if (s.from) w.push(`${col} >= ${p(`${s.from}T${s.fromTime ?? "00:00"}:00+05:30`)}::timestamptz`);
  if (s.to) w.push(`${col} <= ${p(`${s.to}T${s.toTime ?? "23:59"}:59+05:30`)}::timestamptz`);
  return w;
}

/**
 * The chosen profiles, as SQL, for a table that holds a ticket (`t`) or a mention (`mn`).
 *
 * A filter that is accepted and then quietly ignored is worse than one that is missing: the file looks scoped and
 * is not. So every template that offers Profiles applies it here, on whatever column that table actually has.
 */
function scopeWhere(kind: "ticket" | "mention", sc: ResolvedScope | null | undefined, p: (v: unknown) => string): string[] {
  if (!sc || sc.all) return [];
  const or: string[] = [];
  if (kind === "ticket") {
    if (sc.channelIds.length) or.push(`t.channel_id = ANY(${p(sc.channelIds)}::text[])`);
    if (sc.sourceKinds.length) or.push(`t.channel_kind = ANY(${p(sc.sourceKinds)}::text[])`);
    if (sc.topicIds.length) or.push(`EXISTS (SELECT 1 FROM cx_mentions sm WHERE sm.ticket_id=t.id AND sm.topic_id = ANY(${p(sc.topicIds)}::text[]))`);
  } else {
    if (sc.topicIds.length) or.push(`mn.topic_id = ANY(${p(sc.topicIds)}::text[])`);
    if (sc.sourceKinds.length) or.push(`mn.source = ANY(${p(sc.sourceKinds)}::text[])`);
  }
  return or.length ? [`(${or.join(" OR ")})`] : ["false"];
}

export async function messageColumnCatalogue(projectId: string): Promise<ColumnDef[]> {
  const { classificationDepth } = await import("./rows-tickets");
  return messageColumns({ levels: await classificationDepth(projectId) });
}

/**
 * Messages: one row per message on a ticket, plus every listening mention that never became one.
 *
 * Tickets alone lose the conversation and mentions alone lose the handling, so both live in one template joined by
 * Ticket Id. "Became a ticket" says which side a row came from.
 */
export async function messageRows(projectId: string, s: DownloadSpec, limit: number, sc?: ResolvedScope | null): Promise<Cell[][]> {
  const catalogue = await messageColumnCatalogue(projectId);
  const cols = resolveColumns(catalogue, { picked: s.columns, includeWorkflow: s.includeWorkflow });

  const params: unknown[] = [projectId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const mw = ["t.project_id=$1", ...rangeWhere("m.created_at", s, p)];
  if (s.media.length) mw.push(`${MEDIA_SQL} = ANY(${p(s.media)}::text[])`);
  if (s.q) mw.push(`(m.body ILIKE ${p(`%${s.q}%`)} OR m.author_name ILIKE $${params.length} OR t.subject ILIKE $${params.length})`);
  if (!s.includeIrrelevant) mw.push("NOT (COALESCE(tm.crm_status,'')='ignored' AND t.status='closed')");
  mw.push(...scopeWhere("ticket", sc, p));

  const onTickets = s.mentionKind === "non_ticket" ? [] : await query<Record<string, unknown>>(
    `SELECT m.id AS message_id, m.ticket_id, t.number AS ticket_number, t.subject AS ticket_subject, ${CRM_SQL} AS ticket_crm,
            m.direction, m.body, m.created_at, m.author_name, m.delivery, jsonb_array_length(COALESCE(m.attachments,'[]'::jsonb)) AS attachments,
            t.channel_kind, ch.name AS profile, ${MEDIA_SQL} AS media, t.sentiment, t.intent, t.language,
            t.external_thread_id, t.id AS tid, c.handles,
            (SELECT mn.url FROM cx_mentions mn WHERE mn.ticket_id=t.id AND mn.url IS NOT NULL LIMIT 1) AS mention_url,
            (SELECT tp.post_url FROM cx_ops_ticket_posts tp WHERE tp.ticket_id=t.id LIMIT 1) AS post_url
       FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id
       LEFT JOIN cx_inbox_ticket_meta tm ON tm.ticket_id=t.id LEFT JOIN cx_channels ch ON ch.id=t.channel_id
       LEFT JOIN cx_contacts c ON c.id=t.contact_id
      WHERE ${mw.join(" AND ")} ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit}`, params).catch(() => []);

  const np: unknown[] = [projectId];
  const q2 = (v: unknown) => { np.push(v); return `$${np.length}`; };
  const nw = ["mn.project_id=$1", "mn.ticket_id IS NULL", ...rangeWhere("COALESCE(mn.published_at, mn.fetched_at)", s, q2)];
  if (s.media.length) nw.push(`${MENTION_MEDIA_SQL} = ANY(${q2(s.media)}::text[])`);
  if (s.q) nw.push(`(mn.body ILIKE ${q2(`%${s.q}%`)} OR mn.author ILIKE $${np.length} OR mn.title ILIKE $${np.length})`);
  if (!s.includeIrrelevant) nw.push("mn.status <> 'ignored'");
  nw.push(...scopeWhere("mention", sc, q2));
  const loose = s.mentionKind === "ticket" ? [] : await query<Record<string, unknown>>(
    `SELECT mn.id AS message_id, mn.body, mn.title, mn.url, mn.author, mn.author_handle, mn.author_followers, mn.source AS channel_kind,
            tp.name AS profile, ${MENTION_MEDIA_SQL} AS media, mn.sentiment, mn.intent, mn.language, mn.country, mn.engagement, mn.status,
            COALESCE(mn.published_at, mn.fetched_at) AS created_at, mn.external_id
       FROM cx_mentions mn LEFT JOIN cx_topics tp ON tp.id=mn.topic_id
      WHERE ${nw.join(" AND ")} ORDER BY COALESCE(mn.published_at, mn.fetched_at) DESC LIMIT ${limit}`, np).catch(() => []);

  const all = [...onTickets.map((r) => ({ r, ticket: true })), ...loose.map((r) => ({ r, ticket: false }))]
    .sort((a, b) => String(b.r.created_at ?? "").localeCompare(String(a.r.created_at ?? "")))
    .slice(0, limit);

  // A message's classification is its ticket's, read from the stored node ids through the tree (never a text path).
  const { classificationLabels } = await import("./rows-tickets");
  const classification = cols.some((c) => /^cls\d$/.test(c.key))
    ? await classificationLabels(projectId, [...new Set(onTickets.map((r) => String(r.tid ?? "")).filter(Boolean))])
    : new Map<string, string[]>();

  const out: Cell[][] = [headerRow(cols)];
  for (const { r, ticket } of all) {
    const levels = classification.get(String(r.tid ?? "")) ?? [];
    const handles = (r.handles ?? {}) as Record<string, string>;
    const eng = (r.engagement ?? {}) as Record<string, number>;
    const cell = (c: ColumnDef): Cell => {
      const m = /^cls(\d)$/.exec(c.key);
      if (m) return levels[Number(m[1]) - 1] ?? "";
      switch (c.key) {
        case "at": return exportDateTime(r.created_at as string);
        case "direction": return ticket ? (r.direction === "out" ? "Outgoing" : r.direction === "note" ? "Private note" : "Incoming") : "Incoming (listening)";
        case "body": return String(r.body ?? r.title ?? "");
        case "link": return ticket
          ? ticketLink({ threadKey: r.external_thread_id as string | null, mentionUrl: r.mention_url as string | null, postUrl: r.post_url as string | null, firstBody: null, ticketId: String(r.tid ?? ""), brand: projectId })
          : String(r.url ?? "");
        case "author": return String(r.author_name ?? r.author ?? "");
        case "handle": return String(r.author_handle ?? handles[String(r.channel_kind ?? "")] ?? "");
        case "followers": return (r.author_followers as number) ?? "";
        case "channel": return String(r.channel_kind ?? "");
        case "profile": return String(r.profile ?? "");
        case "media": return String(r.media ?? "");
        case "sentiment": return String(r.sentiment ?? "");
        case "intent": return String(r.intent ?? "");
        case "language": return String(r.language ?? "");
        case "country": return String(r.country ?? "");
        case "ticket_number": return (r.ticket_number as number) ?? "";
        case "ticket_subject": return String(r.ticket_subject ?? "");
        case "ticket_status": return r.ticket_crm ? crmLabel(String(r.ticket_crm)) : "";
        case "agent": return r.direction === "in" ? "" : String(r.author_name ?? "");
        case "delivery": return String(r.delivery ?? "");
        case "attachments": return (r.attachments as number) ?? 0;
        case "engagement": return Object.entries(eng).map(([k, v]) => `${k}: ${v}`).join(", ");
        case "is_ticket": return ticket ? "Yes" : "No";
        case "irrelevant": return !ticket && r.status === "ignored" ? "Yes" : "";
        case "ticket_id": return String(r.ticket_id ?? r.tid ?? "");
        case "message_id": return String(r.message_id ?? "");
        case "post_id": return String(r.external_id ?? "");
        default: return "";
      }
    };
    out.push(cols.map(cell));
  }
  return out;
}

/** Bookmarks: one row per saved ticket or message, with the note the person left on it. */
export async function bookmarkRows(projectId: string, userId: string, s: DownloadSpec, limit: number): Promise<Cell[][]> {
  const params: unknown[] = [projectId, userId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const w = ["b.project_id=$1", "b.user_id=$2", ...rangeWhere("b.created_at", s, p)];
  if (s.q) w.push(`(b.note ILIKE ${p(`%${s.q}%`)} OR t.subject ILIKE $${params.length} OR m.body ILIKE $${params.length})`);
  const rows = await query<Record<string, unknown>>(
    `SELECT b.created_at, b.note, t.number, t.subject, ${CRM_SQL} AS crm, t.channel_kind, ch.name AS profile,
            COALESCE(NULLIF(c.name,''), c.email) AS customer, m.body AS message, m.direction, m.created_at AS message_at, t.id AS tid, t.external_thread_id
       FROM cx_ops_bookmarks b LEFT JOIN cx_tickets t ON t.id=b.ticket_id
       LEFT JOIN cx_messages m ON m.id=b.message_id
       LEFT JOIN cx_inbox_ticket_meta tm ON tm.ticket_id=t.id LEFT JOIN cx_channels ch ON ch.id=t.channel_id LEFT JOIN cx_contacts c ON c.id=t.contact_id
      WHERE ${w.join(" AND ")} ORDER BY b.created_at DESC LIMIT ${limit}`, params).catch(() => []);
  const head = ["Saved (IST)", "What", "Ticket #", "Subject", "Status", "Channel", "Profile", "Customer", "Your note", "Message", "Message sent (IST)", "Link"];
  return [head, ...rows.map((r) => [
    exportDateTime(r.created_at as string), r.message ? "Message" : "Ticket", (r.number as number) ?? "", String(r.subject ?? ""),
    r.crm ? crmLabel(String(r.crm)) : "", String(r.channel_kind ?? ""), String(r.profile ?? ""), String(r.customer ?? ""),
    String(r.note ?? ""), String(r.message ?? ""), r.message_at ? exportDateTime(r.message_at as string) : "",
    r.tid ? ticketLink({ threadKey: r.external_thread_id as string | null, mentionUrl: null, postUrl: null, firstBody: null, ticketId: String(r.tid), brand: projectId }) : "",
  ] as Cell[])];
}

/** Tasks: one row per task, with the ticket it came from and how it ended. */
export async function taskRows(projectId: string, s: DownloadSpec, limit: number): Promise<Cell[][]> {
  const params: unknown[] = [projectId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const w = ["k.project_id=$1", ...rangeWhere("k.created_at", s, p)];
  if (s.q) w.push(`(k.title ILIKE ${p(`%${s.q}%`)} OR k.description ILIKE $${params.length})`);
  const rows = await query<Record<string, unknown>>(
    `SELECT k.number, k.title, k.description, k.status, k.priority, k.due_at, k.created_at, k.classification_path,
            COALESCE(NULLIF(a.name,''), a.email) AS assignee, COALESCE(NULLIF(cb.name,''), cb.email) AS created_by, t.number AS ticket_number
       FROM cx_ops_tasks k LEFT JOIN users a ON a.id=k.assignee_id LEFT JOIN users cb ON cb.id=k.created_by LEFT JOIN cx_tickets t ON t.id=k.ticket_id
      WHERE ${w.join(" AND ")} ORDER BY k.created_at DESC LIMIT ${limit}`, params).catch(() => []);
  const head = ["Task #", "Title", "Details", "Status", "Priority", "Owner", "Created by", "Created (IST)", "Due (IST)", "Classification", "Ticket #"];
  return [head, ...rows.map((r) => [
    (r.number as number) ?? "", String(r.title ?? ""), String(r.description ?? ""), String(r.status ?? ""), String(r.priority ?? ""),
    String(r.assignee ?? ""), String(r.created_by ?? ""), exportDateTime(r.created_at as string), r.due_at ? exportDateTime(r.due_at as string) : "",
    String(r.classification_path ?? ""), (r.ticket_number as number) ?? "",
  ] as Cell[])];
}

/** Mentions tracker: everything listening picked up, ticket or not. */
export async function mentionRows(projectId: string, s: DownloadSpec, limit: number, sc?: ResolvedScope | null): Promise<Cell[][]> {
  const params: unknown[] = [projectId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const w = ["mn.project_id=$1", ...rangeWhere("COALESCE(mn.published_at, mn.fetched_at)", s, p)];
  if (s.media.length) w.push(`${MENTION_MEDIA_SQL} = ANY(${p(s.media)}::text[])`);
  if (s.q) w.push(`(mn.body ILIKE ${p(`%${s.q}%`)} OR mn.author ILIKE $${params.length} OR mn.title ILIKE $${params.length})`);
  if (!s.includeIrrelevant) w.push("mn.status <> 'ignored'");
  if (s.mentionKind === "ticket") w.push("mn.ticket_id IS NOT NULL");
  if (s.mentionKind === "non_ticket") w.push("mn.ticket_id IS NULL");
  w.push(...scopeWhere("mention", sc, p));
  const rows = await query<Record<string, unknown>>(
    `SELECT mn.source, mn.external_id, mn.url, mn.author, mn.author_handle, mn.author_followers, mn.title, mn.body, mn.language, mn.country,
            mn.published_at, mn.fetched_at, mn.sentiment, mn.sentiment_score, mn.intent, mn.engagement, mn.status, mn.tags,
            ${MENTION_MEDIA_SQL} AS media, tp.name AS topic, t.number AS ticket_number
       FROM cx_mentions mn LEFT JOIN cx_topics tp ON tp.id=mn.topic_id LEFT JOIN cx_tickets t ON t.id=mn.ticket_id
      WHERE ${w.join(" AND ")} ORDER BY COALESCE(mn.published_at, mn.fetched_at) DESC LIMIT ${limit}`, params).catch(() => []);
  const head = ["Published (IST)", "Found (IST)", "Source", "Media type", "Topic", "Author", "Handle", "Followers", "Title", "Text", "Link",
    "Sentiment", "Sentiment score", "Intent", "Language", "Country", "Engagement", "Status", "Tags", "Ticket #", "Post Id"];
  return [head, ...rows.map((r) => {
    const eng = (r.engagement ?? {}) as Record<string, number>;
    return [
      r.published_at ? exportDateTime(r.published_at as string) : "", exportDateTime(r.fetched_at as string),
      String(r.source ?? ""), String(r.media ?? ""), String(r.topic ?? ""), String(r.author ?? ""), String(r.author_handle ?? ""),
      (r.author_followers as number) ?? "", String(r.title ?? ""), String(r.body ?? ""), String(r.url ?? ""),
      String(r.sentiment ?? ""), (r.sentiment_score as number) ?? "", String(r.intent ?? ""), String(r.language ?? ""), String(r.country ?? ""),
      Object.entries(eng).map(([k, v]) => `${k}: ${v}`).join(", "), String(r.status ?? ""),
      (Array.isArray(r.tags) ? r.tags : []).join(", "), (r.ticket_number as number) ?? "", String(r.external_id ?? ""),
    ] as Cell[];
  })];
}

/** CSAT and survey answers: one row per rating, with the ticket and the agent it is about. */
export async function csatRows(projectId: string, s: DownloadSpec, limit: number, sc?: ResolvedScope | null): Promise<Cell[][]> {
  const params: unknown[] = [projectId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const w = ["r.project_id=$1", ...rangeWhere("r.created_at", s, p)];
  if (sc && !sc.all) w.push(`(t.id IS NULL OR ${scopeWhere("ticket", sc, p).join(" AND ") || "true"})`);
  const rows = await query<Record<string, unknown>>(
    `SELECT r.created_at, r.score, r.comment, r.sentiment, sv.name AS survey, t.number AS ticket_number, t.subject,
            COALESCE(NULLIF(u.name,''), u.email) AS assignee, COALESCE(NULLIF(c.name,''), c.email) AS customer, t.channel_kind
       FROM cx_survey_responses r LEFT JOIN cx_surveys sv ON sv.id=r.survey_id LEFT JOIN cx_tickets t ON t.id=r.ticket_id
       LEFT JOIN users u ON u.id=t.assignee_id LEFT JOIN cx_contacts c ON c.id=COALESCE(r.contact_id, t.contact_id)
      WHERE ${w.join(" AND ")} ORDER BY r.created_at DESC LIMIT ${limit}`, params).catch(() => []);
  const head = ["Answered (IST)", "Survey", "Score", "Comment", "Sentiment", "Ticket #", "Subject", "Channel", "Customer", "Agent"];
  return [head, ...rows.map((r) => [
    exportDateTime(r.created_at as string), String(r.survey ?? ""), (r.score as number) ?? "", String(r.comment ?? ""), String(r.sentiment ?? ""),
    (r.ticket_number as number) ?? "", String(r.subject ?? ""), String(r.channel_kind ?? ""), String(r.customer ?? ""), String(r.assignee ?? ""),
  ] as Cell[])];
}

/** Brand posts: what you published or scheduled, and who approved it. */
export async function postRows(projectId: string, s: DownloadSpec, limit: number, sc?: ResolvedScope | null): Promise<Cell[][]> {
  const params: unknown[] = [projectId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const w = ["p.project_id=$1", ...rangeWhere("COALESCE(p.published_at, p.scheduled_at, p.created_at)", s, p)];
  if (s.postType.length) w.push(`p.status = ANY(${p(s.postType)}::text[])`);
  // A post records the networks it went to, not channel rows, so a picked profile is matched by its network.
  if (sc && !sc.all) {
    const or: string[] = [];
    if (sc.sourceKinds.length) or.push(`p.channels ?| ${p(sc.sourceKinds)}::text[]`);
    if (sc.channelIds.length) or.push(`EXISTS (SELECT 1 FROM cx_channels sch WHERE sch.id = ANY(${p(sc.channelIds)}::text[]) AND p.channels ? sch.kind)`);
    w.push(or.length ? `(${or.join(" OR ")})` : "false");
  }
  const rows = await query<Record<string, unknown>>(
    `SELECT p.title, p.body, p.status, p.channels, p.media, p.link_url, p.scheduled_at, p.published_at, p.created_at, p.origin,
            COALESCE(NULLIF(a.name,''), a.email) AS author, COALESCE(NULLIF(ap.name,''), ap.email) AS approver, cp.name AS campaign
       FROM cx_pub_posts p LEFT JOIN users a ON a.id=p.author_id LEFT JOIN users ap ON ap.id=p.approver_id
       LEFT JOIN cx_pub_campaigns cp ON cp.id=p.campaign_id
      WHERE ${w.join(" AND ")} ORDER BY COALESCE(p.published_at, p.scheduled_at, p.created_at) DESC LIMIT ${limit}`, params).catch(() => []);
  const head = ["Published (IST)", "Scheduled (IST)", "Created (IST)", "Status", "Title", "Text", "Posted to", "Attachments", "Link", "Campaign", "Author", "Approved by", "Origin"];
  return [head, ...rows.map((r) => [
    r.published_at ? exportDateTime(r.published_at as string) : "", r.scheduled_at ? exportDateTime(r.scheduled_at as string) : "",
    exportDateTime(r.created_at as string), String(r.status ?? ""), String(r.title ?? ""), String(r.body ?? ""),
    (Array.isArray(r.channels) ? r.channels : []).join(", "), (Array.isArray(r.media) ? r.media : []).length,
    String(r.link_url ?? ""), String(r.campaign ?? ""), String(r.author ?? ""), String(r.approver ?? ""), String(r.origin ?? ""),
  ] as Cell[])];
}

export type { TicketFilters };
