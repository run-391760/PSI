"use client";

import { useEffect } from "react";

/** Sign the user out after this many minutes with no interaction (the server enforces the same limit). */
const DEFAULT_MINUTES = 30;
const ACTIVITY = ["mousedown", "mousemove", "keydown", "scroll", "wheel", "touchstart"] as const;
const KEY = "ns:last-activity";

/**
 * Auto-logout on inactivity, across every open tab:
 * - one clock for all tabs (localStorage), so working in one tab keeps the others signed in, and an idle
 *   background tab no longer signs the user out while they work elsewhere;
 * - the last activity is reported to the server about once a minute while the user is active; the server ends
 *   sessions idle for 30 minutes, so closing the tab or the laptop also signs out (background polling doesn't
 *   count as activity);
 * - checked every 30 seconds and when the tab becomes visible again (after sleep the timer would be late).
 * Mounted once inside the authenticated shell, so it never runs on the public auth pages.
 */
export function IdleLogout({ action, minutes = DEFAULT_MINUTES }: { action: () => Promise<void>; minutes?: number }) {
  useEffect(() => {
    const idleMs = minutes * 60_000;
    let done = false;
    let local = Date.now();
    let reported = 0;
    const shared = () => Math.max(local, Number(localStorage.getItem(KEY)) || 0);
    const write = () => {
      try { localStorage.setItem(KEY, String(local)); } catch { /* private mode: this tab's clock only */ }
    };
    const expire = () => {
      if (done) return;
      done = true;
      void action().catch(() => {}).finally(() => location.assign("/login?timeout=1"));
    };
    const report = () => {
      const last = shared();
      if (last <= reported) return;
      reported = last;
      void fetch("/api/session/activity", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idleMs: Date.now() - last }), keepalive: true })
        .then((r) => { if (r.status === 401) expire(); })
        .catch(() => {});
    };
    const check = () => {
      if (done) return;
      if (Date.now() - shared() >= idleMs) return expire();
      report();
    };
    let lastWrite = 0;
    const touch = () => {
      local = Date.now();
      if (local - lastWrite > 5_000) { lastWrite = local; write(); }
    };
    for (const e of ACTIVITY) window.addEventListener(e, touch, { passive: true });
    const vis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", vis);
    touch();
    report();
    const t = window.setInterval(check, 30_000);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
      for (const e of ACTIVITY) window.removeEventListener(e, touch);
    };
  }, [action, minutes]);
  return null;
}
