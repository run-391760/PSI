"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { markDefaults } from "@/lib/cx/inbox/filter-query";
import type { Agent } from "@/lib/cx/inbox/store";
import { patchQuery } from "@/lib/cx/inbox/stream";
import { FeatureProvider } from "./features";
import type { TreeNode } from "@/components/cx/ops/task-dialog";

/**
 * Shared client context and theme tokens for CX streams.
 */
export const ACCENT_BG = "bg-brand text-white";
export const ACCENT_TEXT = "text-link";
export const ACTIVE_ROW = "bg-[var(--cx-active-bg,var(--brand-soft))] text-[var(--cx-active-ink,var(--link))]";

export type AgentState = {
  id: string; name: string;
  /** available | break | offline | unknown — "unknown" means nobody has been seen in this brand, not "logged off". */
  status: string;
  statusName: string; paused: boolean;
  /** Said Available but nothing has reported in since: drawn as offline, with when they were really last seen. */
  stale?: boolean;
  lastSeenAt?: string | null;
  /** In the assignment queue's rotation (agents only). */
  inQueue?: boolean;
  role?: string;
};
export type StreamCtx = {
  brand: string;
  me: { id: string; name: string };
  agents: Agent[];
  agentStates: AgentState[];
  tree: TreeNode[];
  readOnly: boolean;
  /** Ticket setting: a reply without a chosen status closes the ticket (default on). */
  closeOnReply?: boolean;
  /** The person's features (Settings → Users): cards hide the ones they lack. */
  perms?: string[];
};
const Ctx = createContext<StreamCtx | null>(null);
export function StreamProvider({ value, children }: { value: StreamCtx; children: ReactNode }) {
  return <Ctx.Provider value={value}>{value.perms ? <FeatureProvider perms={value.perms}>{children}</FeatureProvider> : children}</Ctx.Provider>;
}
export function useStream(): StreamCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStream outside StreamProvider");
  return v;
}

// Filter changes reload the page on the server; while one is on its way the filter panel shows "Updating…" (so a
// slow answer doesn't look like the click did nothing).
let navPending = 0;
const navListeners = new Set<() => void>();
const emitNav = () => navListeners.forEach((l) => l());
const subscribeNav = (l: () => void) => { navListeners.add(l); return () => { navListeners.delete(l); }; };
/** True while a filter / view change started through useStreamHref is loading. */
export function useNavPending() {
  return useSyncExternalStore(subscribeNav, () => navPending > 0, () => false);
}

/** href builder for URL filter state on the current page: drops ?page= and ?act= unless patched. */
export function useStreamHref() {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (!pending) return;
    navPending++; emitNav();
    return () => { navPending--; emitNav(); };
  }, [pending]);
  const href = useCallback((patch: Record<string, string | null | undefined>) => {
    const qs = markDefaults(pathname, patchQuery(search.toString(), { act: null, ...patch }).slice(1));
    return `${pathname}${qs ? `?${qs}` : ""}`;
  }, [pathname, search]);
  const nav = useCallback((url: string) => startTransition(() => router.push(url, { scroll: false })), [router]);
  const go = useCallback((patch: Record<string, string | null | undefined>) => nav(href(patch)), [nav, href]);
  return { href, go, nav, search, pending };
}
