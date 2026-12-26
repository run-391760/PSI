import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { agentsOf } from "@/lib/cx/insights/team";
import { queueExemptIds } from "./rotation";
import { displayPresence } from "./presence";
import { audit } from "./audit";
import { sendAdminEmail } from "./mailer";
import { breakOverrun, cleanupDue, distribute, distributeRouted, orderQueue, pushNow, segmentFor, type AssignmentType, type QueueAgent, type Segment } from "./pure/queue";
import { iso } from "./util";

/**
 * Queue engine (H1–H10, G10, C16). WP1 inbox helpers:
 *   await queueTicket(projectId, ticketId)              // push a ticket into the queue (done automatically for new tickets when enabled)
 *   const q = await queueInfo(projectId, ticketIds)       // { [ticketId]: { queuedAt, agentId, minutes, tone } } for the queue timer
 *   const s = await myQueueStatus(projectId, userId)      // agent status widget data
 */
export type QueueSettings = { enabled: boolean; assignmentType: AssignmentType; maxPerAgent: number; cleanupMinutes: number | null; resetOnStatus: boolean; resetAfterMinutes: number; removeOn: string[]; segments: Segment[]; byTimezone: boolean; rrCursor: number;
  /**
   * Push buffer: the most untouched tickets the queue will put on one agent. The rest stay in the shared pool, in
   * order, for whoever is free to take with "Pick next" — so a ticket is never stranded on someone who stepped away.
   * 0 turns the buffer off and pushes to each agent's limit, as the queue did before.
   */
  pushBuffer: number;
  /** Paused for the whole team: nothing is handed out (new tickets still line up); agents can still pick by hand. */ paused: boolean; pausedBy: string | null; pausedAt: string | null };
/** What Settings saves (pause has its own switch; the cursor is the engine's). */
export type EditableQueueSettings = Omit<QueueSettings, "rrCursor" | "paused" | "pausedBy" | "pausedAt">;
export type UserStatus = { id: string; name: string; available: boolean; limit_minutes: number | null; position: number };

/**
 * Automatic presence (a browser tab that stopped reporting) must never move tickets at once. A dropped connection,
 * a closed laptop lid or a rate-limited heartbeat used to turn an agent Offline, hand their whole queue back and
 * then hand it out again seconds later: 7,981 moves for 790 tickets (TQ-002). An agent who really has gone is
 * still picked up, by the tick, once this many minutes have passed with no sign of them and no work on the ticket.
 */
export const AUTO_GRACE_MIN = 10;
/** How often the queue may take one ticket back off an agent before it stops trying. */
export const REQUEUE_LIMIT = 3;
/**
 * A queued ticket the agent has not touched: nothing written on it since it was handed over, and never opened
 * either. Opening a ticket is work — the agent is reading it, and the customer may already be waiting on a reply
 * being typed — so the queue leaves it alone (TQ-002). Needs aliases s (ticket state) and t (ticket), $2 = agent.
 */
const UNWORKED = `NOT EXISTS (SELECT 1 FROM cx_messages m WHERE m.ticket_id=t.id AND m.author_user_id=$2 AND m.created_at >= s.assigned_at)
        AND NOT EXISTS (SELECT 1 FROM cx_inbox_locks lk WHERE lk.ticket_id=t.id AND lk.user_id=$2 AND lk.seen_at >= s.assigned_at)`;

export async function getQueueSettings(projectId: string): Promise<QueueSettings> {
  const [r] = await query<{ enabled: boolean; assignment_type: AssignmentType; max_per_agent: number; cleanup_minutes: number | null; reset_on_status: boolean; reset_after_minutes: number; remove_on: string[]; segments: Segment[]; by_timezone: boolean; rr_cursor: number; push_buffer: number | null; paused: boolean | null; paused_by: string | null; paused_at: string | null }>(
    "SELECT * FROM cx_admin_queue_settings WHERE project_id=$1", [projectId]);
  return {
    enabled: r?.enabled ?? false, assignmentType: r?.assignment_type ?? "round_robin", maxPerAgent: r?.max_per_agent ?? 10, cleanupMinutes: r?.cleanup_minutes ?? null,
    resetOnStatus: r?.reset_on_status ?? true, resetAfterMinutes: r?.reset_after_minutes ?? 0, removeOn: r?.remove_on ?? ["pending", "on_hold", "solved", "closed"], segments: r?.segments ?? [], byTimezone: r?.by_timezone ?? false, rrCursor: r?.rr_cursor ?? 0,
    pushBuffer: Math.max(0, r?.push_buffer ?? 2),
    paused: !!r?.paused, pausedBy: r?.paused_by ?? null, pausedAt: iso(r?.paused_at) ?? null,
  };
}

export async function saveQueueSettings(projectId: string, s: EditableQueueSettings, actor: { id: string; name: string }) {
  const segments = s.segments.filter((x) => x.name.trim() && x.match.length).map((x) => ({ ...x, id: x.id || randomUUID(), name: x.name.trim().slice(0, 60), weight: Math.round(Number(x.weight) || 0), userGroupId: typeof x.userGroupId === "string" && x.userGroupId ? x.userGroupId.slice(0, 64) : null, match: x.match.map((m) => ({ field: m.field, values: m.values.map((v) => v.trim()).filter(Boolean) })).filter((m) => m.values.length) }));
  await query(
    `INSERT INTO cx_admin_queue_settings(project_id,enabled,assignment_type,max_per_agent,cleanup_minutes,reset_on_status,reset_after_minutes,remove_on,segments,by_timezone,push_buffer) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11)
     ON CONFLICT(project_id) DO UPDATE SET enabled=excluded.enabled, assignment_type=excluded.assignment_type, max_per_agent=excluded.max_per_agent, cleanup_minutes=excluded.cleanup_minutes,
       reset_on_status=excluded.reset_on_status, reset_after_minutes=excluded.reset_after_minutes, remove_on=excluded.remove_on, segments=excluded.segments, by_timezone=excluded.by_timezone, push_buffer=excluded.push_buffer, updated_at=now()`,
    [projectId, s.enabled, s.assignmentType, Math.min(200, Math.max(1, s.maxPerAgent || 10)), s.cleanupMinutes ? Math.max(1, s.cleanupMinutes) : null, s.resetOnStatus, Math.max(0, s.resetAfterMinutes || 0), JSON.stringify(s.removeOn), JSON.stringify(segments), s.byTimezone, Math.min(50, Math.max(0, Math.round(Number(s.pushBuffer) || 0)))],
  );
  await audit(projectId, actor, "queue.settings", s.enabled ? `on, ${s.assignmentType}` : "off");
}

