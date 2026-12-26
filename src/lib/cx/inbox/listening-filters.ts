/**
 * Which listening mentions may appear beside the tickets in a list (pure).
 *
 * The inbox's "All" type shows tickets and the listening mentions that never became tickets, in one stream. The two
 * come from different tables, so a filter that bites on one does not automatically bite on the other — and a mention
 * that is shown while the filter says otherwise reads as a bug in the filter, because it is one.
 *
 * Two rules:
 *   - A filter only a ticket can answer (status, who it is assigned to, priority, severity, tags…) means no mention
 *     can qualify. Mentions are left out of the list entirely rather than shown as exceptions.
 *   - A filter both can answer (dates, text, media type, profiles, language, sentiment) is applied to both.
 */

/**
 * Filters a mention with no ticket can never satisfy, and the words the list uses for them.
 *
 * `view` is here because every view but "all" is a statement about tickets ("open", "queued", "breached"…).
 */
export const TICKET_ONLY_FILTERS: [key: string, label: string][] = [
  ["status", "Ticket status"], ["assignee", "Assigned to"], ["priority", "Priority"], ["severity", "Severity"],
  ["tag", "Tag"], ["team", "Team"], ["escalated", "Escalated"], ["reviewed", "Reviewed"],
  ["attach", "Has attachments"], ["cls", "Classification"], ["post", "Post"], ["group", "Profile group"],
  ["queueFor", "Queue"], ["view", "View"],
];

type Filters = Record<string, unknown>;

const set = (v: unknown) => typeof v === "string" ? v.trim() !== "" && v !== "all" : v != null && v !== false;

/**
 * Whether listening mentions belong in this list, and which filters ruled them out.
 *
 * `blockedBy` is for the list to explain itself: "no mentions, because you filtered by ticket status" is a far better
 * answer than mentions quietly disappearing.
 */
export function listeningAllowed(f: Filters, opts: { viewChosen?: boolean } = {}): { show: boolean; blockedBy: string[] } {
  const blockedBy = TICKET_ONLY_FILTERS
    // The list's view defaults to "open" whether or not anybody picked it, so it only counts when it was chosen.
    .filter(([k]) => (k === "view" ? !!opts.viewChosen && set(f.view) && f.view !== "all" : set(f[k])))
    .map(([, label]) => label);
  return { show: blockedBy.length === 0, blockedBy };
}
