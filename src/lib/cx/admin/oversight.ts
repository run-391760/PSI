import { query } from "@/lib/db";

/**
 * Whose work may this person see?
 *
 * The platform has always had two answers: the Super Admin, Admins and Supervisors see the whole brand, and
 * everybody else sees only themselves. A grievance admin fits neither — they must see their own team's tickets,
 * numbers and activity, and nothing else in the brand.
 *
 * So the answer is a set of people, not a rank. A user group names its leads (Settings → Users → User groups), and
 * a lead sees the work of that group's members. Lead several groups and you see all of them; lead none and nothing
 * changes for you. This decides visibility of *other people's work* only — never what somebody may do, which stays
 * with their role and feature access.
 *
 * Every place that used to ask "is this person a manager?" asks this instead, so the answer cannot drift between
 * the statistics strip, the work export and the download centre.
 */

export type OversightGroup = { id: string; name: string; memberIds: string[] };

export type Oversight = {
  /** The whole brand: the Super Admin, Admins and Supervisors. */
  all: boolean;
  /** When not `all`: this person, plus every member of every group they lead. */
  ids: string[];
  /** The groups they lead, for naming the scope on screen. */
  groups: OversightGroup[];
};

/** Roles that already see the whole brand. Everyone else sees themselves, plus any group they lead. */
const SEES_ALL = new Set(["owner", "admin", "supervisor"]);

export async function oversightOf(projectId: string, userId: string, role: string | null | undefined): Promise<Oversight> {
  const rows = await query<{ id: string; name: string; member_ids: string[] }>(
    "SELECT id, name, member_ids FROM cx_settings_user_groups WHERE project_id=$1 AND lead_ids ? $2 ORDER BY lower(name)",
    [projectId, userId],
  ).catch(() => []);
  const groups: OversightGroup[] = rows.map((r) => ({ id: r.id, name: r.name, memberIds: Array.isArray(r.member_ids) ? r.member_ids : [] }));
  const ids = [...new Set([userId, ...groups.flatMap((g) => g.memberIds)])];
  return { all: SEES_ALL.has(role ?? ""), ids, groups };
}

/** Whether every one of these people is inside what this person may see (pure). */
export function canSeeWorkOf(o: Oversight, ids: string[]): boolean {
  if (o.all) return true;
  const mine = new Set(o.ids);
  return ids.every((id) => mine.has(id));
}

/** Who to count when somebody asks for "everyone they may see" (pure); null means the whole brand. */
export function peopleInScope(o: Oversight): string[] | null {
  return o.all ? null : o.ids;
}

/** Leads at least one group, so the extra statistics scopes are worth offering (pure). */
export const leadsAnyGroup = (o: Oversight) => o.groups.length > 0;

/**
 * The statistics scope a `?stats=` value asks for (pure).
 *
 * The value is a group id or a person's id; anything else, or anything outside what this person may see, falls back
 * to the brand-wide numbers. A lead can therefore not widen their view by editing the address.
 */
export function statsSelection(o: Oversight, value: string | null | undefined): { kind: "overall" } | { kind: "group"; group: OversightGroup } | { kind: "person"; id: string } {
  if (!value) return { kind: "overall" };
  const group = o.groups.find((g) => g.id === value);
  if (group) return { kind: "group", group };
  if (o.all || o.ids.includes(value)) return { kind: "person", id: value };
  return { kind: "overall" };
}