export async function listStatuses(projectId: string) {
  return query<UserStatus>("SELECT id,name,available,limit_minutes,position FROM cx_admin_user_statuses WHERE project_id=$1 ORDER BY position, name", [projectId]);
}
export async function saveStatus(projectId: string, s: { id?: string; name: string; available: boolean; limit_minutes: number | null }) {
  const name = s.name.trim().slice(0, 40);
  if (!name) throw new AppError("Name the status.");
  if (s.id) await query("UPDATE cx_admin_user_statuses SET name=$3,available=$4,limit_minutes=$5 WHERE id=$1 AND project_id=$2", [s.id, projectId, name, s.available, s.limit_minutes]);
  else await query("INSERT INTO cx_admin_user_statuses(id,project_id,name,available,limit_minutes,position) VALUES($1,$2,$3,$4,$5,(SELECT COALESCE(MAX(position),0)+1 FROM cx_admin_user_statuses WHERE project_id=$2))", [randomUUID(), projectId, name, s.available, s.limit_minutes]);
}
export async function deleteStatus(projectId: string, id: string) {
  await query("DELETE FROM cx_admin_user_statuses WHERE id=$1 AND project_id=$2", [id, projectId]);
}

export type QueueAgentRow = { id: string; name: string; email: string; role: string; team: string | null; status: "available" | "break" | "offline"; statusName: string; statusId: string | null; since: string; paused: boolean; /** Who paused them (themselves or an admin). */ pausedBy: string | null; capacity: number; officeStart: string | null; officeEnd: string | null; timezone: string | null; load: number; limit: number | null; overrun: boolean; lastAssignedAt: string | null;
  /** Of `load`, how many the queue pushed and they have not opened, replied to or picked themselves: what the push buffer caps. */ buffered: number;
  /** "auto": the status follows the browser heartbeat; "manual": the agent picked it. */ presence: "auto" | "manual";
  /** When their browser last reported in, for showing how current the status is. */ lastSeenAt: string | null;
  /**
   * The stored status says Available but nothing has reported in since. For display only: `status` is left exactly as
   * stored, because the assignment engine reads it and must not start skipping people on the strength of a heartbeat
   * that may simply have been rate-limited.
   */ stale: boolean };

export async function queueAgents(projectId: string): Promise<QueueAgentRow[]> {
  const [members, settings, statuses, exempt] = await Promise.all([agentsOf(projectId), getQueueSettings(projectId), listStatuses(projectId), queueExemptIds(projectId)]);
  // Only agents take queued tickets: the Super Admin (brand owner), Admins and Supervisors are never in the rotation.
  // Nor is anyone in a user group marked "does not take queued or assigned tickets" — a grievance team or war room
  // works tickets without being handed them (see admin/rotation).
  const agents = members.filter((m) => m.role === "agent" && !m.owner && !exempt.has(m.id));
  const rows = await query<{ user_id: string; status: string; status_id: string | null; since: string; paused: boolean; paused_by: string | null; capacity: number | null; office_start: string | null; office_end: string | null; timezone: string | null; last_assigned_at: string | null; presence: string | null; last_seen_at: string | null }>(
    "SELECT user_id,status,status_id,since,paused,paused_by,capacity,office_start,office_end,timezone,last_assigned_at,presence,last_seen_at FROM cx_admin_agents WHERE project_id=$1", [projectId]);
  // `buffered` is the push-buffer count: pushed by the queue (not picked by hand) and untouched since — the agent has
  // written nothing on it and never opened it. Anything they have started no longer holds a slot open.
  const loads = await query<{ agent: string; n: number; buffered: number }>(
    `SELECT s.queue_agent AS agent, count(*)::int AS n,
            count(*) FILTER (WHERE NOT COALESCE(s.pulled,false)
              AND NOT EXISTS (SELECT 1 FROM cx_messages m WHERE m.ticket_id=t.id AND m.author_user_id=s.queue_agent AND m.created_at >= COALESCE(s.assigned_at,s.queued_at))
              AND NOT EXISTS (SELECT 1 FROM cx_inbox_locks lk WHERE lk.ticket_id=t.id AND lk.user_id=s.queue_agent AND lk.seen_at >= COALESCE(s.assigned_at,s.queued_at)))::int AS buffered
       FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id
      WHERE s.project_id=$1 AND s.in_queue AND s.queue_agent IS NOT NULL AND t.status NOT IN ('solved','closed') GROUP BY 1`, [projectId]);
  const teamTz = await query<{ name: string; timezone: string; start_time: string; end_time: string }>("SELECT t.name,s.timezone,s.start_time,s.end_time FROM cx_admin_team_settings s JOIN cx_teams t ON t.id=s.team_id WHERE s.project_id=$1", [projectId]);
  return agents.map((a) => {
    const r = rows.find((x) => x.user_id === a.id);
    const st = statuses.find((s) => s.id === r?.status_id);
    const tz = teamTz.find((t) => t.name === a.team);
    const status = (r?.status ?? "offline") as QueueAgentRow["status"];
    const since = iso(r?.since) ?? new Date().toISOString();
    return {
      id: a.id, name: a.name, email: a.email, role: a.role, team: a.team, status, statusName: st?.name ?? (status === "available" ? "Available" : status === "break" ? "Away" : "Offline"), statusId: r?.status_id ?? null, since,
      paused: r?.paused ?? false, pausedBy: r?.paused ? r.paused_by ?? null : null, capacity: r?.capacity ?? settings.maxPerAgent, officeStart: r?.office_start ?? tz?.start_time ?? null, officeEnd: r?.office_end ?? tz?.end_time ?? null, timezone: r?.timezone ?? tz?.timezone ?? null,
      load: loads.find((l) => l.agent === a.id)?.n ?? 0, buffered: loads.find((l) => l.agent === a.id)?.buffered ?? 0, limit: st?.limit_minutes ?? null, overrun: status === "break" && breakOverrun(since, st?.limit_minutes), lastAssignedAt: iso(r?.last_assigned_at),
      presence: r?.presence === "manual" ? "manual" : "auto",
      lastSeenAt: iso(r?.last_seen_at),
      stale: displayPresence({ status: r?.status, presence: r?.presence, lastSeenAt: iso(r?.last_seen_at), known: !!r }).stale,
    };
  });
}

