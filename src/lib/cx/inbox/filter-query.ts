const FILTER_KEYS = ["q", "view", "channel", "priority", "status", "team", "tag", "sentiment", "group", "media", "post", "from", "to", "profile", "topic", "scope", "lang", "attach", "cls", "type", "severity", "escalated", "email", "assignee", "sort", "direction", "kind", "reviewed"] as const;
const DEFAULT_VALUES: Record<string, string> = { view: "open", group: "all", sort: "latest" };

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
