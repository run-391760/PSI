import { query } from "@/lib/db";
import { ticketLink } from "./links";
import { crmLabel, effectiveStatus } from "./model";
import { rangeSql } from "./stream";

/**
 * "What did this agent do?" in one sheet: every reply, note and ticket action (status, assignment, tags, merge,
 * reminders, emails…) the picked people made in the dates, one row each in time order, with the ticket, the
 * customer's message it answered and the response. Dates are when the work was done (India time), not when the
 * ticket was created, so an old ticket answered today is in today's sheet.
 */
export type WorkRange = { from?: string; to?: string; fromTime?: string; toTime?: string };
type Cell = string | number | null;

export const WORK_HEADER = ["Date & time (IST)", "Agent", "Action", "Ticket #", "Link", "Channel", "Profile", "Customer", "Subject",
  "Customer's message", "Response / what was done", "Delivery", "Ticket status now", "Assigned to now"];
const ACTIONS: Record<string, string> = {
  update: "Ticket change", merge: "Merge", parent: "Parent / child", task: "Task", reminder: "Reminder", compose: "Email",
  coaching: "Coaching note", severity: "Severity", sentiment: "Sentiment", reviewed: "Review", lock: "Lock", mention: "Mention", survey: "Survey",
};
/** "2026-12-22 14:05" in India time. */
const ist = (d: string | Date) => new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 16).replace("T", " ");
/** Status changes that only repeat what a reply did (the reply row already stands for it). */
const REPLY_ECHO = /^(replied with status → |status → Closed \(replied\)$)/;

type Row = {
  at: string; who: string; action: string; detail: string; delivery: string | null; delivery_error: string | null; moderation: string | null;
  id: string; number: number; subject: string; channel_kind: string; profile: string | null; customer: string | null; status: string; overlay: string | null;
  assignee_id: string | null; last_direction: string | null; assignee: string | null; external_thread_id: string | null; mention_url: string | null; post_url: string | null; customer_msg: string | null;
};

export async function agentWorkRows(projectId: string, userIds: string[], range: WorkRange, limit = 20_000): Promise<Cell[][]> {
  const people = await query<{ id: string; name: string; email: string }>(
    `SELECT u.id, COALESCE(NULLIF(u.name,''),u.email) AS name, u.email FROM users u
      WHERE u.id = ANY($2) AND (u.id = (SELECT owner_id FROM projects WHERE id=$1) OR EXISTS (SELECT 1 FROM cx_members m WHERE m.project_id=$1 AND m.user_id=u.id))`,
    [projectId, userIds],
  );
  if (!people.length) return [WORK_HEADER];
  const params: unknown[] = [projectId, people.map((x) => x.id), [...new Set(people.flatMap((x) => [x.name, x.email]))]];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const when = rangeSql("src.created_at", range, p).map((w) => `AND ${w}`).join(" ");
  const ticketCols = `t.id, t.number, t.subject, t.channel_kind, ch.name AS profile, COALESCE(NULLIF(c.name,''), c.email, c.phone) AS customer, t.status, tm.crm_status AS overlay,
    t.assignee_id, (SELECT x.direction FROM cx_messages x WHERE x.ticket_id=t.id AND x.direction IN ('in','out') AND COALESCE(x.delivery,'sent') <> 'failed' ORDER BY x.created_at DESC LIMIT 1) AS last_direction,
    COALESCE(NULLIF(a.name,''), a.email) AS assignee, t.external_thread_id, (SELECT tp.post_url FROM cx_ops_ticket_posts tp WHERE tp.ticket_id=t.id LIMIT 1) AS post_url,
    (SELECT mm2.url FROM cx_mentions mm2 WHERE mm2.ticket_id=t.id AND mm2.url IS NOT NULL LIMIT 1) AS mention_url,
    (SELECT i.body FROM cx_messages i WHERE i.ticket_id=t.id AND i.direction='in' AND i.created_at <= src.created_at ORDER BY i.created_at DESC LIMIT 1) AS customer_msg`;
  const joins = `JOIN cx_tickets t ON t.id = src.ticket_id LEFT JOIN cx_inbox_ticket_meta tm ON tm.ticket_id=t.id LEFT JOIN cx_channels ch ON ch.id=t.channel_id
    LEFT JOIN cx_contacts c ON c.id=t.contact_id LEFT JOIN users a ON a.id=t.assignee_id`;
  const rows = await query<Row>(
    `SELECT * FROM (
       SELECT src.created_at AS at, COALESCE(NULLIF(u.name,''), u.email) AS who, CASE src.direction WHEN 'out' THEN 'Reply' ELSE 'Note' END AS action,
              src.body AS detail, src.delivery, src.delivery_error, mm.moderation, ${ticketCols}
         FROM cx_messages src ${joins} JOIN users u ON u.id=src.author_user_id LEFT JOIN cx_inbox_message_meta mm ON mm.message_id=src.id
        WHERE t.project_id=$1 AND src.author_user_id = ANY($2) AND src.direction IN ('out','note') AND COALESCE(src.author_name,'') <> 'Automation' ${when}
       UNION ALL
       SELECT src.created_at, src.actor, src.kind, src.detail, NULL, NULL, NULL, ${ticketCols}
         FROM cx_inbox_events src ${joins}
        WHERE t.project_id=$1 AND src.actor = ANY($3) ${when}
     ) w ORDER BY at, number LIMIT ${Math.max(1, Math.min(50_000, Math.floor(limit)))}`,
    params,
  );
  const out: Cell[][] = [WORK_HEADER];
  for (const r of rows) {
    const isMsg = r.action === "Reply" || r.action === "Note";
    if (!isMsg && REPLY_ECHO.test(r.detail)) continue;
    const delivery = !isMsg ? "" : r.action === "Note" ? "Internal note" : r.moderation === "deleted" ? "Deleted on the platform"
      : r.delivery === "failed" ? `Failed${r.delivery_error ? `: ${r.delivery_error}` : ""}` : r.delivery === "stored" ? `Not sent${r.delivery_error ? `: ${r.delivery_error}` : ""}`
      : r.delivery_error ? `Sent (${r.delivery_error})` : "Sent";
    out.push([
      ist(r.at), r.who, isMsg ? r.action : ACTIONS[r.action] ?? r.action, r.number,
      ticketLink({ threadKey: r.external_thread_id, mentionUrl: r.mention_url, postUrl: r.post_url, ticketId: r.id, brand: projectId }),
      r.channel_kind, r.profile ?? "", r.customer ?? "", r.subject, (r.customer_msg ?? "").slice(0, 5000), (r.detail ?? "").slice(0, 5000), delivery,
      crmLabel(effectiveStatus({ status: r.status, overlay: r.overlay, assignee_id: r.assignee_id, last_direction: r.last_direction })), r.assignee ?? "",
    ]);
  }
  return out;
}