async function upsertAgent(projectId: string, userId: string, set: Record<string, unknown>) {
  const cols = Object.keys(set);
  await query(
    `INSERT INTO cx_admin_agents(project_id,user_id${cols.map((c) => `,${c}`).join("")}) VALUES($1,$2${cols.map((_, i) => `,$${i + 3}`).join("")})
     ON CONFLICT(project_id,user_id) DO UPDATE SET ${cols.map((c) => `${c}=excluded.${c}`).join(",")}`,
    [projectId, userId, ...Object.values(set)],
  );
}

/** Agent sets their own status: "available", "offline" or a custom status id (break with optional limit). */
export async function setAgentStatus(projectId: string, userId: string, status: string, actorName: string, opts: { automatic?: boolean } = {}) {
  const statuses = await listStatuses(projectId);
  const custom = statuses.find((s) => s.id === status);
  const kind = status === "available" || custom?.available ? "available" : status === "offline" ? "offline" : custom ? "break" : null;
  if (!kind) throw new AppError("Unknown status.");
  const name = custom?.name ?? (kind === "available" ? "Available" : "Offline");
  await query("UPDATE cx_admin_status_log SET ended_at=now() WHERE project_id=$1 AND user_id=$2 AND ended_at IS NULL", [projectId, userId]);
  await query("INSERT INTO cx_admin_status_log(id,project_id,user_id,status) VALUES($1,$2,$3,$4)", [randomUUID(), projectId, userId, name]);
  await upsertAgent(projectId, userId, { status: kind, status_id: custom?.id ?? null, since: new Date(), overrun_notified: false });
  const s = await getQueueSettings(projectId);
  // Reset My Queue (H5): leaving "available" returns unworked queued tickets (immediately or after the delay, via the
  // tick job). A status the agent chose is taken at its word; one the heartbeat worked out waits out AUTO_GRACE_MIN
  // in the tick instead, so a brief disconnect no longer empties and refills their queue (TQ-002).
  if (kind !== "available" && !opts.automatic && s.resetOnStatus && s.resetAfterMinutes === 0) await resetQueue(projectId, userId, `${actorName} (status ${name})`);
  if (kind === "available") await runQueue(projectId).catch(() => {});
}

export async function setAgentSettings(projectId: string, userId: string, p: { capacity?: number | null; officeStart?: string | null; officeEnd?: string | null; timezone?: string | null }, actor: { id: string; name: string }) {
  const hhmm = (v?: string | null) => (v && /^\d{2}:\d{2}$/.test(v) ? v : null);
  await upsertAgent(projectId, userId, { capacity: p.capacity ? Math.min(200, Math.max(1, p.capacity)) : null, office_start: hhmm(p.officeStart), office_end: hhmm(p.officeEnd), timezone: p.timezone || null });
  await audit(projectId, actor, "queue.agent", userId, JSON.stringify(p));
}

/**
 * Pause / resume one agent's queue (H7): a paused agent gets no new tickets and keeps the ones they have. An admin
 * may pause anyone; an agent may pause themselves, but not resume a pause an admin put on them.
 */
