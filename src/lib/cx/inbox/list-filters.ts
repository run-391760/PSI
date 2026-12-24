import { streamDateRange } from "./stream";
import { VIEWS, type View } from "./store";

/**
 * The ticket list's filters read from the page address, shared by All conversations / Queued tickets and their
 * Excel / CSV export, so a download always holds exactly the tickets on screen (same dates, agent, type, queue).
 */
type Get = (key: string) => string | undefined;
/** Tickets per page of the list. The page number is `?p=` (1-based). */
export const PAGE_SIZE = 300;
const TYPES = ["all", "actionable", "nonactionable", "listening"] as const;

/** Without the "Filter and search ticket lists" feature only the view, sort and queue scope come from the address. */
const UNFILTERED = new Set(["view", "who", "sort"]);
export function withoutFilters(s: Get): Get {
  return (k) => (UNFILTERED.has(k) ? s(k) : undefined);
}

export function inboxListParams(s: Get, queue: boolean) {
  const view = (queue ? "queued" : VIEWS.some((v) => v.id === s("view")) ? s("view") : "open") as View;
  const from = s("from");
  const to = s("to");
  const dates = streamDateRange(queue && !from && !to ? "all" : from, to);
  const filters = {
    view, q: s("q"), channel: s("channel"), priority: s("priority"), status: s("status"), tag: s("tag"), team: s("team"), sentiment: s("sentiment"), reviewed: s("reviewed") === "1" ? "1" : undefined,
    ...dates, profile: s("profile"), topic: s("topic"), escalated: s("escalated"), email: s("email"), severity: s("severity"), assignee: s("assignee"),
    // Konnect default: Date - Latest First.
    sort: s("sort") ?? (queue ? "oldest" : "latest"),
    // Legacy profile-group links (?group=<id>) still work; the Topic / Profile picker writes ?scope=.
    group: s("group"), media: s("media"), post: s("post"), scope: s("scope"), lang: s("lang"), attach: s("attach"), cls: s("cls"),
  };
  // Type: everything (the All view's default: tickets, non-actionable tickets and listening mentions), actionable
  // tickets only (other views' default), non-actionable (ignored / spam) tickets, or listening mentions only.
  // Type is multi-select (?type=actionable,listening); "all" = every type (older links).
  const picked = (s("type") ?? "").split(",").filter((x) => (TYPES as readonly string[]).includes(x));
  const types = new Set(picked.length ? picked : [view === "all" ? "all" : "actionable"]);
  if (types.has("all")) ["actionable", "nonactionable", "listening"].forEach((x) => types.add(x));
  const includeListening = types.has("listening");
  const anyTickets = types.has("actionable") || types.has("nonactionable");
  const ticketKind = types.has("actionable") && types.has("nonactionable") ? undefined : types.has("actionable") ? "actionable" as const : types.has("nonactionable") ? "nonactionable" as const : undefined;
  const type = !anyTickets ? "listening" : includeListening ? "all" : ticketKind ?? "tickets";
  return { view, filters, ticketKind, includeListening, anyTickets, type };
}

/**
 * Queued tickets show each person their own queue; supervisors and admins (manage_queue) can switch to everyone's
 * (?who=all) or pick an assignee. Other pages: "mine" (no queue narrowing).
 */
export function queueWho(s: Get, queue: boolean, canManageQueue: boolean): "mine" | "all" {
  return !queue ? "mine" : canManageQueue && (s("who") === "all" || !!s("assignee")) ? "all" : "mine";
}

/** The filters listTickets gets: an agent's own queue is what was handed to them; others' "my queue" is their tickets. */
export function scopedListFilters(p: ReturnType<typeof inboxListParams>, o: { queue: boolean; who: "mine" | "all"; isAgent: boolean; userId: string }) {
  const f = p.filters;
  return { ...f, group: f.group === "all" ? undefined : f.group, actionable: p.ticketKind, queueFor: o.queue && o.who === "mine" && o.isAgent ? o.userId : undefined, ...(o.queue && o.who === "mine" && !o.isAgent ? { assignee: o.userId } : {}) };
}
