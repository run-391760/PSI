"use client";

import { Loader2, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { platformMentionsAction } from "@/app/(app)/cx/listening/actions";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { dateLabel } from "@/lib/format";
import { MentionsFeed, type FeedMention } from "./mentions-feed";

/** Query parameters of the side panel; kept apart from the page's own feed filters. */
export const PANEL_KEYS = ["panel", "pday", "psent", "pauthor", "psort"] as const;
const SENT_LABEL: Record<string, string> = { positive: "Positive", neutral: "Neutral", negative: "Negative", unknown: "Unknown sentiment" };

/**
 * Side panel with the mentions behind whatever was clicked on a platform dashboard: a day's bar, a sentiment
 * segment, a stat tile or an author. Opened by links carrying ?panel=1 (+ pday / psent / pauthor / psort), so
 * server-rendered charts and tables can open it; closing removes those parameters and keeps the page as it was.
 */
export function MentionsDrawer({ brandId, source, from, to, topic }: { brandId: string; source: string; from: string; to: string; topic?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const open = sp.get("panel") === "1";
  const day = sp.get("pday") ?? undefined;
  const sentiment = sp.get("psent") ?? undefined;
  const author = sp.get("pauthor") ?? undefined;
  const sort = sp.get("psort") ?? undefined;
  const [rows, setRows] = useState<FeedMention[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = `${open}|${day}|${sentiment}|${author}|${sort}|${from}|${to}|${topic}`;

  const load = useCallback(async (p: number) => {
    setLoading(true);
    setError(null);
    const r = await platformMentionsAction(brandId, { source, from, to, topic, day, sentiment, author, sort, page: p });
    setLoading(false);
    if (!r.ok) return setError(r.error);
    setRows((cur) => (p === 1 ? r.data.rows : [...cur, ...r.data.rows]));
    setTotal(r.data.total);
    setPages(r.data.pages);
    setPage(p);
  }, [brandId, source, from, to, topic, day, sentiment, author, sort]);

  useEffect(() => {
    if (!open) return;
    setRows([]);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const close = useCallback(() => {
    const q = new URLSearchParams(sp.toString());
    for (const k of PANEL_KEYS) q.delete(k);
    router.replace(`${pathname}${q.toString() ? `?${q}` : ""}`, { scroll: false });
  }, [sp, pathname, router]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, close]);

  if (!open) return null;
  const parts = [author ? `by ${author}` : null, sentiment ? SENT_LABEL[sentiment] ?? sentiment : null, day ? `on ${dateLabel(day)}` : `${dateLabel(from)} – ${dateLabel(to)}`, sort === "engagement" ? "most engagement first" : null].filter(Boolean);
  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Mentions">
      <button type="button" aria-label="Close" onClick={close} className="absolute inset-0 bg-black/30" />
      <aside className="absolute top-0 right-0 flex h-full w-[min(760px,100vw)] flex-col border-l border-border bg-bg shadow-pop">
        <header className="flex items-start gap-3 border-b border-border bg-surface px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-text">{loading && !rows.length ? "Loading mentions…" : `${total} ${total === 1 ? "mention" : "mentions"}`}</h2>
            <p className="truncate text-[12.5px] text-text-3">{parts.join(" · ")}</p>
          </div>
          <button type="button" onClick={close} className="rounded p-1 text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close panel"><X className="h-5 w-5" /></button>
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-4">
          {error && <Callout tone="critical" className="mb-3">{error}</Callout>}
          {!loading && !error && rows.length === 0 && <p className="py-12 text-center text-[13px] text-text-3">No mentions here.</p>}
          {rows.length > 0 && <MentionsFeed brandId={brandId} mentions={rows} />}
          {loading && <p className="flex items-center justify-center gap-2 py-6 text-[13px] text-text-3"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
          {!loading && page < pages && (
            <div className="mt-4 flex justify-center"><Button variant="secondary" onClick={() => load(page + 1)}>Load more ({total - rows.length} left)</Button></div>
          )}
        </div>
      </aside>
    </div>
  );
}