export async function pauseAgent(projectId: string, userId: string, paused: boolean, actor: { id: string; name: string }, opts: { self?: boolean } = {}) {
  if (opts.self) {
    // A pause someone else set is theirs to lift: the agent can neither resume it nor re-pause it as their own.
    const [cur] = await query<{ paused: boolean; paused_by: string | null }>("SELECT paused, paused_by FROM cx_admin_agents WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
    if (cur?.paused && cur.paused_by && cur.paused_by !== userId) throw new AppError("An admin paused your queue. Ask them to resume it.", 403);
  }
  await upsertAgent(projectId, userId, { paused, paused_by: paused ? actor.id : null });
  await audit(projectId, actor, paused ? "queue.pause" : "queue.resume", userId);
  if (!paused) await runQueue(projectId).catch(() => {});
}

/** Pause / resume the whole queue: while paused nothing is handed out; tickets keep lining up in order. */
export async function setQueuePaused(projectId: string, paused: boolean, actor: { id: string; name: string }) {
  await query(
    `INSERT INTO cx_admin_queue_settings(project_id,paused,paused_by,paused_at) VALUES($1,$2,$3,CASE WHEN $2 THEN now() END)
     ON CONFLICT(project_id) DO UPDATE SET paused=$2, paused_by=$3, paused_at=CASE WHEN $2 THEN now() END, updated_at=now()`,
    [projectId, paused, paused ? actor.id : null],
  );
  await audit(projectId, actor, paused ? "queue.pause_all" : "queue.resume_all", paused ? "paused" : "resumed");
  return paused ? { paused: true, assigned: 0 } : { paused: false, assigned: (await runQueue(projectId)).assigned };
}

/**
 * A person (not the queue) changed the assignee of tickets, e.g. a supervisor assigning a ticket, or an agent handing
 * one they can't answer to a colleague, an Admin or the Super Admin with a note:
 * - to an agent in the rotation: the ticket is in that agent's queue (even if it wasn't queued before) and counts
 *   toward their limit (no longer the previous agent's);
 * - to anyone else (Super Admin, Admin, Supervisor): it leaves the queue, so the queue never takes it back
 *   or hands it to someone else, and it stops counting toward the previous agent's limit;
 * - to nobody: it goes back to the waiting list and the queue assigns it again.
 */
export async function handOff(projectId: string, ticketIds: string[], assigneeId: string | null) {
  if (!ticketIds.length) return;
  if (!assigneeId) {
    const s = await getQueueSettings(projectId);
    if (!s.enabled) {
      await query("UPDATE cx_admin_ticket_state SET queue_agent=NULL, assigned_at=NULL, queued_at=now(), updated_at=now() WHERE project_id=$1 AND ticket_id = ANY($2) AND in_queue", [projectId, ticketIds]);
      return;
    }
    await query(
      `INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at,updated_at)
       SELECT t.id, t.project_id, true, now(), now() FROM cx_tickets t WHERE t.project_id=$1 AND t.id = ANY($2) AND t.assignee_id IS NULL
          AND t.status NOT IN ('solved','closed') AND NOT (t.status = ANY($3::text[]))
       ON CONFLICT(ticket_id) DO UPDATE SET in_queue=true, queue_agent=NULL, assigned_at=NULL, queued_at=now(), updated_at=now()`,
      [projectId, ticketIds, s.removeOn],
    );
    return;
  }
  const [roster, exempt] = await Promise.all([agentsOf(projectId), queueExemptIds(projectId)]);
  const inRotation = roster.some((m) => m.id === assigneeId && m.role === "agent" && !m.owner) && !exempt.has(assigneeId);
  if (inRotation)
    // Assigned to an agent: the ticket is in that agent's queue (Queued tickets, their limit), whether or not it was
    // queued before (e.g. assigned from All conversations, or created while the queue was off).
    await query(
      `INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at,queue_agent,assigned_at,updated_at)
       SELECT t.id, t.project_id, true, now(), $3, now(), now() FROM cx_tickets t WHERE t.project_id=$1 AND t.id = ANY($2) AND t.status NOT IN ('solved','closed')
       ON CONFLICT(ticket_id) DO UPDATE SET in_queue=true, queue_agent=$3, assigned_at=now(), queued_at=COALESCE(cx_admin_ticket_state.queued_at, now()), updated_at=now()`,
      [projectId, ticketIds, assigneeId],
    );
  else
    await query("UPDATE cx_admin_ticket_state SET in_queue=false, queue_agent=NULL, updated_at=now() WHERE project_id=$1 AND ticket_id = ANY($2) AND in_queue", [projectId, ticketIds]);
}

/**
 * Tickets the queue gave to someone who isn't an agent (the Super Admin, an Admin or a Supervisor: from before only
 * agents were in the rotation, or set by an automation rule) go back to the queue for the agents, worked on or not,
 * keeping their place in line. A ticket counts as given by the queue when it is still marked queued or when the
 * queue made its last assignment; tickets a person handed to an admin on purpose (Assign with note) stay put.
 * Nothing moves while the brand has no agents. Run by the queue every minute and when the queue page opens.
 */
export async function requeueFromNonAgents(projectId: string, opts: { agentIds?: string[]; settings?: QueueSettings } = {}) {
  // Only while the queue is on and not paused: otherwise nobody would hand the ticket out again.
  const s = opts.settings ?? (await getQueueSettings(projectId));
  if (!s.enabled || s.paused) return 0;
  const ids = opts.agentIds ?? (await agentsOf(projectId)).filter((m) => m.role === "agent" && !m.owner).map((m) => m.id);
  if (!ids.length) return 0;
  // Exempt people hold the cases they took on purpose; the sweep must leave those alone, or a grievance ticket
  // would be pulled back into the queue the moment they picked it up.
  const keep = [...new Set([...ids, ...(await queueExemptIds(projectId))])];
  const rows = await query<{ id: string; holder: string }>(
    `SELECT t.id, t.assignee_id AS holder FROM cx_tickets t LEFT JOIN cx_admin_ticket_state s ON s.ticket_id=t.id
      WHERE t.project_id=$1 AND t.status NOT IN ('solved','closed') AND NOT (t.status = ANY($3::text[])) AND t.assignee_id IS NOT NULL AND NOT (t.assignee_id = ANY($2::text[]))
        AND (COALESCE(s.in_queue,false) OR (
          SELECT e.actor FROM cx_inbox_events e WHERE e.ticket_id=t.id
             AND ((e.kind='queue' AND e.detail LIKE 'Assigned to %') OR (e.kind='update' AND e.detail ~ '(^|; )(assigned|unassigned)($|;)'))
           ORDER BY e.created_at DESC LIMIT 1) = 'Queue')`,
    [projectId, keep, s.removeOn],
  );
  for (const r of rows) {
    await query("UPDATE cx_tickets SET assignee_id=NULL, updated_at=now() WHERE id=$1 AND assignee_id=$2", [r.id, r.holder]);
    await query(
      `INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at,updated_at) VALUES($1,$2,true,now(),now())
       ON CONFLICT(ticket_id) DO UPDATE SET in_queue=true, queue_agent=NULL, assigned_at=NULL, queued_at=COALESCE(cx_admin_ticket_state.queued_at, now()), updated_at=now()`,
      [r.id, projectId],
    );
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Queue','queue',$3)", [randomUUID(), r.id, "Unassigned: only agents take queued tickets (back in the queue)"]);
  }
  if (rows.length) {
    const { settleHandOffTasks } = await import("@/lib/cx/ops/tasks");
    await settleHandOffTasks(projectId, rows.map((r) => r.id));
  }
  return rows.length;
}

/** Return an agent's queued tickets they haven't worked on to the waiting queue. */
export async function resetQueue(projectId: string, userId: string, actor: string) {
  const rows = await query<{ ticket_id: string }>(
    `SELECT s.ticket_id FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id
      WHERE s.project_id=$1 AND s.queue_agent=$2 AND s.in_queue AND t.status NOT IN ('solved','closed') AND t.assignee_id=$2
        AND NOT COALESCE(s.pulled,false)
        AND ${UNWORKED}
        AND COALESCE(s.requeues,0) < ${REQUEUE_LIMIT}`,
    [projectId, userId],
  );
  for (const r of rows) await unassign(r.ticket_id, userId, actor, "returned to queue");
  return rows.length;
}

async function unassign(ticketId: string, userId: string, actor: string, why: string) {
  await query("UPDATE cx_tickets SET assignee_id=NULL, updated_at=now() WHERE id=$1 AND assignee_id=$2", [ticketId, userId]);
  await query("UPDATE cx_admin_ticket_state SET queue_agent=NULL, assigned_at=NULL, queued_at=now(), requeues=COALESCE(requeues,0)+1, updated_at=now() WHERE ticket_id=$1", [ticketId]);
  await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,$3,'queue',$4)", [randomUUID(), ticketId, actor, `Unassigned: ${why}`]);
}

