"use client";

import { Bug, ChevronLeft, ChevronRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { MODULES } from "@/lib/optimizer/features";
import { cn } from "@/lib/utils";

/**
 * Top navigation of the SEO workspace: the Pre-Publish Optimizer's dashboard and one tab per module
 * (names exactly as in the feature list), using the CX header's rounded tabs, plus the Live crawler.
 * Keeps the open draft (?doc=) when switching tabs.
 */
export function OptimizerTabs() {
  const pathname = usePathname();
  const search = useSearchParams();
  const doc = pathname.startsWith("/optimizer") ? search.get("doc") : null;
  const ref = useRef<HTMLElement>(null);
  const [scroll, setScroll] = useState({ left: false, right: false });
  const updateScroll = useCallback(() => {
    const el = ref.current;
    if (el) setScroll({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
  }, []);
  const revealActive = useCallback(() => {
    const el = ref.current;
    const tab = el?.querySelector<HTMLElement>("[aria-current='page']");
    if (!el) return;
    if (!tab) { el.scrollLeft = 0; return; }
    const r = tab.getBoundingClientRect(), parent = el.getBoundingClientRect();
    el.scrollLeft += r.left - parent.left - (el.clientWidth - r.width) / 2;
  }, []);
  const active = pathname === "/optimizer" ? "dashboard" : pathname.startsWith("/optimizer/") ? pathname.split("/")[2] : null;
  const href = (p: string) => (doc ? `${p}?doc=${encodeURIComponent(doc)}` : p);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => { revealActive(); updateScroll(); });
    observer.observe(el);
    updateScroll();
    return () => observer.disconnect();
  }, [revealActive, updateScroll]);

  useEffect(() => {
    revealActive();
    updateScroll();
  }, [active, revealActive, updateScroll]);

  const move = (direction: number) => {
    const el = ref.current;
    el?.scrollBy({ left: direction * el.clientWidth * .75, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };

  const tab = (id: string, label: string, to: string, icon?: React.ReactNode) => {
    const on = active === id;
    return (
      <Link
        key={id}
        href={href(to)}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex h-[42px] shrink-0 items-center gap-2 rounded-[10px] px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors",
          on ? "bg-brand-soft text-brand-ink" : "text-text-2 hover:bg-surface-2 hover:text-text",
        )}
      >
        {icon}
        {label}
      </Link>
    );
  };

  return (
    <div className="flex min-w-0 items-center gap-1 border-t border-border px-2 sm:px-3">
      <button type="button" onClick={() => move(-1)} disabled={!scroll.left} aria-label="Scroll optimizer modules left" className="optimizer-tab-scroll rounded-lg p-2 text-text-2 hover:bg-surface-2 disabled:hover:bg-transparent"><ChevronLeft size={18} /></button>
    <nav ref={ref} onScroll={updateScroll} aria-label="Pre-publish optimizer modules" className="opt-tabs flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-2">
      {tab("dashboard", "Optimizer", "/optimizer", <ClipboardCheck className="h-[18px] w-[18px]" />)}
      {tab("crawler", "Live crawler", "/optimizer/crawler", <Bug className="h-[18px] w-[18px]" />)}
      <span className="mx-1 my-3 w-px shrink-0 bg-border" aria-hidden />
      {MODULES.map((m) => tab(m.id, m.label, `/optimizer/${m.id}`))}
    </nav>
      <button type="button" onClick={() => move(1)} disabled={!scroll.right} aria-label="Scroll optimizer modules right" className="optimizer-tab-scroll rounded-lg p-2 text-text-2 hover:bg-surface-2 disabled:hover:bg-transparent"><ChevronRight size={18} /></button>
    </div>
  );
}
