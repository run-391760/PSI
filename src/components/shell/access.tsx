"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * What the signed-in user may open, for hiding navigation they can't use (the server enforces the same rules):
 * - seo: the SEO workspace (the Super Admin and users granted SEO access in Settings → Users);
 * - cxAdmin: CX Settings (Super Admin or Admin of at least one brand; agents and viewers don't see it).
 */
export type ShellAccess = { seo: boolean; cxAdmin: boolean };
const Ctx = createContext<ShellAccess>({ seo: true, cxAdmin: true });
export const AccessProvider = ({ value, children }: { value: ShellAccess; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
export const useShellAccess = () => useContext(Ctx);
