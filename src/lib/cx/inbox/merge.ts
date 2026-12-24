import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { mergeTickets } from "./store";
import { duplicateGroups, type DuplicateGroup } from "./bucket-store";

/**
 * Merging duplicate tickets (BUG-003 / TQ-007 / TQ-017: 239 of 3,360 tickets were the same person writing to the same
 * page twice). ./bucket.ts stops new ones being made; this joins up the ones already in the inbox.
 *
 * What a merge does, and what it deliberately does not do:
 *  - The conversation moves. Messages, attachments, reminders, emails, the listening mentions behind it and the post
 *    key all repoint at the ticket that is kept, so one agent reads the whole thread in one place.
 *  - Nothing is deleted. The duplicate keeps its number and its own activity trail, is closed, tagged "merged" and
 *    taken out of the queue, and carries a note saying which ticket it went into. Old links still open, and reports
 *    can tell a merged ticket from a real one by that tag.
 *  - Per-ticket judgements stay where they were made: surveys, CSAT, QA reviews and the duplicate's own history are
 *    about how *that* ticket was handled, so moving them would misreport who did what.
 *
 * The merge itself is store.mergeTickets — the same one the inbox's "Merge tickets" dialog uses, so the clean-up
 * cannot drift from what an agent sees when they merge two tickets by hand.
 */

export type MergeCandidate = {
  id: string;
  number: number;
  status: string;
  createdAt: string;
  assignee: string | null;
  /** Replies sent to the customer from this ticket (failed sends do not count). */
  replies: number;
  /** Messages of any kind: what would move into the keeper. */
  messages: number;
};

const OPEN = (s: string) => s !== "solved" && s !== "closed";

/**
 * Which ticket of a group to keep (pure). The oldest is the obvious answer and usually right, but not when the work
 * has moved on: merging a live, half-answered conversation into a ticket that was closed last month would hide it
 * from the agent holding it. So: an open ticket beats a closed one, then the one with the most replies to the
 * customer, then one that has an owner, then the oldest, then the lowest number so the choice never wobbles.
 */
export function pickKeeper<T extends MergeCandidate>(tickets: T[]): T | null {
  if (!tickets.length) return null;
  return [...tickets].sort((a, b) =>
    Number(OPEN(b.status)) - Number(OPEN(a.status)) ||
    b.replies - a.replies ||
    Number(!!b.assignee) - Number(!!a.assignee) ||
    Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
    a.number - b.number)[0];
}

export type MergePlan = {
  conversationKey: string;
  audienceName: string;
  keeper: MergeCandidate;
  duplicates: MergeCandidate[];
  /** Duplicates that were themselves answered: their replies are real work, so a human should look before merging. */
  answered: number;
  /** Messages that would move into the keeper. */
  moving: number;
};

/** Turn a duplicate group into a plan: what is kept, what is folded in, and what a supervisor ought to look at. */
export function planGroup(g: DuplicateGroup, counts: Map<string, { replies: number; messages: number }>): MergePlan | null {
  const cand: MergeCandidate[] = g.tickets.map((t) => ({
    id: t.id, number: t.number, status: t.status, createdAt: t.createdAt, assignee: t.assignee,
    replies: counts.get(t.id)?.replies ?? 0, messages: counts.get(t.id)?.messages ?? 0,
  }));
  const keeper = pickKeeper(cand);
  if (!keeper) return null;
  const duplicates = cand.filter((t) => t.id !== keeper.id);
  if (!duplicates.length) return null;
  return {
    conversationKey: g.conversationKey,
    audienceName: g.audienceName,
    keeper,
    duplicates,
    answered: duplicates.filter((d) => d.replies > 0).length,
    moving: duplicates.reduce((n, d) => n + d.messages, 0),
  };
}

export type MergeOptions = {
  /** How far back to look. */
  days?: number;
  /** Leave groups where a duplicate has already been replied to for a human to decide. Default true: safety first. */
  skipAnswered?: boolean;
  /** Only these conversation keys (what the preview listed), so a supervisor can merge a few and watch. */
  keys?: string[];
  /** Most groups to touch in one go. */
  limit?: number;
};

/** Reply and message counts for a set of tickets, in one query. */
async function countsFor(ids: string[]) {
  const rows = ids.length
    ? await query<{ ticket_id: string; replies: number; messages: number }>(
        `SELECT ticket_id, count(*) FILTER (WHERE direction='out' AND delivery <> 'failed')::int AS replies, count(*)::int AS messages
           FROM cx_messages WHERE ticket_id = ANY($1::text[]) GROUP BY 1`, [ids])
    : [];
  return new Map(rows.map((r) => [r.ticket_id, { replies: r.replies, messages: r.messages }]));
}

