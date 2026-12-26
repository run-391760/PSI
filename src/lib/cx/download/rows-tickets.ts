import { query } from "@/lib/db";
import { getFieldDefs, getTicketFields, getClassificationTree } from "@/lib/cx/admin/fields";
import { exportDateTime } from "@/lib/format";
import { ticketLink } from "@/lib/cx/inbox/links";
import { crmLabel, hms } from "@/lib/cx/inbox/model";
import { slaStatus } from "@/lib/cx/inbox/sla";
import { listTickets, type TicketFilters } from "@/lib/cx/inbox/store";
import { attributionOf, closeKind } from "@/lib/cx/inbox/workspace";
import { headerRow, resolveColumns, ticketColumns, type ColumnDef } from "./templates";

/** How deep the brand's classification tree goes, so the file carries a column per level that exists. */
export async function classificationDepth(projectId: string) {
  const tree = await getClassificationTree(projectId).catch(() => [] as { level: number }[]);
  return tree.reduce((m, n) => Math.max(m, n.level), 0);
}

/**
 * A ticket's classification as one label per level.
 *
 * A ticket stores the node ids it was given, not a path, so the labels come from the tree. Levels the ticket was
 * never classified at stay empty rather than shifting the deeper labels up a column.
 */
export async function classificationLabels(projectId: string, ticketIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ticketIds.length) return out;
  const [tree, rows] = await Promise.all([
    getClassificationTree(projectId).catch(() => []),
    query<{ ticket_id: string; classification_ids: unknown }>(
      "SELECT ticket_id, classification_ids FROM cx_admin_ticket_fields WHERE project_id=$1 AND ticket_id = ANY($2::text[])",
      [projectId, ticketIds]).catch(() => []),
  ]);
  const byId = new Map(tree.map((n) => [n.id, n]));
  for (const r of rows) {
    const ids = Array.isArray(r.classification_ids) ? (r.classification_ids as string[]) : [];
    const levels: string[] = [];
    for (const id of ids) {
      const n = byId.get(String(id));
      if (n) levels[Math.max(0, n.level - 1)] = n.label;
    }
    out.set(r.ticket_id, [...levels].map((x) => x ?? ""));
  }
  return out;
}

export async function ticketColumnCatalogue(projectId: string): Promise<ColumnDef[]> {
  const [defs, levels] = await Promise.all([
    getFieldDefs(projectId).catch(() => []),
    classificationDepth(projectId),
  ]);
  return ticketColumns({ fields: defs.filter((d) => d.scope === "ticket" && !d.hidden && !d.encrypted).map((d) => ({ key: d.key, label: d.label })), levels });
}

/**
 * Ticket rows, one per ticket, in whatever columns were asked for.
 *
 * This is the one place ticket columns are defined: the inbox toolbar's quick export runs through it with the
 * default set, so a download taken there and one taken from the download centre never disagree.
 */
