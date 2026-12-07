/**
 * Pure SEO access logic (fixture-tested). An admin grants a member a set of tool hrefs; these functions
 * decide the effective tab set and whether a path is allowed. No DB, no nav import.
 *
 * Safety by design: a user with NO membership row keeps full access (existing users are never locked
 * out). Only a user explicitly saved with role "member" is restricted to their granted tabs.
 */

export type SeoRole = "owner" | "admin" | "member";
export type SeoMemberRow = { role: SeoRole; tabs: string[] };

/** Always reachable, even for a restricted member, so no one lands on a dead end. */
export const ESSENTIAL_TABS = ["/dashboard"] as const;

/** Paths that the SEO tab model never gates (CX has its own RBAC; settings gates itself; account pages). */
export function isUngatedPath(path: string): boolean {
  return path === "/" || path.startsWith("/cx") || path.startsWith("/settings") || path.startsWith("/alerts") || path.startsWith("/api");
}

/** `"all"` = unrestricted; otherwise the exact set of tool hrefs the user may open. */
export function effectiveTabs(member: SeoMemberRow | null): "all" | Set<string> {
  if (!member) return "all";
  if (member.role === "owner" || member.role === "admin") return "all";
  return new Set<string>([...ESSENTIAL_TABS, ...member.tabs]);
}

/** The nav tool a path belongs to (longest matching href wins: "/local/reviews" over "/local"). */
export function toolForPath(path: string, toolHrefs: string[]): string | null {
  let best: string | null = null;
  for (const h of toolHrefs) {
    if (path === h || path.startsWith(`${h}/`)) {
      if (!best || h.length > best.length) best = h;
    }
  }
  return best;
}

/** Can this user open this path? Ungated paths and unknown (non-tool) paths are always allowed. */
export function pathAllowed(path: string, allowed: "all" | Set<string>, toolHrefs: string[]): boolean {
  if (allowed === "all") return true;
  if (isUngatedPath(path)) return true;
  const tool = toolForPath(path, toolHrefs);
  if (!tool) return true; // not a recognised SEO tool route
  return allowed.has(tool);
}
