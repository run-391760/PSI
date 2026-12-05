"use client";

import { useEffect, useRef } from "react";

/** Sign the user out after this many minutes with no interaction. */
const DEFAULT_MINUTES = 30;
const ACTIVITY = ["mousedown", "mousemove", "keydown", "scroll", "wheel", "touchstart", "visibilitychange"] as const;

/**
 * Auto-logout on inactivity. Any interaction resets a timer; when it elapses we clear the
 * server session (the action redirects to /login) and, as a fallback, navigate there ourselves.
 * Mounted once inside the authenticated shell, so it never runs on the public auth pages.
 */
export function IdleLogout({ action, minutes = DEFAULT_MINUTES }: { action: () => Promise<void>; minutes?: number }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const idleMs = minutes * 60_000;
    let done = false;
    const expire = () => {
      if (done) return;
      done = true;
      void action()
        .catch(() => {})
        .finally(() => location.assign("/login?timeout=1"));
    };
    const reset = () => {
      if (done || document.visibilityState === "hidden") return;
      clearTimeout(timer.current);
      timer.current = setTimeout(expire, idleMs);
    };
    for (const e of ACTIVITY) window.addEventListener(e, reset, { passive: true });
    reset();
    return () => {
      clearTimeout(timer.current);
      for (const e of ACTIVITY) window.removeEventListener(e, reset);
    };
  }, [action, minutes]);
  return null;
}
