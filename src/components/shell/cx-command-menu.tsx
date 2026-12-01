"use client";

import { ArrowRight, CornerDownLeft, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { CX_SEARCH, keepParams } from "./cx-nav";
import { cxLabel } from "./cx-labels";

/** One searchable entry point to every existing CX destination, including customized-away items. */
export function CxCommandMenu() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k" && !e.defaultPrevented) {
        if (document.querySelector("dialog[open]") && !open) return;
        e.preventDefault();
        setOpen((value) => !value);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  useEffect(() => { setOpen(false); setQ(""); setActive(0); }, [pathname, search]);
  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const pages = CX_SEARCH.filter((item) => !needle || `${cxLabel(item.label)} ${item.label} ${item.group} ${item.description}`.toLowerCase().includes(needle))
      .map((item) => ({ ...item, label: cxLabel(item.label) }));
    if (needle) pages.push({ href: `/cx/inbox?view=all&q=${encodeURIComponent(q.trim())}`, label: `Search conversations for “${q.trim()}”`, group: "Inbox", description: "Search subjects, messages, people and ticket numbers" });
    return pages.slice(0, needle ? 30 : 12);
  }, [q]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, id]);
  const go = (href: string) => {
    setOpen(false);
    setQ("");
    setActive(0);
    router.push(keepParams(href, new URLSearchParams(search.toString())));
  };
  return (
    <>
      <button type="button" className="cx-command-trigger flex items-center gap-2.5 rounded-xl border border-border bg-surface-2 px-3 py-2 text-text-3" onClick={() => setOpen(true)} aria-label="Search CX workspace" aria-haspopup="dialog">
        <Search className="h-4 w-4" />
        <span className="hidden text-[12.5px] xl:inline">Search anything…</span>
        <kbd className="ml-4 hidden rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10px] xl:inline">⌘ / Ctrl K</kbd>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Find your way" description="Every workspace page, setting and conversation search in one place." size="lg">
        <div className="cx-command-search mb-3 flex items-center gap-3 rounded-xl border border-border-strong bg-surface-2 px-4">
          <Search className="h-5 w-5 shrink-0 text-brand" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder="Try conversations, reports, channels…" className="h-12 min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none" aria-label="Search workspace destinations" role="combobox" aria-expanded="true" aria-controls={`${id}-results`} aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((v) => Math.min(v + 1, results.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive((v) => Math.max(v - 1, 0)); }
              if (e.key === "Enter" && results[active]) { e.preventDefault(); go(results[active].href); }
            }} />
        </div>
        <ul id={`${id}-results`} role="listbox" aria-label="Workspace destinations" className="max-h-[50dvh] space-y-1 overflow-y-auto">
          {results.map((item, i) => (
            <li key={item.href} id={`${id}-${i}`} role="option" aria-selected={active === i}>
              <button type="button" onMouseEnter={() => setActive(i)} onClick={() => go(item.href)} className={cn("group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left", active === i ? "bg-brand-soft" : "hover:bg-surface-2")}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-brand"><ArrowRight className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-text">{item.label}</span><span className="block truncate text-[11.5px] text-text-3">{item.group} · {item.description}</span></span>
                {active === i && <CornerDownLeft className="h-4 w-4 shrink-0 text-brand" />}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-4 border-t border-border pt-3 text-[11px] text-text-3"><span>↑ ↓ to navigate</span><span>Enter to open</span><span>Esc to close</span><span className="ml-auto">Search also understands previous page names</span></div>
      </Dialog>
    </>
  );
}
