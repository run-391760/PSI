"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { accentCookie } from "@/lib/cx/ui/color-theme";
import { saveUiPrefsAction } from "@/lib/cx/ui/actions";
import { DEFAULT_PREFS, type UiPrefs } from "@/lib/cx/ui/prefs-logic";

type Ctx = {
  prefs: UiPrefs;
  /** Optimistic update; persisted server-side in call order. Resolves when saved. */
  update: (patch: Partial<UiPrefs>) => Promise<boolean>;
  /** True when rendered inside the app shell (preferences can be saved). */
  ready: boolean;
  accent: string;
  previewAccent: (color: string | null) => void;
};

const UiPrefsContext = createContext<Ctx>({ prefs: DEFAULT_PREFS, update: async () => false, ready: false, accent: DEFAULT_PREFS.colorTheme, previewAccent: () => {} });

export function UiPrefsProvider({ initial, children }: { initial: UiPrefs; children: ReactNode }) {
  const [prefs, setPrefs] = useState(initial);
  const [preview, previewAccent] = useState<string | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const update = useCallback((patch: Partial<UiPrefs>) => {
    if (!("colorTheme" in patch)) setPrefs((p) => ({ ...p, ...patch }));
    const run = chain.current.then(() => saveUiPrefsAction(patch)).then((r) => {
      if (!r.ok) console.warn(r.error);
      else if ("colorTheme" in patch) setPrefs((p) => ({ ...p, ...patch }));
      return r.ok;
    });
    chain.current = run.catch(() => {});
    return run.catch(() => false);
  }, []);
  // Remember the saved colour on this device, so the sign-in page shows it too (not a preview being tried out).
  useEffect(() => {
    try { document.cookie = `${accentCookie(prefs.colorTheme)}${location.protocol === "https:" ? "; secure" : ""}`; } catch {}
  }, [prefs.colorTheme]);
  const value = useMemo(() => ({ prefs, update, ready: true, accent: preview ?? prefs.colorTheme, previewAccent }), [prefs, update, preview]);
  return <UiPrefsContext.Provider value={value}>{children}</UiPrefsContext.Provider>;
}

export const useUiPrefs = () => useContext(UiPrefsContext);
