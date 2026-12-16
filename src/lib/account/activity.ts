import { query } from "@/lib/db";
import { actionLabel } from "@/lib/cx/admin/activity";

export type MyActivityRow = { id: string; at: string; label: string; target: string; brand: string | null; ticketId: string | null };

/**
 * The signed-in user's own recent activity across every brand they work in: sign-ins, password changes,
 * settings changes, replies and notes, and status changes. Sign-ins and password changes are recorded once
 * per brand (see `trackUser`), so those are shown once without a brand.
 */
export async function myActivity(userId: string, days = 30, limit = 100): Promise<MyActivityRow[]> {
  const rows = await query<{ id: string; at: string | Date; action: string; target: string; detail: string; brand: string | null; ticket_id: string | null }>(
    `SELECT * FROM (
       SELECT 'a:'||a.id AS id, a.created_at AS at, a.action, a.target, a.detail, p.name AS brand, NULL::text AS ticket_id
         FROM cx_admin_audit a JOIN projects p ON p.id=a.project_id
        WHERE a.actor_id=$1 AND a.created_at >= now() - ($2::int * interval '1 day')
       UNION ALL
       SELECT 'm:'||m.id, m.created_at, CASE WHEN m.direction='note' THEN 'ticket.note' ELSE 'ticket.reply' END, '#'||t.number, '', p.name, t.id
         FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id JOIN projects p ON p.id=t.project_id
        WHERE m.author_user_id=$1 AND m.direction IN ('out','note') AND m.created_at >= now() - ($2::int * interval '1 day')
       UNION ALL
       SELECT 's:'||s.id, s.started_at, 'agent.status', s.status, '', p.name, NULL
         FROM cx_admin_status_log s JOIN projects p ON p.id=s.project_id
        WHERE s.user_id=$1 AND s.started_at >= now() - ($2::int * interval '1 day')
     ) x ORDER BY x.at DESC LIMIT $3`,
    [userId, days, limit * 4],
  );
  const seen = new Set<string>();
  const out: MyActivityRow[] = [];
  for (const r of rows) {
    const at = (r.at instanceof Date ? r.at : new Date(r.at)).toISOString();
    const personal = r.action.startsWith("auth.");
    if (personal) {
      const key = `${r.action}|${r.detail}|${at.slice(0, 19)}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const label = r.action === "agent.status" ? `Set status to ${r.target}` : actionLabel(r.action, r.detail);
    out.push({ id: r.id, at, label, target: r.action === "agent.status" ? "" : r.target, brand: personal ? null : r.brand, ticketId: r.ticket_id });
    if (out.length >= limit) break;
  }
  return out;
}
