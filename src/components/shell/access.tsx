"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * What the signed-in user may open, for hiding navigation they can't use (the server enforces the same rules):
 * - seo: the SEO workspace (the Super Admin and users granted SEO access in Settings → Users);
 * - cxAdmin: CX Settings (Super Admin or Admin of at least one brand; agents and viewers don't see it);
 * - cxTabs: the CX tabs (Engage, Analyze, Publish, Dashboards) chosen for the user when they were added.
 */
export type ShellAccess = { seo: boolean; cxAdmin: boolean; /** CX tabs the user may open; null = every tab. */ cxTabs?: string[] | null;
  /** CX pages (sidebar hrefs) the user may open; null = every page of their tabs. */ cxItems?: string[] | null;
  /** The user's role in each brand, default brand first. */ brandRoles?: [string, string][];
  /** Full Settings (Super Admin, Admins); everyone else gets the standalone Account settings page. */ fullSettings?: boolean };
const Ctx = createContext<ShellAccess>({ seo: true, cxAdmin: true, cxTabs: null, cxItems: null, brandRoles: [] });
/** The user's role in the brand of the page (?brand=, else their default brand). */
export function roleIn(a: ShellAccess, brand: string | null): string | null {
  const roles = a.brandRoles ?? [];
  return (brand ? roles.find(([id]) => id === brand)?.[1] : roles[0]?.[1]) ?? null;
}
export const AccessProvider = ({ value, children }: { value: ShellAccess; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
export const useShellAccess = () => useContext(Ctx);
