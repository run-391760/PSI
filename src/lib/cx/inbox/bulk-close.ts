import { query, transaction } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { logEvent, setOverlay } from "./store";

/**
 * Close every open ticket of a brand posted (or created) before a moment (Super Admin clean-up: "don't let old tickets stay
 * open"). Tickets become Closed (a new message from the customer starts a new ticket), leave the assignment queue
 * and keep their assignee for reporting; nothing is sent to customers and no surveys go out. Each ticket's activity
 * records the close; hand-off tasks on them complete.
 */
export type BulkClosePreview = { total: number; assigned: number; unassigned: number; queued: number; oldest: string | null };

const OPEN = "t.status NOT IN ('solved','closed')";
/** A ticket's age: when the customer (or the article's author) posted, i.e. its first incoming message, or when the
 * ticket was created if that is earlier. News found today about a two-week-old article is two weeks old. */
const POSTED = "LEAST(t.created_at, COALESCE((SELECT min(m.created_at) FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='in'), t.created_at))";

export async function previewBulkClose(projectId: string, before: Date): Promise<BulkClosePreview> {
  const [r] = await query<{ total: number; assigned: number; queued: number; oldest: string | null }>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE t.assignee_id IS NOT NULL)::int AS assigned,
            count(*) FILTER (WHERE s.in_queue)::int AS queued, min(${POSTED}) AS oldest
       FROM cx_tickets t LEFT JOIN cx_admin_ticket_state s ON s.ticket_id=t.id
      WHERE t.project_id=$1 AND ${OPEN} AND ${POSTED} < $2`,
    [projectId, before.toISOString()],
  );
  return { total: r.total, assigned: r.assigned, unassigned: r.total - r.assigned, queued: r.queued, oldest: r.oldest ? new Date(r.oldest).toISOString() : null };
}

export async function bulkCloseBefore(projectId: string, before: Date, actor: { id: string; name: string }, label: string) {
  if (!(before instanceof Date) || Number.isNaN(before.getTime())) throw new AppError("Pick a valid date and time.");
  if (before.getTime() > Date.now() + 60_000) throw new AppError("Pick a moment in the past.");
  let closed = 0;
  // Batches keep each transaction short, so agents' clicks never wait long behind the clean-up.
  for (;;) {
    const ids = (await query<{ id: string }>(`SELECT t.id FROM cx_tickets t WHERE t.project_id=$1 AND ${OPEN} AND ${POSTED} < $2 ORDER BY t.created_at LIMIT 200`, [projectId, before.toISOString()])).map((r) => r.id);
    if (!ids.length) break;
    await transaction(async (q) => {
      await q(`UPDATE cx_tickets SET status='closed', resolved_at=COALESCE(resolved_at, now()), updated_at=now() WHERE id = ANY($1::text[]) AND status NOT IN ('solved','closed')`, [ids]);
      await q("UPDATE cx_admin_ticket_state SET in_queue=false, updated_at=now() WHERE ticket_id = ANY($1::text[]) AND in_queue", [ids]);
      for (const id of ids) {
        await setOverlay(q, id, null);
        await logEvent(q, id, actor.name, "update", `Closed: clean-up of tickets from before ${label}`);
      }
    });
    const { settleHandOffTasks } = await import("@/lib/cx/ops/tasks");
    await settleHandOffTasks(projectId, ids);
    closed += ids.length;
    if (closed > 200_000) break;
  }
  const { track } = await import("@/lib/cx/admin/activity");
  await track(projectId, "ticket.bulk_close", `${closed} tickets`, `Closed every open ticket from before ${label}`);
  return closed;
}
