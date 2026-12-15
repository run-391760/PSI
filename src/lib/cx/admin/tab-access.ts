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

/** Keep only known page hrefs; none or every page means "every page of the allowed tabs" (null). Pure. */
export function cleanItems(v: unknown, known: string[]): string[] | null {
  if (!Array.isArray(v)) return null;
  const set = new Set(known);
  const items = [...new Set(v.map(String).filter((h) => set.has(h)))];
  return items.length === 0 || items.length === set.size ? null : items;
}

/** Pages the user may open over all memberships; null = every page of their tabs. Pure. */
export function allowedCxItems(memberships: { role: string; items: unknown }[], ownsABrand: boolean): string[] | null {
  if (ownsABrand || !memberships.length) return null;
  const out = new Set<string>();
  for (const m of memberships) {
    if (m.role === "admin" || !Array.isArray(m.items) || !m.items.length) return null;
    (m.items as unknown[]).forEach((x) => out.add(String(x)));
  }
  return [...out];
}

type NavLike = { href: string; match?: string[]; exact?: boolean };
const pathOf = (href: string) => href.split("?")[0]!;
/**
 * Whether a path is open to a user limited to `allowed` page hrefs: the sidebar pages the path belongs to (longest
 * matching prefix) must include an allowed one. Paths that aren't a sidebar page (a ticket, a dashboard) are open.
 * Pure.
 */
export function pathAllowedFor(pathname: string, allowed: string[], items: NavLike[]): boolean {
  const scored = items.flatMap((i) => {
    const prefixes = [pathOf(i.href), ...(i.match ?? [])].filter((p, k) => p === pathname || (!(k === 0 && i.exact) && pathname.startsWith(`${p}/`)));
    return prefixes.length ? [{ i, len: Math.max(...prefixes.map((p) => p.length)) }] : [];
  });
  if (!scored.length) return true;
  const best = Math.max(...scored.map((s) => s.len));
  const ok = new Set(allowed.map(pathOf));
  return scored.filter((s) => s.len === best).some((s) => ok.has(pathOf(s.i.href)));
}
