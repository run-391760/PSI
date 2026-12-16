"use client";

import { Check, Loader2, Search, Tags, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { classificationTreeAction, classifyAction, seedClassificationsAction, type ClassNode } from "@/app/(app)/cx/inbox/actions";
import { cn } from "@/lib/utils";
import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";

const DOT: Record<string, string> = { positive: "bg-good", negative: "bg-critical", neutral: "bg-text-3" };

/**
 * Classify a ticket: pick where it belongs in the brand's classification tree (Admissions › Fees › Refund…).
 * Tickets are then split by classification (inbox filter) and sudden rises show under Crisis → Rising
 * classifications. A level can carry a sentiment, which the ticket takes.
 */
export function ClassifyMenu({ brand, ticketId, current, readOnly }: { brand: string; ticketId: string; current: string | null; readOnly?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [nodes, setNodes] = useState<ClassNode[] | null>(null);
  const [canSetUp, setCanSetUp] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Opens above or below the button, whichever has room, and is never cut off by the card.
  useFloating(open, btnRef, panelRef, { align: "right", maxHeight: 460, prefer: "above" });

  const load = async () => {
    const r = await classificationTreeAction(brand);
    if (r.ok) { setNodes(r.data.nodes); setCanSetUp(r.data.canSetUp); } else setError(r.error);
  };
  useEffect(() => { if (open && !nodes) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  // Depth-first order (parents before children), each with its full path for search and the current tick.
  const rows = useMemo(() => {
    const list = nodes ?? [];
    const kids = new Map<string | null, ClassNode[]>();
    for (const n of list) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
    const out: (ClassNode & { path: string })[] = [];
    const walk = (parent: string | null, prefix: string) => {
      for (const n of kids.get(parent) ?? []) {
        const path = prefix ? `${prefix} › ${n.label}` : n.label;
        out.push({ ...n, path });
        walk(n.id, path);
      }
    };
    walk(null, "");
    const term = q.trim().toLowerCase();
    return term ? out.filter((n) => n.path.toLowerCase().includes(term)) : out;
  }, [nodes, q]);

  const pick = async (id: string | null) => {
    setBusy(id ?? "clear"); setError(null);
    const r = await classifyAction(brand, ticketId, { classificationIds: id ? [id] : [] });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    router.refresh();
  };
  const seed = async () => {
    setBusy("seed"); setError(null);
    const r = await seedClassificationsAction(brand);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    await load();
  };

  return (
    <div ref={ref} className="relative">
      <button ref={btnRef} type="button" disabled={readOnly} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" title={current ? `Classified: ${current}` : "Classify"} aria-label="Classify"
        className={cn("inline-flex h-[36px] w-[36px] items-center justify-center rounded hover:bg-surface-3 disabled:opacity-35", current ? "text-link" : "text-text-2 hover:text-text")}>
        <Tags className="h-[20px] w-[20px]" />
      </button>
      {open && (
        <div ref={panelRef} popover="manual" style={FLOATING_STYLE} role="dialog" aria-label="Classify ticket" className="flex w-80 flex-col overflow-hidden rounded-md border border-border bg-surface p-2 text-text shadow-lg">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11.5px] font-semibold tracking-[0.1em] text-text-3 uppercase">Classify</span>
            {current && <button type="button" onClick={() => void pick(null)} disabled={!!busy} className="inline-flex items-center gap-1 text-[12px] text-text-3 hover:text-critical-ink"><X className="h-3 w-3" />Clear</button>}
          </div>
          {current && <p className="mb-1.5 truncate rounded bg-brand-soft px-2 py-1 text-[12px] font-medium text-link">{current}</p>}
          {error && <p className="mb-1.5 text-[12px] text-critical-ink">{error}</p>}
          {!nodes ? <p className="flex items-center gap-1.5 py-3 text-[12.5px] text-text-3"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading…</p>
            : !nodes.length ? (
              <div className="space-y-2 py-1 text-[12.5px] text-text-2">
                <p>No classifications are set up for this brand yet.</p>
                {canSetUp ? (
                  <>
                    <button type="button" onClick={() => void seed()} disabled={busy === "seed"} className="w-full rounded-md bg-brand px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-60">{busy === "seed" ? "Adding…" : "Add the university starter set"}</button>
                    <p className="text-[11.5px] text-text-3">Admissions, Fees & scholarships, Academics & exams, Placements, Campus life, Safety, Infrastructure, Praise, Complaint, Media & reputation… Edit them later in Settings → Fields.</p>
                  </>
                ) : <p className="text-text-3">Ask your Super Admin or an Admin to set them up.</p>}
              </div>
            ) : (
              <>
                <label className="mb-1.5 flex items-center gap-1.5 rounded border border-border px-2"><Search className="h-3.5 w-3.5 text-text-3" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search classifications" className="h-7 flex-1 bg-transparent text-[12.5px] outline-none" /></label>
                <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {rows.map((n) => (
                    <li key={n.id}>
                      <button type="button" onClick={() => void pick(n.id)} disabled={!!busy}
                        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[12.5px] hover:bg-surface-2 disabled:opacity-60" style={{ paddingLeft: `${8 + (q ? 0 : (n.level - 1) * 14)}px` }}>
                        {n.sentiment && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT[n.sentiment])} />}
                        <span className={cn("min-w-0 flex-1 truncate", n.level === 1 && !q && "font-medium text-text")}>{q ? n.path : n.label}</span>
                        {busy === n.id ? <Loader2 className="h-3 w-3 animate-spin" /> : current?.endsWith(n.label) && current === n.path ? <Check className="h-3.5 w-3.5 text-link" /> : null}
                      </button>
                    </li>
                  ))}
                  {!rows.length && <li className="px-2 py-2 text-[12px] text-text-3">No match.</li>}
                </ul>
              </>
            )}
        </div>
      )}
    </div>
  );
}
