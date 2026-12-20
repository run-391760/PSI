import { query, transaction } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { CRM_SQL, listAgents, logEvent, setOverlay } from "./store";

/**
 * Close every open ticket of a brand posted (or created) before a moment (Super Admin clean-up: "don't let old tickets
 * stay open"), optionally narrowed by assignee, queue, platform, profile, status, priority and sentiment. Tickets become
 * Closed (a new message from the customer starts a new ticket), leave the assignment queue and keep their assignee for
 * reporting; nothing is sent to customers and no surveys go out. Each ticket's activity records the close; hand-off
 * tasks on them complete.
 */
export type BulkCloseFilter = {
  /** User ids, and "none" for unassigned. */
  assignees?: string[];
  /** in_agent = in the queue and handed to an agent; waiting = in the queue, not handed out; not_queued = outside it. */
  queue?: "in_agent" | "waiting" | "not_queued" | null;
  /** Channel kinds: facebook, instagram, linkedin, news… */
  platforms?: string[];
  /** Connected profiles (cx_channels ids). */
  profiles?: string[];
  /** Effective statuses: new, open, assigned, wip, responded, reopened, follow_up, pending, on_hold. */
  statuses?: string[];
  priorities?: string[];
  sentiments?: string[];
};
export type BulkClosePreview = {
  total: number; assigned: number; unassigned: number; queued: number; oldest: string | null;
  byPlatform: { id: string; n: number }[]; byAssignee: { id: string | null; name: string; n: number }[];
};
export type BulkCloseOptions = {
  agents: { id: string; name: string; role?: string }[];
  platforms: { id: string; n: number }[];
  profiles: { id: string; name: string; kind: string }[];
};

const OPEN = "t.status NOT IN ('solved','closed')";
/** A ticket's age: when the customer (or the article's author) posted, i.e. its first incoming message, or when the
 * ticket was created if that is earlier. News found today about a two-week-old article is two weeks old. */
const POSTED = "LEAST(t.created_at, COALESCE((SELECT min(m.created_at) FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='in'), t.created_at))";
const FROM = "FROM cx_tickets t LEFT JOIN cx_admin_ticket_state s ON s.ticket_id=t.id LEFT JOIN cx_inbox_ticket_meta tm ON tm.ticket_id=t.id";
export const OPEN_STATUSES = ["new", "open", "assigned", "wip", "responded", "reopened", "follow_up", "pending", "on_hold"];

const list = (v: unknown, ok: (x: string) => boolean = () => true) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 100 && ok(x)))].slice(0, 100) : [];

/** Validated filter (unknown values dropped). */
export function cleanFilter(f: BulkCloseFilter | null | undefined): BulkCloseFilter {
  return {
    assignees: list(f?.assignees),
    queue: f?.queue && ["in_agent", "waiting", "not_queued"].includes(f.queue) ? f.queue : null,
    platforms: list(f?.platforms, (x) => /^[a-z0-9_]+$/.test(x)),
    profiles: list(f?.profiles),
    statuses: list(f?.statuses, (x) => OPEN_STATUSES.includes(x)),
    priorities: list(f?.priorities, (x) => ["urgent", "high", "normal", "low"].includes(x)),
    sentiments: list(f?.sentiments, (x) => ["positive", "neutral", "negative", "mixed"].includes(x)),
  };
}

