import { ACTION_PERMS, type Permission } from "@/lib/cx/admin/pure/permissions";

/**
 * Which features an inbox action needs (pure, fixture-tested). The server actions check these with
 * `requireAll(projectId, userId, needs)`; the screens hide what a person lacks. `what` finishes "You can't …".
 */
export type Need = { perm: Permission; what: string };

const KEYS = new Set<string>(ACTION_PERMS.map((p) => p.key));
const STATUS_NAMES: Record<string, string> = {
  open: "Open", wip: "Work in progress", follow_up: "Follow-up", pending: "Pending", on_hold: "On hold", solved: "Resolved", closed: "Closed", ignored: "Ignored", reopened: "Reopen",
};

/** A status change: "status:<id>" when the catalogue has it (Reopen included). */
export function statusNeed(status: string | null | undefined): Need[] {
  if (!status || !KEYS.has(`status:${status}`)) return [];
  return [{ perm: `status:${status}` as Permission, what: status === "reopened" ? "reopen tickets" : `set tickets to ${STATUS_NAMES[status] ?? status}` }];
}

type Patch = {
  status?: string | null; priority?: string | null; assignee_id?: string | null; team?: string | null; tags?: string[]; addTags?: string[]; removeTags?: string[];
  subject?: string; csat?: number | null; severity?: string | null; sentiment?: string | null;
};

/** Ticket edits (status, assignee, tags, priority, severity, sentiment, team, subject) on one or several tickets. */
export function patchNeeds(patch: Patch, count: number): Need[] {
  const out: Need[] = [];
  if (count > 1) out.push({ perm: "bulk", what: "change several tickets at once" });
  out.push(...statusNeed(patch.status));
  if ("assignee_id" in patch) out.push({ perm: "assign", what: "assign tickets" });
  if (["priority", "severity", "sentiment", "team", "csat"].some((k) => k in patch)) out.push({ perm: "triage", what: "set priority, severity, sentiment or team" });
  if (["tags", "addTags", "removeTags"].some((k) => k in patch)) out.push({ perm: "content_tags", what: "tag tickets" });
  if ("subject" in patch) out.push({ perm: "classify", what: "edit ticket fields" });
  return out;
}

type Reply = { note?: boolean; status?: string | null; attachmentIds?: string[]; mentions?: unknown[]; asChannelId?: string | null; alsoChannelIds?: string[] };

/** A reply or internal note, with what it carries (status, files, LinkedIn tags, other profiles). */
export function replyNeeds(input: Reply): Need[] {
  if (input.note) return [{ perm: "reply_private", what: "add internal notes" }, ...(input.attachmentIds?.length ? [{ perm: "attach" as const, what: "attach files" }] : [])];
  const out: Need[] = [{ perm: "reply_public", what: "reply to customers" }];
  out.push(...statusNeed(input.status));
  if (input.attachmentIds?.length) out.push({ perm: "attach", what: "attach files" });
  if (input.mentions?.length) out.push({ perm: "linkedin_tag", what: "tag people in LinkedIn replies" });
  if (input.asChannelId || input.alsoChannelIds?.length) out.push({ perm: "comment_from", what: "reply from another profile" });
  return out;
}
