/**
 * Which CX tabs a user may open (chosen when an admin adds the user or changes their role). Pure.
 * A membership's `tabs` is null for "every tab" (everyone added before this existed) or a list of tab ids.
 * Brand owners (Super Admin) and Admins always have every tab. A user's allowed tabs are the union over the
 * brands they work in (the top bar is shared between brands).
 */
export const CX_TAB_OPTIONS = [
  { id: "monitor", label: "Engage", hint: "Tickets, queue, listening, crisis, streams, reports, tasks" },
  { id: "analytics", label: "Analyze", hint: "Social analytics and comparisons" },
  { id: "publish", label: "Publish", hint: "Posts, calendar, assets" },
  { id: "dashboard", label: "Dashboards", hint: "Saved dashboards" },
] as const;
export type CxTabId = (typeof CX_TAB_OPTIONS)[number]["id"];
const IDS = new Set<string>(CX_TAB_OPTIONS.map((t) => t.id));

/** Keep only known tab ids; an empty or full list means every tab (null). */
export function cleanTabs(v: unknown): CxTabId[] | null {
  if (!Array.isArray(v)) return null;
  const tabs = [...new Set(v.map(String).filter((t) => IDS.has(t)))] as CxTabId[];
  return tabs.length === 0 || tabs.length === IDS.size ? null : tabs;
}

/** Tabs the user may open over all their memberships; null = every tab. */
export function allowedCxTabs(memberships: { role: string; tabs: unknown }[], ownsABrand: boolean): CxTabId[] | null {
  if (ownsABrand || !memberships.length) return null;
  const out = new Set<CxTabId>();
  for (const m of memberships) {
    if (m.role === "admin") return null;
    const t = cleanTabs(m.tabs);
    if (!t) return null;
    t.forEach((x) => out.add(x));
  }
  return [...out];
}
