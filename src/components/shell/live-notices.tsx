"use client";

import { Star, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Notice = { id: string; title: string; body: string; link: string | null; severity: string };

/**
 * Live pop-ups for notifications that need the person's attention now (an admin's review of their ticket).
 * Checks every 30 seconds while the tab is visible; each pop-up shows once and stays until dismissed or opened.
 */
export function LiveNotices() {
  const [items, setItems] = useState<Notice[]>([]);
  const since = useRef<string>("");
  useEffect(() => {
    since.current = sessionStorage.getItem("cx-notices-since") ?? new Date(Date.now() - 5 * 60_000).toISOString();
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`/api/cx/notifications/new?since=${encodeURIComponent(since.current)}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { items: (Notice & { created_at: string })[]; now?: string };
        if (j.now) { since.current = j.now; sessionStorage.setItem("cx-notices-since", j.now); }
        if (j.items.length) setItems((cur) => [...cur, ...j.items.filter((n) => !cur.some((c) => c.id === n.id))].slice(-3));
      } catch {
        /* offline: try again next time */
      }
    };
    void check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, []);
  const close = (id: string) => setItems((cur) => cur.filter((n) => n.id !== id));
  if (!items.length) return null;
  return (
    <div className="fixed right-4 bottom-4 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {items.map((n) => (
        <div key={n.id} role="status" className="rounded-lg border border-border bg-surface p-3 shadow-pop">
          <div className="flex items-start gap-2">
            <Star className={n.severity === "warning" ? "mt-0.5 h-4 w-4 shrink-0 text-warning-ink" : "mt-0.5 h-4 w-4 shrink-0 fill-[var(--warning)] text-[var(--warning)]"} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-text">{n.title}</p>
              {n.body && <p className="mt-0.5 line-clamp-3 text-[12.5px] text-text-2">{n.body}</p>}
              {n.link && <Link href={n.link} onClick={() => close(n.id)} className="mt-1 inline-block text-[12.5px] text-link hover:underline">Open the ticket →</Link>}
            </div>
            <button type="button" onClick={() => close(n.id)} className="rounded p-0.5 text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Dismiss"><X className="h-4 w-4" /></button>
          </div>
        </div>
      ))}
    </div>
  );
}