export type MergePreview = {
  plans: MergePlan[];
  /** Groups left out because a duplicate in them had already been answered. */
  skipped: MergePlan[];
  groups: number;
  tickets: number;
  movingMessages: number;
};

/** What a merge would do, changing nothing. Always show this before running one. */
export async function previewMerge(projectId: string, opts: MergeOptions = {}): Promise<MergePreview> {
  const groups = await duplicateGroups(query, projectId, { days: opts.days });
  const chosen = opts.keys?.length ? groups.filter((g) => opts.keys!.includes(g.conversationKey)) : groups;
  const counts = await countsFor(chosen.flatMap((g) => g.tickets.map((t) => t.id)));
  const all = chosen.map((g) => planGroup(g, counts)).filter((p): p is MergePlan => !!p);
  const skipAnswered = opts.skipAnswered !== false;
  const plans = (skipAnswered ? all.filter((p) => !p.answered) : all).slice(0, Math.min(2000, Math.max(1, opts.limit ?? 500)));
  return {
    plans,
    skipped: skipAnswered ? all.filter((p) => p.answered) : [],
    groups: plans.length,
    tickets: plans.reduce((n, p) => n + p.duplicates.length, 0),
    movingMessages: plans.reduce((n, p) => n + p.moving, 0),
  };
}

/**
 * Fold `dupIds` into `keeperId`: one group, one transaction, using the same merge the inbox's "Merge tickets" dialog
 * runs (store.mergeTickets), so a ticket merged by the clean-up and one merged by hand end up in exactly the same
 * state. `reopen: false` — a clean-up of months-old duplicates must not wake hundreds of closed tickets.
 *
 * A ticket someone closed, merged or deleted while the preview was on screen is skipped rather than forced.
 */
export async function mergeGroup(projectId: string, keeperId: string, dupIds: string[], actor: { id: string; name: string }) {
  const ids = [...new Set(dupIds)].filter((id) => id && id !== keeperId).slice(0, 100);
  if (!ids.length) return { merged: 0, skipped: 0 };
  // Already merged once (tagged "merged" by a previous run or by hand): merging again would move nothing and say
  // something untrue in the activity trail.
  const open = await query<{ id: string }>(
    `SELECT t.id FROM cx_tickets t WHERE t.project_id=$1 AND t.id = ANY($2::text[]) AND t.id <> $3 AND NOT (t.tags ? 'merged')`,
    [projectId, ids, keeperId]);
  if (!open.length) return { merged: 0, skipped: ids.length };
  const [keeper] = await query<{ id: string }>("SELECT id FROM cx_tickets WHERE id=$1 AND project_id=$2", [keeperId, projectId]);
  if (!keeper) throw new AppError("The ticket to keep no longer exists.", 404);
  const merged = await mergeTickets(projectId, keeperId, open.map((r) => r.id), actor.name, { reopen: false });
  return { merged, skipped: ids.length - merged };
}

/**
 * Merge every duplicate group the preview found. Groups run one transaction each, so a failure on one stops that
 * group and leaves the rest of the inbox untouched, and agents never wait long behind the clean-up.
 */
export async function mergeDuplicates(projectId: string, actor: { id: string; name: string }, opts: MergeOptions = {}) {
  const preview = await previewMerge(projectId, opts);
  let groups = 0, merged = 0, messages = 0, skipped = 0;
  const failures: { key: string; error: string }[] = [];
  for (const plan of preview.plans) {
    try {
      const r = await mergeGroup(projectId, plan.keeper.id, plan.duplicates.map((d) => d.id), actor);
      if (r.merged) groups++;
      merged += r.merged;
      if (r.merged) messages += plan.moving;
      skipped += r.skipped;
    } catch (e) {
      failures.push({ key: plan.conversationKey, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (merged) {
    const { track } = await import("@/lib/cx/admin/activity");
    await track(projectId, "ticket.merge_duplicates", `${merged} tickets in ${groups} conversations`,
      `Folded duplicate tickets into the ticket kept for each conversation; ${messages} messages moved.`);
  }
  return { groups, merged, messages, skipped, failures, waiting: preview.skipped.length };
}