function where(projectId: string, before: Date, raw: BulkCloseFilter) {
  const f = cleanFilter(raw);
  const params: unknown[] = [projectId, before.toISOString()];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  // A parent stays open while one of its child tickets is open: its children are closed first (an earlier batch, if
  // they match too) and the parent is picked up by a later batch; a child the clean-up leaves open keeps it open.
  const w = ["t.project_id=$1", OPEN, `${POSTED} < $2`,
    "NOT EXISTS (SELECT 1 FROM cx_inbox_ticket_meta k JOIN cx_tickets c ON c.id=k.ticket_id WHERE k.parent_id=t.id AND c.status NOT IN ('solved','closed'))"];
  if (f.assignees?.length) {
    const none = f.assignees.includes("none"), people = f.assignees.filter((x) => x !== "none");
    w.push(none && people.length ? `(t.assignee_id IS NULL OR t.assignee_id = ANY(${p(people)}::text[]))` : none ? "t.assignee_id IS NULL" : `t.assignee_id = ANY(${p(people)}::text[])`);
  }
  if (f.queue === "in_agent") w.push("COALESCE(s.in_queue,false) AND t.assignee_id IS NOT NULL");
  if (f.queue === "waiting") w.push("COALESCE(s.in_queue,false) AND t.assignee_id IS NULL");
  if (f.queue === "not_queued") w.push("NOT COALESCE(s.in_queue,false)");
  if (f.platforms?.length) w.push(`t.channel_kind = ANY(${p(f.platforms)}::text[])`);
  if (f.profiles?.length) w.push(`t.channel_id = ANY(${p(f.profiles)}::text[])`);
  if (f.statuses?.length) w.push(`${CRM_SQL} = ANY(${p(f.statuses)}::text[])`);
  if (f.priorities?.length) w.push(`t.priority = ANY(${p(f.priorities)}::text[])`);
  if (f.sentiments?.length) w.push(`t.sentiment = ANY(${p(f.sentiments)}::text[])`);
  return { sql: w.join(" AND "), params };
}

/** Choices for the filters: the brand's people, platforms that have open tickets (with counts) and connected profiles. */
export async function bulkCloseOptions(projectId: string): Promise<BulkCloseOptions> {
  const [agents, platforms, profiles] = await Promise.all([
    listAgents(projectId),
    query<{ id: string; n: number }>(`SELECT t.channel_kind AS id, count(*)::int AS n FROM cx_tickets t WHERE t.project_id=$1 AND ${OPEN} GROUP BY 1 ORDER BY 2 DESC`, [projectId]),
    query<{ id: string; name: string; kind: string }>("SELECT id, name, kind FROM cx_channels WHERE project_id=$1 ORDER BY kind, name", [projectId]),
  ]);
  return { agents: agents.map((a) => ({ id: a.id, name: a.name, role: a.role })), platforms, profiles };
}

export async function previewBulkClose(projectId: string, before: Date, filter: BulkCloseFilter = {}): Promise<BulkClosePreview> {
  const { sql, params } = where(projectId, before, filter);
  const [[r], byPlatform, byAssignee] = await Promise.all([
    query<{ total: number; assigned: number; queued: number; oldest: string | null }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE t.assignee_id IS NOT NULL)::int AS assigned,
              count(*) FILTER (WHERE s.in_queue)::int AS queued, min(${POSTED}) AS oldest ${FROM} WHERE ${sql}`, params),
    query<{ id: string; n: number }>(`SELECT t.channel_kind AS id, count(*)::int AS n ${FROM} WHERE ${sql} GROUP BY 1 ORDER BY 2 DESC`, params),
    query<{ id: string | null; name: string; n: number }>(
      `SELECT t.assignee_id AS id, COALESCE(NULLIF(u.name,''), u.email, 'Unassigned') AS name, count(*)::int AS n ${FROM} LEFT JOIN users u ON u.id=t.assignee_id WHERE ${sql} GROUP BY 1,2 ORDER BY 3 DESC LIMIT 50`, params),
  ]);
  return { total: r.total, assigned: r.assigned, unassigned: r.total - r.assigned, queued: r.queued, oldest: r.oldest ? new Date(r.oldest).toISOString() : null, byPlatform, byAssignee };
}

export async function bulkCloseBefore(projectId: string, before: Date, actor: { id: string; name: string }, label: string, filter: BulkCloseFilter = {}) {
  if (!(before instanceof Date) || Number.isNaN(before.getTime())) throw new AppError("Pick a valid date and time.");
  if (before.getTime() > Date.now() + 60_000) throw new AppError("Pick a moment in the past.");
  const { sql, params } = where(projectId, before, filter);
  let closed = 0;
  // Batches keep each transaction short, so agents' clicks never wait long behind the clean-up.
  for (;;) {
    const ids = (await query<{ id: string }>(`SELECT t.id ${FROM} WHERE ${sql} ORDER BY t.created_at LIMIT 200`, params)).map((r) => r.id);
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
