"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { replyProfilesAction, type ReplyProfile } from "@/app/(app)/cx/inbox/actions";
import { cn } from "@/lib/utils";
import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";

const initials = (s: string) => (s || "?").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
function Photo({ p, size = "h-6 w-6" }: { p: ReplyProfile; size?: string }) {
  const [broken, setBroken] = useState(false);
  return p.avatar && !broken
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={p.avatar} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cn(size, "shrink-0 rounded-md border border-border object-cover")} />
    : <span className={cn(size, "flex shrink-0 items-center justify-center rounded-md bg-surface-3 text-[10px] font-semibold text-text-2")}>{initials(p.name)}</span>;
}

/**
 * "Comment from": which of the brand's connected profiles post the reply. The profile the comment came in on is
 * ticked by default and listed first; tick more to post the same reply from each (LinkedIn pages, Facebook Pages).
 * Instagram only lets the account that owns the post reply to its comments, so other Instagram accounts are shown
 * but can't be ticked.
 */
export function CommentFrom({ brand, kind, defaultId, value, onChange, preferUrns = [] }: {
  brand: string; kind: string; defaultId: string; value: string[]; onChange: (ids: string[]) => void; preferUrns?: string[];
}) {
  const [profiles, setProfiles] = useState<ReplyProfile[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useFloating(open, btnRef, listRef, { matchWidth: true, maxHeight: 360 });
  const prefer = preferUrns.join(",");
  useEffect(() => {
    let live = true;
    void replyProfilesAction(brand, kind).then((r) => {
      if (!live || !r.ok) return;
      const pref = new Set(prefer ? prefer.split(",") : []);
      const rank = (p: ReplyProfile) => (p.id === defaultId ? 0 : pref.has(p.urn) ? 1 : 2);
      setProfiles([...r.data].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)));
    });
    return () => { live = false; };
  }, [brand, kind, defaultId, prefer]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (profiles.length <= 1) return null;
  const locked = (p: ReplyProfile) => kind === "instagram" && p.id !== defaultId;
  const picked = profiles.filter((p) => value.includes(p.id));
  const toggle = (id: string) => {
    const next = value.includes(id) ? value.filter((x) => x !== id) : [...value, id];
    // Keep at least one; the profile listed first among the ticked ones posts first.
    if (next.length) onChange(profiles.map((p) => p.id).filter((x) => next.includes(x)));
  };
  return (
    <div ref={ref} className="relative mb-2">
      <div className="mb-1 text-[11px] font-semibold tracking-[0.1em] text-text-3 uppercase">Comment from</div>
      <button ref={btnRef} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="listbox"
        className="flex w-full items-center gap-2 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-left text-[13px] text-text hover:border-link focus:border-link focus:outline-none">
        <span className="flex -space-x-1.5">{picked.slice(0, 4).map((p) => <Photo key={p.id} p={p} size="h-5 w-5" />)}</span>
        <span className="min-w-0 flex-1 truncate">{picked.map((p) => p.handle || p.name).join(", ") || "Pick a profile"}</span>
        <ChevronDown className="h-4 w-4 text-text-3" />
      </button>
      {open && (
        <ul ref={listRef} popover="manual" style={FLOATING_STYLE} role="listbox" aria-multiselectable="true" className="max-w-md overflow-y-auto overscroll-contain rounded-md border border-border bg-surface p-1 text-text shadow-lg">
          {profiles.map((p) => {
            const on = value.includes(p.id);
            const dis = locked(p);
            return (
              <li key={p.id}>
                <button type="button" role="option" aria-selected={on} disabled={dis} onClick={() => toggle(p.id)}
                  title={dis ? "Instagram only lets the account that owns the post reply to its comments." : undefined}
                  className={cn("flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left", dis ? "cursor-not-allowed opacity-45" : "hover:bg-surface-2")}>
                  <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "border-link bg-link text-white" : "border-border-strong bg-surface")}>{on && <Check className="h-3 w-3" />}</span>
                  <Photo p={p} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-text">{p.handle || p.name}</span>
                    {p.handle && p.handle !== p.name && <span className="block truncate text-[11.5px] text-text-3">{p.name}</span>}
                  </span>
                  {p.id === defaultId && <span className="shrink-0 rounded bg-surface-3 px-1.5 text-[10.5px] font-medium text-text-2">received on</span>}
                </button>
              </li>
            );
          })}
          {kind === "instagram" && <li className="px-2 py-1.5 text-[11.5px] text-text-3">Instagram only lets the account that owns the post reply to its comments.</li>}
        </ul>
      )}
    </div>
  );
}