/** Put a ticket in the waiting queue (segment computed now). */
export async function queueTicket(projectId: string, ticketId: string) {
  const s = await getQueueSettings(projectId);
  const [t] = await query<{ tags: string[] | null; email: string | null; channel_kind: string; priority: string }>(
    "SELECT c.tags,c.email,t.channel_kind,t.priority FROM cx_tickets t LEFT JOIN cx_contacts c ON c.id=t.contact_id WHERE t.id=$1 AND t.project_id=$2", [ticketId, projectId]);
  if (!t) return;
  const seg = segmentFor(s.segments, { contactTags: t.tags ?? [], email: t.email, channel: t.channel_kind, priority: t.priority });
  await query(
    `INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at,segment) VALUES($1,$2,true,now(),$3)
     ON CONFLICT(ticket_id) DO UPDATE SET in_queue=true, queued_at=COALESCE(cx_admin_ticket_state.queued_at,now()), segment=excluded.segment, updated_at=now()`,
    [ticketId, projectId, seg?.name ?? null],
  );
}

type RunResult = { assigned: number; cleaned: number; removed: number; paused?: boolean; /** Waiting tickets deliberately left in the shared pool for agents to pull. */ pooled?: number };
const runs = ((globalThis as { synapseQueueRuns?: Map<string, Promise<RunResult>> }).synapseQueueRuns ??= new Map());

/**
 * Assign waiting tickets, apply cleanup (H6) and removal (G10), timed resets (H5). Runs for one brand never overlap
 * (they queue behind each other): two at once could both see an agent under their limit and both give them a ticket.
 */
export async function runQueue(projectId: string): Promise<RunResult> {
  const next = (runs.get(projectId) ?? Promise.resolve(null as unknown as RunResult)).catch(() => null).then(() => runQueueOnce(projectId));
  runs.set(projectId, next);
  try {
    return await next;
  } finally {
    if (runs.get(projectId) === next) runs.delete(projectId);
  }
}

