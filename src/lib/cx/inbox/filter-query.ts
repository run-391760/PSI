export const FILTER_KEYS = ["q", "view", "channel", "priority", "status", "team", "tag", "sentiment", "group", "media", "post", "from", "to", "profile", "topic", "scope", "lang", "attach", "cls", "type", "severity", "escalated", "email", "assignee", "sort", "direction", "kind", "reviewed"] as const;
const DEFAULT_VALUES: Record<string, string> = { view: "open", group: "all", sort: "latest" };

/** Page parameters that are filters (the queue's My / Team switch too), in a stable order; "" when there are none. */
export function filterQueryOf(sp: Record<string, string | string[] | undefined>, page: "all" | "queue") {
  const out = new URLSearchParams();
  for (const key of [...FILTER_KEYS, ...(page === "queue" ? ["who"] : [])]) {
    const v = sp[key];
    if (typeof v === "string" && v.length <= 2000) out.set(key, v);
  }
  return out.toString();
}

/**
 * A change made on an inbox page that leaves no filters means "the defaults", not "bring back the saved filters":
 * such links carry reset=1 (the page then forgets the saved filters), and a reset=1 left in the address is never
 * carried into a link that sets a filter. Other pages' links are unchanged.
 */
export function markDefaults(pathname: string, query: string) {
  const page = pathname === "/cx/inbox" ? "all" : pathname === "/cx/inbox/queued" ? "queue" : null;
  if (!page) return query;
  const p = new URLSearchParams(query);
  p.delete("reset");
  if (!filterQueryOf(Object.fromEntries(p), page)) p.set("reset", "1");
  return p.toString();
}

export function activeInboxFilters(query: string) {
  const params = new URLSearchParams(query);
  return FILTER_KEYS.filter(key => {
    const value = params.get(key);
    return value && value !== DEFAULT_VALUES[key];
  });
}

/** Preserve workspace context; missing date/scope parameters restore the week and all profiles. */
export function clearInboxFilters(query: string) {
  const params = new URLSearchParams(query);
  for (const key of [...FILTER_KEYS, "t", "ticket", "act", "page"]) params.delete(key);
  return params.toString();
}
