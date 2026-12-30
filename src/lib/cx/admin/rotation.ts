import { query } from "@/lib/db";

/**
 * Who is handed work, and who only takes it.
 *
 * A brand has people who work tickets without ever being given one: a grievance team answering negatives, a crisis
 * war room, a social lead who picks their own cases. They reply, classify, escalate and close like anyone else —
 * what they must never get is a ticket pushed at them, by the queue or by a colleague.
 *
 * That is one property of a person, so it is answered in one place. A user group marked "does not take queued or
 * assigned tickets" (Settings → Users → User groups) makes every member exempt; a person in several groups is exempt
 * if any of them says so. Permissions are untouched: this decides what arrives, never what they may do.
 */

/** Ids of everyone in a user group marked "does not take queued or assigned tickets". */
export async function queueExemptIds(projectId: string): Promise<Set<string>> {
  const rows = await query<{ member_ids: string[] }>(
    "SELECT member_ids FROM cx_settings_user_groups WHERE project_id=$1 AND no_queue", [projectId],
  ).catch(() => []);
  return new Set(rows.flatMap((r) => (Array.isArray(r.member_ids) ? r.member_ids : [])));
}

/** The groups that exempt a person, by name — for telling them, and whoever tried to assign to them, why. */
export async function exemptGroupsOf(projectId: string, userId: string): Promise<string[]> {
  const rows = await query<{ name: string }>(
    "SELECT name FROM cx_settings_user_groups WHERE project_id=$1 AND no_queue AND member_ids ? $2 ORDER BY lower(name)",
    [projectId, userId],
  ).catch(() => []);
  return rows.map((r) => r.name);
}

/** Everyone exempt, as a map of id → the groups that exempt them (for the Users page and the assignee picker). */
export async function exemptByUser(projectId: string): Promise<Map<string, string[]>> {
  const rows = await query<{ name: string; member_ids: string[] }>(
    "SELECT name, member_ids FROM cx_settings_user_groups WHERE project_id=$1 AND no_queue ORDER BY lower(name)", [projectId],
  ).catch(() => []);
  const out = new Map<string, string[]>();
  for (const r of rows) for (const id of Array.isArray(r.member_ids) ? r.member_ids : []) out.set(id, [...(out.get(id) ?? []), r.name]);
  return out;
}

/**
 * Why a ticket may not be handed to this person, in a sentence they can act on — or null when it may.
 *
 * Taking a case yourself is not being handed one, so a person may always assign a ticket to themselves.
 */
export function cannotAssign(name: string, groups: string[], self: boolean): string | null {
  if (self || !groups.length) return null;
  return `${name} is in ${groups.length === 1 ? `the ${groups[0]} group` : `the groups ${groups.join(", ")}`}, which does not take assigned tickets. They pick up the cases they handle themselves.`;
}

/**
 * The same refusal for paths that write an assignee without going through updateTickets (ticket creation, child
 * tickets, compose, SLA escalation): the sentence to show, or null when the hand-off is allowed. `actorId` is the
 * person doing it, when it is a person; taking a case yourself is always allowed.
 */
export async function handOffRefusal(projectId: string, assigneeId: string | null | undefined, actorId?: string | null): Promise<string | null> {
  if (!assigneeId || assigneeId === actorId) return null;
  const groups = await exemptGroupsOf(projectId, assigneeId);
  if (!groups.length) return null;
  const [u] = await query<{ name: string | null; email: string }>("SELECT name, email FROM users WHERE id=$1", [assigneeId]).catch(() => []);
  return cannotAssign(u?.name || u?.email || "That person", groups, false);
}