async function runQueueOnce(projectId: string): Promise<RunResult> {
  const s = await getQueueSettings(projectId);
  if (!s.enabled) return { assigned: 0, cleaned: 0, removed: 0 };
  // G10: leave the queue on configured statuses.
  const removed = await query("UPDATE cx_admin_ticket_state st SET in_queue=false, updated_at=now() FROM cx_tickets t WHERE t.id=st.ticket_id AND st.project_id=$1 AND st.in_queue AND t.status = ANY($2) RETURNING st.ticket_id", [projectId, s.removeOn]);
  const agents = await queueAgents(projectId);
  const agentIds = agents.map((a) => a.id);
  // Tickets someone took by hand leave the waiting list: an agent's count toward their limit; anyone else's leave the
  // queue (the person chose to handle it, so the queue never takes it back).
  await query(
    `UPDATE cx_admin_ticket_state st SET queue_agent=CASE WHEN t.assignee_id = ANY($2::text[]) THEN t.assignee_id END, in_queue = t.assignee_id = ANY($2::text[]),
            assigned_at=CASE WHEN t.assignee_id = ANY($2::text[]) THEN COALESCE(st.assigned_at,now()) END, updated_at=now()
       FROM cx_tickets t WHERE t.id=st.ticket_id AND st.project_id=$1 AND st.in_queue AND st.queue_agent IS NULL AND t.assignee_id IS NOT NULL`,
    [projectId, agentIds],
  );
  let cleaned = 0;
  // Tickets the queue gave to a non-agent go back to the queue for the agents (before handing out, so they're handed out now).
  cleaned += await requeueFromNonAgents(projectId, { agentIds, settings: s });
  // Paused: nothing is handed out or taken back; tickets keep lining up in order until it is resumed.
  if (s.paused) return { assigned: 0, cleaned, removed: removed.length, paused: true };
  if (s.cleanupMinutes || s.resetAfterMinutes || s.resetOnStatus) {
    const busy = await query<{ ticket_id: string; queue_agent: string; assigned_at: string; last_action: string | null; opened_at: string | null; requeues: number; pulled: boolean }>(
      `SELECT s.ticket_id,s.queue_agent,s.assigned_at,COALESCE(s.requeues,0) AS requeues,COALESCE(s.pulled,false) AS pulled,
              (SELECT max(m.created_at) FROM cx_messages m WHERE m.ticket_id=s.ticket_id AND m.author_user_id=s.queue_agent) AS last_action,
              (SELECT max(lk.seen_at) FROM cx_inbox_locks lk WHERE lk.ticket_id=s.ticket_id AND lk.user_id=s.queue_agent) AS opened_at
         FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id WHERE s.project_id=$1 AND s.in_queue AND s.queue_agent IS NOT NULL AND t.assignee_id=s.queue_agent AND t.status NOT IN ('solved','closed')`, [projectId]);
    for (const b of busy) {
      const assignedAt = iso(b.assigned_at)!;
      const la = b.last_action ? iso(b.last_action) : null;
      // Opening a ticket counts as taking it on, for the status reset only: the agent is reading it and may be
      // typing. Smart cleanup still goes by what was written, so an opened-and-abandoned ticket is still reclaimed.
      const opened = !la && b.opened_at && Date.parse(iso(b.opened_at)!) >= Date.parse(assignedAt);
      const a = agents.find((x) => x.id === b.queue_agent);
      // A status the heartbeat worked out gets AUTO_GRACE_MIN before anything moves, however the brand set the delay.
      const delayMin = a?.presence === "auto" ? Math.max(s.resetAfterMinutes, AUTO_GRACE_MIN) : s.resetAfterMinutes;
      // A ticket the agent picked out of the pool themselves is theirs: a status change does not take it back (smart
      // cleanup still does, so nothing abandoned is left to rot).
      const resetDue = s.resetOnStatus && delayMin > 0 && a && a.status !== "available" && Date.now() - Date.parse(a.since) >= delayMin * 60_000 && !la && !opened && !b.pulled;
      const due = resetDue || (!la && cleanupDue(assignedAt, la, s.cleanupMinutes));
      if (!due) continue;
      // Past the cap the queue stops passing the ticket round and leaves it where it is. Said once in the ticket's
      // history, so a supervisor can see which tickets nobody is picking up instead of watching them circle (TQ-002).
      if (b.requeues >= REQUEUE_LIMIT) {
        if (b.requeues === REQUEUE_LIMIT) {
          await query("UPDATE cx_admin_ticket_state SET requeues=requeues+1, updated_at=now() WHERE ticket_id=$1", [b.ticket_id]);
          await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Queue','queue',$3)",
            [randomUUID(), b.ticket_id, `Left with the current agent: the queue has already returned this ticket ${REQUEUE_LIMIT} times. Assign it by hand.`]);
        }
        continue;
      }
      await unassign(b.ticket_id, b.queue_agent, "Queue", resetDue ? "agent status changed" : `no action within ${s.cleanupMinutes} min (smart cleanup)`);
      cleaned++;
    }
  }
  const waiting = await query<{ id: string; priority: string; due: string | null; created_at: string; segment: string | null; contact_id: string | null }>(
    `SELECT t.id,t.priority,LEAST(t.first_response_due,t.resolution_due) AS due,t.created_at,s.segment,t.contact_id FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id
      WHERE s.project_id=$1 AND s.in_queue AND s.queue_agent IS NULL AND t.assignee_id IS NULL AND t.status NOT IN ('solved','closed')
      ORDER BY COALESCE((SELECT w.weight FROM unnest($2::text[], $3::int[]) AS w(name, weight) WHERE w.name = s.segment), 0) DESC,
               CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, LEAST(t.first_response_due,t.resolution_due) NULLS LAST, t.created_at
      LIMIT 2000`, [projectId, s.segments.map((x) => x.name), s.segments.map((x) => Math.round(Number(x.weight) || 0))]);
  if (!waiting.length) return { assigned: 0, cleaned, removed: removed.length };
  const weights = Object.fromEntries(s.segments.map((x) => [x.name, x.weight]));
  const ordered = orderQueue(waiting.map((w) => ({ ...w, due: iso(w.due), created_at: iso(w.created_at)!, segmentWeight: weights[w.segment ?? ""] ?? 0 })));
  const prev = s.assignmentType === "priority"
    ? await query<{ contact_id: string; assignee_id: string }>("SELECT DISTINCT ON (contact_id) contact_id,assignee_id FROM cx_tickets WHERE project_id=$1 AND contact_id = ANY($2) AND assignee_id IS NOT NULL ORDER BY contact_id, updated_at DESC", [projectId, ordered.map((o) => o.contact_id).filter(Boolean)])
    : [];
  const pool: QueueAgent[] = agents.map((a) => ({ id: a.id, status: a.status, paused: a.paused, load: a.load, buffered: a.buffered, capacity: a.capacity, lastAssignedAt: a.lastAssignedAt, officeStart: a.officeStart, officeEnd: a.officeEnd, timezone: a.timezone }));
  // Segments routed to a user group (Settings → Users) only go to that group's members.
  const routed = s.segments.filter((x) => x.userGroupId);
  const groupMembers = new Map<string, string[]>();
  if (routed.length) {
    const { userIdsForUserGroup } = await import("./users");
    for (const seg of routed) groupMembers.set(seg.name, await userIdsForUserGroup(projectId, seg.userGroupId));
  }
  // Push buffer (0 = off): ordinary tickets go out only up to each agent's buffer and the rest stay in the shared
  // pool in this same order, so "Pick next" hands out the top of it. Urgent work and anything close to its SLA never
  // waits for someone to come and get it: it bypasses the buffer and pushes up to the agent's limit.
  const now = new Date();
  const pushLimit = s.pushBuffer > 0 ? s.pushBuffer : null;
  const tickets = ordered.map((o) => ({ id: o.id, previousAgentId: prev.find((p) => p.contact_id === o.contact_id)?.assignee_id ?? null, allowed: o.segment ? groupMembers.get(o.segment) ?? null : null, bypass: pushLimit !== null && pushNow({ priority: o.priority, due: o.due }, now) }));
  const { assignments, cursor } = routed.length
    ? distributeRouted(s.assignmentType, pool, tickets, s.rrCursor, now, s.byTimezone, pushLimit)
    : distribute(s.assignmentType, pool, tickets, s.rrCursor, now, s.byTimezone, pushLimit);
  for (const a of assignments) {
    const [ok] = await query("UPDATE cx_tickets SET assignee_id=$2, updated_at=now() WHERE id=$1 AND assignee_id IS NULL RETURNING id", [a.ticketId, a.agentId]);
    if (!ok) continue;
    await query("UPDATE cx_admin_ticket_state SET queue_agent=$2, assigned_at=now(), pulled=false, updated_at=now() WHERE ticket_id=$1", [a.ticketId, a.agentId]);
    await query("UPDATE cx_admin_agents SET last_assigned_at=now() WHERE project_id=$1 AND user_id=$2", [projectId, a.agentId]);
    const name = agents.find((x) => x.id === a.agentId)?.name ?? "agent";
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Queue','queue',$3)", [randomUUID(), a.ticketId, `Assigned to ${name} (${s.assignmentType.replace(/_/g, " ")})`]);
  }
  await query("UPDATE cx_admin_queue_settings SET rr_cursor=$2 WHERE project_id=$1", [projectId, cursor]);
  return { assigned: assignments.length, cleaned, removed: removed.length, pooled: Math.max(0, ordered.length - assignments.length) };
}