export async function ticketRows(
  projectId: string, userId: string, f: TicketFilters,
  opts: { ids?: string[]; limit?: number; columns?: { key: string; header?: string }[] | null; includeWorkflow?: boolean } = {},
) {
  const catalogue = await ticketColumnCatalogue(projectId);
  const cols = resolveColumns(catalogue, { picked: opts.columns, includeWorkflow: opts.includeWorkflow });
  const fieldKeys = cols.filter((c) => c.key.startsWith("field:")).map((c) => c.key.slice(6));
  const rows = await listTickets(projectId, userId, f, opts.limit ?? 5000, { ids: opts.ids, fieldKeys });
  const parents = new Map((await query<{ id: string; number: number }>(
    "SELECT id,number FROM cx_tickets WHERE project_id=$1 AND id = ANY($2)", [projectId, rows.map((r) => r.parent_id).filter(Boolean)])).map((r) => [r.id, r.number]));
  const attribution = await attributionOf(projectId, rows.map((r) => r.id));
  const wantsCls = cols.some((c) => /^cls\d$/.test(c.key));
  const wantsFields = fieldKeys.length > 0;
  const wantsState = cols.some((c) => c.key === "queue_waited" || c.key === "reopens");
  const extra = wantsState
    ? await query<{ ticket_id: string; queued_at: string | null; assigned_at: string | null; reopens: number }>(
        `SELECT t.id AS ticket_id, st.queued_at, st.assigned_at, COALESCE(tm.reopen_count,0) AS reopens
           FROM cx_tickets t LEFT JOIN cx_admin_ticket_state st ON st.ticket_id=t.id
           LEFT JOIN cx_inbox_ticket_meta tm ON tm.ticket_id=t.id
          WHERE t.project_id=$1 AND t.id = ANY($2::text[])`, [projectId, rows.map((r) => r.id)]).catch(() => [])
    : [];
  const byId = new Map(extra.map((e) => [e.ticket_id, e]));
  const classification = wantsCls ? await classificationLabels(projectId, rows.map((r) => r.id)) : new Map<string, string[]>();

  const out: (string | number | null)[][] = [headerRow(cols)];
  for (const r of rows) {
    const a = attribution.get(r.id);
    const x = byId.get(r.id);
    const replies = a?.replies ?? 0;
    const done = r.status === "solved" || r.status === "closed";
    const sla = slaStatus(r);
    // A ticket closed without ever answering the customer is not "OK", whatever the first-response clock says: with
    // no reply there is nothing for that clock to measure, and reporting it as met hid 2,651 such tickets (TQ-014).
    const slaCell = sla.breached.length ? `Breached (${sla.breached.join(", ").replace(/_/g, " ")})`
      : done && !replies ? "Closed without a response"
      : !done && !replies ? "Awaiting first response"
      : "OK";
    const levels = classification.get(r.id) ?? [];
    const values = wantsFields ? (await getTicketFields(r.id).catch(() => ({ values: {} as Record<string, unknown> }))).values : {};
    const cell = (c: ColumnDef): string | number | null => {
      if (c.key.startsWith("field:")) { const v = values[c.key.slice(6)]; return v == null ? "" : Array.isArray(v) ? v.join(", ") : String(v); }
      const m = /^cls(\d)$/.exec(c.key);
      if (m) return levels[Number(m[1]) - 1] ?? "";
      switch (c.key) {
        case "number": return r.number;
        case "ticket_id": return r.id;
        case "subject": return r.subject;
        case "link": return ticketLink({ threadKey: r.external_thread_id, mentionUrl: r.mention_url, postUrl: r.post_url, firstBody: r.first_body, ticketId: r.id, brand: projectId });
        case "status": return crmLabel(r.crm_status);
        case "priority": return r.priority;
        case "severity": return r.severity ?? "";
        case "channel": return r.channel_kind;
        case "profile": return r.channel_name ?? "";
        case "media": return r.media_type ?? "";
        case "customer": return r.contact_name ?? "";
        case "email": return r.contact_email ?? "";
        case "handle": return r.contact_handle ?? "";
        case "assignee": return r.assignee_name ?? "";
        case "team": return r.team ?? "";
        case "tags": return r.tags.join(", ");
        case "sentiment": return r.sentiment ?? "";
        case "intent": return r.intent ?? "";
        case "language": return r.language ?? "";
        case "created": return exportDateTime(r.created_at);
        case "assigned_at": return exportDateTime(a?.assigned_at);
        case "first_response": return exportDateTime(r.first_response_at);
        case "frt": return hms(r.first_response_at ? new Date(r.first_response_at).getTime() - new Date(r.created_at).getTime() : null);
        case "first_reply_by": return a?.first_reply_by ?? "";
        case "replies": return replies;
        case "notes": return a?.notes ?? 0;
        case "last_reply_by": return a?.last_reply_by ?? "";
        case "last_reply": return exportDateTime(a?.last_reply_at);
        case "resolved": return exportDateTime(r.resolved_at);
        case "resolution_time": return hms(r.resolved_at ? new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime() : null);
        case "closed_by": return a?.closed_by ?? "";
        case "closed_at": return exportDateTime(a?.closed_at);
        case "close_kind": return closeKind(a?.close_detail ?? null);
        case "responded": return replies ? "Yes" : "No";
        case "sla": return slaCell;
        case "csat": return r.csat ?? "";
        case "messages": return r.messages;
        case "attachments": return r.has_attachment ? "Yes" : "No";
        case "parent": return r.parent_id ? `#${parents.get(r.parent_id) ?? ""}` : "";
        case "children": return r.children || "";
        case "escalated": return exportDateTime(r.escalated_at);
        case "emails_sent": return r.emails_sent || "";
        case "first_response_due": return exportDateTime(r.first_response_due);
        case "resolution_due": return exportDateTime(r.resolution_due);
        case "queue_waited": return hms(x?.queued_at && x?.assigned_at ? new Date(x.assigned_at).getTime() - new Date(x.queued_at).getTime() : null);
        case "reopens": return x?.reopens ?? 0;
        default: return "";
      }
    };
    out.push(cols.map(cell));
  }
  return out;
}
