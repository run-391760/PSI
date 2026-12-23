"use client";

import { createContext, useCallback, useContext, useMemo } from "react";

/**
 * The features the signed-in person may use (Settings → Users → Change role & access). Screens hide what they lack;
 * the server refuses it too. Without a provider every feature shows (the server still decides).
 */
const Ctx = createContext<Set<string> | null>(null);

export function FeatureProvider({ perms, children }: { perms?: string[] | null; children: React.ReactNode }) {
  const set = useMemo(() => (perms ? new Set(perms) : null), [perms]);
  return <Ctx.Provider value={set}>{children}</Ctx.Provider>;
}

/** `has("ai_suggest")`: whether the person may use the feature. */
export function useFeatures() {
  const set = useContext(Ctx);
  return useCallback((key: string) => !set || set.has(key), [set]);
}