/**
 * Pull: the agent takes the top ticket of the shared pool that is theirs to take (H5b, TQ-002/TQ-004). The pool is
 * ordered exactly as the push side orders it — segment weight, then priority, then nearest SLA, then oldest — so
 * "Pick next" and an automatic hand-out agree about what comes next.
 *
 * Unlike the old Pick next, which took whichever id the page had rendered, this checks the three things that made
 * tickets land on the wrong person: the agent is in the rotation and not paused, they are under their limit, and a
 * segment routed to a user group only goes to that group. The claim itself is a conditional UPDATE, so when two
 * agents press the button at the same moment the loser moves on to the next ticket instead of both getting one.
 */
export async function pullNext(projectId: string, userId: string, actorName: string) {
  const [s, agents] = await Promise.all([getQueueSettings(projectId), queueAgents(projectId)]);
  const me = agents.find((a) => a.id === userId);
  if (!me) throw new AppError("Only agents take tickets from the queue.", 403);
  if (me.paused) throw new AppError(me.pausedBy && me.pausedBy !== userId ? "An admin paused your queue. Ask them to resume it." : "Your queue is paused: resume it to take tickets.", 409);
  if (me.load >= me.capacity) throw new AppError(`You are at your limit of ${me.capacity} open queued ${me.capacity === 1 ? "ticket" : "tickets"}. Finish one first.`, 409);

  const waiting = await query<{ id: string; number: number; priority: string; due: string | null; created_at: string; segment: string | null }>(
    `SELECT t.id,t.number,t.priority,LEAST(t.first_response_due,t.resolution_due) AS due,t.created_at,s.segment
       FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id
      WHERE s.project_id=$1 AND s.in_queue AND s.queue_agent IS NULL AND t.assignee_id IS NULL AND t.status NOT IN ('solved','closed')
      LIMIT 2000`, [projectId]);
  if (!waiting.length) return null;
  const weights = Object.fromEntries(s.segments.map((x) => [x.name, x.weight]));
  const ordered = orderQueue(waiting.map((w) => ({ ...w, due: iso(w.due), created_at: iso(w.created_at)!, segmentWeight: weights[w.segment ?? ""] ?? 0 })));

  // Segments routed to a user group: only that group's members may pull them.
  const routed = s.segments.filter((x) => x.userGroupId);
  const mine = new Set<string>();
  if (routed.length) {
    const { userIdsForUserGroup } = await import("./users");
    for (const seg of routed) if ((await userIdsForUserGroup(projectId, seg.userGroupId)).includes(userId)) mine.add(seg.name);
  }
  const routedNames = new Set(routed.map((x) => x.name));

  for (const t of ordered) {
    if (t.segment && routedNames.has(t.segment) && !mine.has(t.segment)) continue;
    const [ok] = await query<{ id: string }>("UPDATE cx_tickets SET assignee_id=$2, updated_at=now() WHERE id=$1 AND assignee_id IS NULL RETURNING id", [t.id, userId]);
    if (!ok) continue; // somebody else got there first
    await query("UPDATE cx_admin_ticket_state SET queue_agent=$2, assigned_at=now(), pulled=true, updated_at=now() WHERE ticket_id=$1", [t.id, userId]);
    await query("UPDATE cx_admin_agents SET last_assigned_at=now() WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,$3,'queue',$4)", [randomUUID(), t.id, actorName, "Picked the next ticket from the queue"]);
    return { ticketId: t.id, number: t.number, waiting: ordered.length - 1 };
  }
  return null;
}

/** Break overrun (H4): notify + email once per break. */
export async function checkBreaks(projectId: string) {
  const agents = (await queueAgents(projectId)).filter((a) => a.overrun);
  if (!agents.length) return 0;
  const { notify } = await import("@/lib/jobs/queue");
  const [p] = await query<{ owner_id: string; email: string }>("SELECT p.owner_id,u.email FROM projects p JOIN users u ON u.id=p.owner_id WHERE p.id=$1", [projectId]);
  let n = 0;
  for (const a of agents) {
    const [row] = await query("UPDATE cx_admin_agents SET overrun_notified=true WHERE project_id=$1 AND user_id=$2 AND NOT overrun_notified RETURNING user_id", [projectId, a.id]);
    if (!row || !p) continue;
    n++;
    const text = `${a.name} has been on "${a.statusName}" since ${new Date(a.since).toUTCString()}, over the ${a.limit}-minute limit.`;
    await notify({ ownerId: p.owner_id, projectId, tool: "CX Queue", severity: "warning", title: `Break over limit: ${a.name}`, body: text, link: `/cx/settings/queue?brand=${projectId}` });
    await sendAdminEmail(projectId, { to: [p.email], subject: `Break over limit: ${a.name}`, text });
  }
  return n;
}

export async function waitingTickets(projectId: string) {
  const rows = await query<{ id: string; number: number; subject: string; priority: string; channel_kind: string; queued_at: string; assigned_at: string | null; queue_agent: string | null; segment: string | null; status: string; due: string | null }>(
    `SELECT t.id,t.number,t.subject,t.priority,t.channel_kind,t.status,s.queued_at,s.assigned_at,s.queue_agent,s.segment,LEAST(t.first_response_due,t.resolution_due) AS due
       FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id WHERE s.project_id=$1 AND s.in_queue AND t.status NOT IN ('solved','closed') ORDER BY s.queued_at LIMIT 300`, [projectId]);
  return rows.map((r) => ({ ...r, queued_at: iso(r.queued_at)!, assigned_at: iso(r.assigned_at), due: iso(r.due) }));
}

/** Queue timer data for inbox rows (C16). */
export async function queueInfo(projectId: string, ticketIds: string[]) {
  if (!ticketIds.length) return {};
  const { adminSettings } = await import("./settings");
  const st = await adminSettings(projectId);
  const rows = await query<{ ticket_id: string; queued_at: string | null; assigned_at: string | null; queue_agent: string | null; in_queue: boolean }>(
    "SELECT ticket_id,queued_at,assigned_at,queue_agent,in_queue FROM cx_admin_ticket_state WHERE project_id=$1 AND ticket_id = ANY($2)", [projectId, ticketIds]);
  return Object.fromEntries(rows.filter((r) => r.in_queue && st.showQueueTimer).map((r) => {
    const since = iso(r.assigned_at ?? r.queued_at)!;
    const minutes = Math.floor((Date.now() - Date.parse(since)) / 60_000);
    return [r.ticket_id, { queuedAt: iso(r.queued_at), agentId: r.queue_agent, minutes, tone: minutes < st.queueTimerMinutes ? "good" : "critical" }];
  })) as Record<string, { queuedAt: string | null; agentId: string | null; minutes: number; tone: "good" | "critical" }>;
}

export async function myQueueStatus(projectId: string, userId: string) {
  const [agents, statuses, s] = await Promise.all([queueAgents(projectId), listStatuses(projectId), getQueueSettings(projectId)]);
  const me = agents.find((a) => a.id === userId) ?? null;
  return { enabled: s.enabled, me, statuses };
}

export async function statusLog(projectId: string, limit = 200) {
  const rows = await query<{ id: string; name: string; status: string; started_at: string; ended_at: string | null }>(
    "SELECT l.id,u.name,l.status,l.started_at,l.ended_at FROM cx_admin_status_log l JOIN users u ON u.id=l.user_id WHERE l.project_id=$1 ORDER BY l.started_at DESC LIMIT $2", [projectId, limit]);
  return rows.map((r) => ({ ...r, started_at: iso(r.started_at)!, ended_at: iso(r.ended_at) }));
}

export async function teamZones(projectId: string) {
  return query<{ team_id: string; name: string; timezone: string | null; start_time: string | null; end_time: string | null }>(
    "SELECT t.id AS team_id,t.name,s.timezone,s.start_time,s.end_time FROM cx_teams t LEFT JOIN cx_admin_team_settings s ON s.team_id=t.id WHERE t.project_id=$1 ORDER BY t.name", [projectId]);
}
export async function saveTeamZone(projectId: string, teamId: string, z: { timezone: string; start: string; end: string }) {
  const [t] = await query("SELECT 1 FROM cx_teams WHERE id=$1 AND project_id=$2", [teamId, projectId]);
  if (!t) throw new AppError("Team not found.", 404);
  await query("INSERT INTO cx_admin_team_settings(team_id,project_id,timezone,start_time,end_time) VALUES($1,$2,$3,$4,$5) ON CONFLICT(team_id) DO UPDATE SET timezone=excluded.timezone,start_time=excluded.start_time,end_time=excluded.end_time",
    [teamId, projectId, z.timezone || "UTC", /^\d{2}:\d{2}$/.test(z.start) ? z.start : "09:00", /^\d{2}:\d{2}$/.test(z.end) ? z.end : "18:00"]);
}
