"use client";

import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";
import { Calendar, Check, ChevronDown, Circle, Info, Loader2, MessageCircle, Minus, PanelRightClose, Pause } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NetworkIcon } from "@/components/cx/network-icon";
import { ScopePicker } from "@/components/cx/scope-picker";
import { Input, Select } from "@/components/ui/input";
import { Time12 } from "@/components/ui/time-12";
import { MEDIA_TYPES, mediaLabel, parseMediaParam } from "@/lib/cx/ops/model";
import type { ScopeOptions } from "@/lib/cx/ops/scope-model";
import { DATE_PRESETS, joinDateTime, matchPreset, presetRange, rangeLabel, SORT_OPTIONS, streamDateRange, toggleListValue } from "@/lib/cx/inbox/stream";
import { num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ACTIVE_ROW, useNavPending, useStreamHref } from "./stream-ui";

/** "Ticket view" = card stream; "split" / "left" = conversational view, left-right aligned or left aligned. */
export type ViewKind = "cards" | "split" | "left";
export type MoreConfig = {
  sentiment?: boolean; status?: [string, string][]; assignees?: [string, string][]; priority?: boolean; tags?: string[]; languages?: [string, string][];
  attach?: boolean; classifications?: [string, string][]; direction?: boolean; kind?: [string, string][];
  /** Inbox Type: all (tickets + listening), actionable tickets, non-actionable tickets, listening mentions. */
  types?: [string, string][];
};
const MORE_KEYS = ["type", "sentiment", "status", "assignee", "priority", "tag", "lang", "attach", "cls", "direction", "kind"] as const;

/**
 * Konnect right-hand FILTER panel: CHANGE VIEW, Topic / Profile scope, date range (dd/mm/yyyy), media-type
 * multi-select, sort, More Filters, then the page's counter cards. All state lives in the URL. Carries
 * `data-focus-hide` so focus mode hides it.
 */
export function StreamPanel({ scopeOptions, mediaCounts, sortOptions = SORT_OPTIONS, defaultSort = "latest", allTimeDefault = false, more, view, onView, counters, onClose, className, children, modal = false }: {
  scopeOptions: ScopeOptions; mediaCounts: { id: string; n: number }[]; sortOptions?: [string, string][]; defaultSort?: string; more: MoreConfig;
  view?: ViewKind; onView?: (v: ViewKind) => void; counters: ReactNode; onClose?: () => void; className?: string; children?: ReactNode; modal?: boolean; allTimeDefault?: boolean;
}) {
  const { href, go, nav, search } = useStreamHref();
  const updating = useNavPending();
  const from = search.get("from") ?? undefined;
  const to = search.get("to") ?? undefined;
  const media = parseMediaParam(search.get("media"));
  const moreActive = MORE_KEYS.filter((k) => search.get(k)).length;
  const [moreOpen, setMoreOpen] = useState(moreActive > 0);
  return (
    <aside data-focus-hide={modal ? undefined : true} className={cn("cx-filter-panel flex w-full min-h-0 min-w-0 flex-col bg-surface", className)} aria-label="Filter">
      <div className="flex items-center justify-between gap-2 px-1 pt-1 pb-3">
        <span className="flex items-center gap-2 text-[12px] font-bold tracking-[0.14em] text-text uppercase">Refine your view
          {updating && <span role="status" className="inline-flex items-center gap-1 text-[11px] font-medium tracking-normal text-link normal-case"><Loader2 className="h-3.5 w-3.5 animate-spin" />Updating…</span>}
        </span>
        <span className="flex items-center gap-1">
          {onView && <ChangeView value={view ?? "cards"} onChange={onView} />}
          {onClose && <button type="button" onClick={onClose} className="rounded p-1 text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Hide filter panel" title="Hide filter panel"><PanelRightClose className="h-4 w-4" /></button>}
        </span>
      </div>
      <div className={cn("scroll-thin min-h-0 min-w-0 flex-1 space-y-2.5 overflow-y-auto px-1 pb-3", modal && "overscroll-y-contain")}>
        <ScopePicker options={scopeOptions} className="w-full" />
        {search.get("brand") && <Link href={`/cx/settings/clusters?brand=${search.get("brand")}`} className="-mt-1 block px-1 text-right text-[11.5px] text-link hover:underline">Manage clusters →</Link>}
        <DateRange from={allTimeDefault && !from && !to ? "all" : from} to={to} onChange={(from, to) => go({ from, to, t: null })} />
        <MediaSelect selected={media} counts={mediaCounts} pick={(id) => nav(href({ media: id === null ? null : toggleListValue(media, id), t: null }))}
          pickAll={(ids) => nav(href({ media: ids.length ? ids.join(",") : null, t: null }))} />
        <Select value={search.get("sort") ?? defaultSort} onChange={(e) => go({ sort: e.target.value === defaultSort ? null : e.target.value, t: null })} className="h-9 bg-surface text-[13px]" aria-label="Sort">
          {sortOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <button type="button" onClick={() => setMoreOpen((x) => !x)} aria-expanded={moreOpen} className={cn("flex h-9 w-full items-center justify-between rounded-md border bg-surface px-3 text-left text-[13px]", moreActive ? "border-link text-link" : "border-border-strong text-text")}>
          <span>More Filters{moreActive ? ` (${moreActive})` : ""}</span><ChevronDown className={cn("h-4 w-4 text-text-3 transition-transform", moreOpen && "rotate-180")} />
        </button>
        {moreOpen && <MoreFilters more={more} />}
        {children}
        <div className="space-y-5 pt-4">{counters}</div>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------- CHANGE VIEW

export function ChangeView({ value, onChange }: { value: ViewKind; onChange: (v: ViewKind) => void }) {
  return (
    <span className="relative">
      <MenuButton label={<>Layout<ChevronDown className="h-3 w-3" /></>} buttonClass="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong bg-surface-3 px-2.5 text-[11.5px] font-bold tracking-[0.1em] text-text uppercase hover:bg-surface-2">
        {(close) => (
          <div className="w-60 rounded-md border border-border bg-surface p-1.5 text-[14px] text-text shadow-pop" role="menu">
            <ViewItem on={value === "cards"} onClick={() => { close(); onChange("cards"); }}>Conversation cards</ViewItem>
            <ViewItem on={value !== "cards"} onClick={() => { close(); onChange(value === "left" ? "left" : "split"); }}>Conversation workspace</ViewItem>
            <ViewItem sub on={value === "split"} onClick={() => { close(); onChange("split"); }} tip="Customer messages on the left, your team's replies and notes on the right.">Left-Right aligned</ViewItem>
            <ViewItem sub on={value === "left"} onClick={() => { close(); onChange("left"); }} tip="Every message on the left, one under the other, like a transcript.">Left aligned</ViewItem>
          </div>
        )}
      </MenuButton>
    </span>
  );
}
function ViewItem({ children, on, onClick, sub, tip }: { children: ReactNode; on: boolean; onClick: () => void; sub?: boolean; tip?: string }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={on} onClick={onClick} className={cn("flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-surface-3", sub && "pl-6 text-[13px]", on && "font-semibold")}>
      <span className="flex-1">{children}</span>
      {tip && <span title={tip} aria-label={tip} className="inline-flex"><Info className="h-3.5 w-3.5 opacity-80" /></span>}
      {on && <Check className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Small popover button (closes on outside click / Esc). */
function MenuButton({ label, buttonClass, children, full }: { label: ReactNode; buttonClass: string; children: (close: () => void) => ReactNode; full?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The filter panel scrolls: the dropdown floats above it (never cut off, scrolls itself when long).
  useFloating(open, btnRef, panelRef, { align: full ? "left" : "right", matchWidth: !!full });
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div ref={ref} className={cn("relative", full && "w-full")}>
      <button ref={btnRef} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={buttonClass}>{label}</button>
      {open && <div ref={panelRef} popover="manual" style={FLOATING_STYLE} className="overflow-y-auto overscroll-contain border-0 bg-transparent p-0 text-text">{children(() => setOpen(false))}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- date range

function DateRange({ from, to, onChange }: { from?: string; to?: string; onChange: (from: string | null, to: string | null) => void }) {
  const { from: f, to: t, fromTime: ft, toTime: tt } = streamDateRange(from, to);
  const [a, setA] = useState(f ?? ""), [b, setB] = useState(t ?? "");
  const [ta, setTa] = useState(ft ?? ""), [tb, setTb] = useState(tt ?? "");
  useEffect(() => { setA(f ?? ""); setB(t ?? ""); setTa(ft ?? ""); setTb(tt ?? ""); }, [f, t, ft, tt]);
  const preset = ft || tt ? "custom" : matchPreset(f, t);
  const label = from === "all" ? "All time" : rangeLabel(f, t, ft, tt);
  return (
    <MenuButton full label={<><span className={cn("min-w-0 flex-1 truncate", !label && "text-text-3")}>{label || "dd/mm/yyyy - dd/mm/yyyy"}</span><Calendar className="h-4 w-4 shrink-0 text-text-3" /></>}
      buttonClass={cn("flex h-9 w-full items-center gap-2 rounded-md border bg-surface px-3 text-left text-[13px]", label ? "border-border-strong text-text" : "border-border-strong")}>
      {(close) => (
        <div className="rounded-lg border border-border bg-surface p-2 shadow-pop">
          <div className="grid grid-cols-2 gap-1">
            {DATE_PRESETS.map(([id, l]) => (
              <button key={id} type="button" onClick={() => { const r = presetRange(id)!; close(); onChange(r.from, r.to); }} className={cn("rounded px-2 py-1 text-left text-[12.5px] hover:bg-surface-3", preset === id ? ACTIVE_ROW : "text-text")}>{l}</button>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-border pt-2">
            <label className="text-[11.5px] text-text-3">From<Input type="date" value={a} max={b || undefined} onChange={(e) => setA(e.target.value)} className="h-8 text-[12.5px]" /></label>
            <label className="text-[11.5px] text-text-3">To<Input type="date" value={b} min={a || undefined} onChange={(e) => setB(e.target.value)} className="h-8 text-[12.5px]" /></label>
            <div className="col-span-2 text-[11.5px] text-text-3">From time<Time12 value={ta} disabled={!a} onChange={setTa} label="From time (IST)" className="mt-0.5" /></div>
            <div className="col-span-2 text-[11.5px] text-text-3">To time<Time12 value={tb} disabled={!b} onChange={setTb} label="To time (IST)" className="mt-0.5" /></div>
            <p className="col-span-2 text-[11px] text-text-3">Times are optional, in Indian time (IST). Leave them empty for whole days.</p>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <button type="button" className="text-[12px] font-semibold text-text-2 uppercase hover:underline" onClick={() => { close(); onChange("all", null); }}>All time</button>
            <button type="button" className="rounded bg-brand px-3 py-1 text-[12px] font-semibold text-white uppercase" onClick={() => { close(); onChange(a ? joinDateTime(a, ta) : null, b ? joinDateTime(b, tb) : null); }}>Apply</button>
          </div>
        </div>
      )}
    </MenuButton>
  );
}

// ---------------------------------------------------------------- media types

function MediaSelect({ selected, counts, pick, pickAll }: { selected: string[]; counts: { id: string; n: number }[]; pick: (id: string | null) => void; pickAll: (ids: string[]) => void }) {
  const n = (id: string) => counts.find((x) => x.id === id)?.n ?? 0;
  const list = MEDIA_TYPES.filter((m) => m.konnect || n(m.id) > 0 || selected.includes(m.id));
  // "Select all": ticks every listed type (then untick the ones you don't want); when all are ticked it clears.
  const allOn = list.length > 0 && list.every((m) => selected.includes(m.id));
  const someOn = !allOn && selected.length > 0;
  const total = list.reduce((sum, m) => sum + n(m.id), 0);
  return (
    <MenuButton full label={<><span className={cn("min-w-0 flex-1 truncate", !selected.length && "text-text")}>{!selected.length ? "All media types" : selected.length > 3 ? `${selected.length} media types` : selected.map(mediaLabel).join(", ")}</span><ChevronDown className="h-4 w-4 shrink-0 text-text-3" /></>}
      buttonClass={cn("flex h-9 w-full items-center gap-2 rounded-md border bg-surface px-3 text-left text-[13px]", selected.length ? "border-link text-link" : "border-border-strong")}>
      {() => (
        <div className="scroll-thin max-h-80 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-pop" role="menu" aria-label="Media types">
          <button type="button" onClick={() => pickAll(allOn ? [] : list.map((m) => m.id))} role="menuitemcheckbox" aria-checked={allOn ? true : someOn ? "mixed" : false}
            className="mb-1 flex w-full items-center gap-2 rounded border-b border-border px-2 py-1.5 text-left text-[13px] font-semibold hover:bg-surface-3">
            <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", allOn || someOn ? "border-brand bg-brand text-white" : "border-border-strong")}>
              {allOn ? <Check className="h-3 w-3" /> : someOn ? <Minus className="h-3 w-3" /> : null}
            </span>
            <span className="min-w-0 flex-1 truncate text-text">Select all</span>
            <span className="text-[12px] font-normal text-text-3 tabular-nums">{num(total)}</span>
          </button>
          {list.map((m) => {
            const on = selected.includes(m.id);
            return (
              <button type="button" key={m.id} onClick={() => pick(m.id)} role="menuitemcheckbox" aria-checked={on} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-surface-3">
                <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "border-brand bg-brand text-white" : "border-border-strong")}>{on && <Check className="h-3 w-3" />}</span>
                <span className={cn("min-w-0 flex-1 truncate", n(m.id) ? "text-text" : "text-text-3")}>{m.label}</span>
                <span className="text-[12px] text-text-3 tabular-nums">{num(n(m.id))}</span>
              </button>
            );
          })}
          {selected.length > 0 && <button type="button" onClick={() => pick(null)} className="mt-1 block w-full border-t border-border px-2 pt-1.5 pb-1 text-left text-[12px] font-semibold text-link uppercase hover:underline">Clear</button>}
        </div>
      )}
    </MenuButton>
  );
}

// ---------------------------------------------------------------- multi-select

/** A filter dropdown with tick boxes, Select all and Clear (stays open while ticking). */
function MultiPick({ label, none, options, value, onChange }: { label: string; none: string; options: [string, string][]; value: string[]; onChange: (ids: string[]) => void }) {
  const known = options.map(([id]) => id);
  const extra = value.filter((x) => !known.includes(x)); // values set elsewhere (counters), kept visible
  const all = [...options, ...extra.map((x) => [x, x] as [string, string])];
  const allOn = all.length > 0 && all.every(([id]) => value.includes(id));
  const someOn = !allOn && value.length > 0;
  const name = (id: string) => all.find(([x]) => x === id)?.[1] ?? id;
  const text = !value.length ? none : value.length === 1 ? name(value[0]) : allOn ? "All selected" : `${value.length} selected`;
  const box = (on: boolean, mixed = false) => (
    <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on || mixed ? "border-brand bg-brand text-white" : "border-border-strong")}>{on ? <Check className="h-3 w-3" /> : mixed ? <Minus className="h-3 w-3" /> : null}</span>
  );
  return (
    <MenuButton full label={<><span className="min-w-0 flex-1 truncate">{text}</span><ChevronDown className="h-4 w-4 shrink-0 text-text-3" /></>}
      buttonClass={cn("mt-0.5 flex h-8 w-full items-center gap-1.5 rounded-md border bg-surface px-2.5 text-left text-[12.5px] font-normal", value.length ? "border-link text-link" : "border-border-strong text-text")}>
      {() => (
        <div className="scroll-thin max-h-72 min-w-[12rem] overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-pop" role="menu" aria-label={label}>
          {all.length > 1 && (
            <button type="button" role="menuitemcheckbox" aria-checked={allOn ? true : someOn ? "mixed" : false} onClick={() => onChange(allOn ? [] : all.map(([id]) => id))}
              className="mb-1 flex w-full items-center gap-2 rounded border-b border-border px-2 py-1.5 text-left text-[12.5px] font-semibold text-text hover:bg-surface-3">
              {box(allOn, someOn)}Select all
            </button>
          )}
          {all.map(([id, l]) => {
            const on = value.includes(id);
            return (
              <button key={id} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(on ? value.filter((x) => x !== id) : [...value, id])}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[12.5px] text-text hover:bg-surface-3">
                {box(on)}<span className="min-w-0 flex-1 truncate">{l}</span>
              </button>
            );
          })}
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="mt-1 block w-full border-t border-border px-2 pt-1.5 pb-1 text-left text-[12px] font-semibold text-link uppercase hover:underline">Clear</button>}
        </div>
      )}
    </MenuButton>
  );
}

// ---------------------------------------------------------------- more filters

function MoreFilters({ more }: { more: MoreConfig }) {
  const { go, search } = useStreamHref();
  const v = (k: string) => search.get(k) ?? "";
  // Every filter takes several values (ticked in a list, with Select all); the URL keeps them comma-separated.
  const sel = (k: string, label: string, options: [string, string][], none = "Any") => (
    <div className="block min-w-0 text-[11.5px] font-medium text-text-3">{label}
      <MultiPick label={label} none={none} options={options} value={v(k) ? v(k).split(",") : []} onChange={(ids) => go({ [k]: ids.length ? ids.join(",") : null, t: null })} />
    </div>
  );
  const active = MORE_KEYS.filter((k) => search.get(k));
  return (
    <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-surface p-2.5 [&>label]:min-w-0">
      {more.types && sel("type", "Type", more.types, "Default")}
      {more.sentiment && sel("sentiment", "Sentiment", [["positive", "Positive"], ["neutral", "Neutral"], ["negative", "Negative"], ["mixed", "Mixed"]])}
      {more.status && sel("status", "Status", more.status)}
      {more.assignees && sel("assignee", "Assignee", more.assignees)}
      {more.priority && sel("priority", "Priority", [["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]])}
      {more.tags && more.tags.length > 0 && sel("tag", "Tag", more.tags.map((t) => [t, t]))}
      {more.languages && more.languages.length > 0 && sel("lang", "Language", more.languages)}
      {more.classifications && more.classifications.length > 0 && sel("cls", "Classification", more.classifications)}
      {more.direction && sel("direction", "Messages", [["in", "Inbound (default)"], ["out", "Replies sent"], ["note", "Private notes"], ["all", "All messages"]])}
      {more.kind && sel("kind", "Type", more.kind)}
      {more.attach && (
        <label className="col-span-2 flex items-center gap-2 text-[12.5px] text-text-2">
          <input type="checkbox" checked={v("attach") === "1"} onChange={(e) => go({ attach: e.target.checked ? "1" : null, t: null })} className="accent-[var(--brand)]" />Has attachments
        </label>
      )}
      {active.length > 0 && <button type="button" onClick={() => go({ ...Object.fromEntries(active.map((k) => [k, null])), t: null })} className="col-span-2 text-left text-[12px] font-semibold text-link uppercase hover:underline">Clear more filters</button>}
    </div>
  );
}

// ---------------------------------------------------------------- counters

/** Konnect counter card: uppercase title, total in green, rows in a white box. */
export function CounterCard({ title, total, children, empty, totalParens, hint }: { title: string; total?: number | null; children: ReactNode; empty?: string; totalParens?: boolean; /** One line under the heading, for saying what the number counts. */ hint?: ReactNode }) {
  const rows = Array.isArray(children) ? children.flat().filter(Boolean) : children ? [children] : [];
  return (
    <section>
      <h3 className="mb-2 flex items-center justify-between px-1 text-[12px] font-bold tracking-[0.14em] text-text uppercase">
        <span>{title}</span>
        {total != null && <span className="text-good-ink tabular-nums">{totalParens ? `(${num(total)})` : num(total)}</span>}
      </h3>
      {hint && <p className="mb-1.5 px-1 text-[11.5px] text-text-3">{hint}</p>}
      <ul className="rounded-md border border-border bg-surface px-2 py-2.5">
        {rows.length ? children : <li className="px-2 py-1 text-[12.5px] text-text-3">{empty ?? "Nothing in this scope."}</li>}
      </ul>
    </section>
  );
}
export function CounterRow({ label, n, href, active, icon, suffix }: { label: string; n: number; href: string; active?: boolean; icon?: ReactNode; suffix?: ReactNode }) {
  return (
    <li>
      <Link href={href} scroll={false} aria-current={active ? "true" : undefined} className={cn("flex items-center gap-2 rounded px-2 py-1 text-[14px]", active ? cn(ACTIVE_ROW, "font-medium") : "text-text hover:bg-surface-3")}>
        {icon}
        <span className="min-w-0 truncate">{label}</span>
        {suffix}
        <span className="ml-auto text-[12.5px] font-semibold text-good-ink tabular-nums">{num(n)}</span>
      </Link>
    </li>
  );
}

/** How long ago, in words, for the presence tooltip. */
function sinceLabel(at?: string | null) {
  if (!at) return null;
  const m = Math.floor((Date.now() - Date.parse(at)) / 60_000);
  if (!Number.isFinite(m) || m < 0) return null;
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}

/**
 * Presence beside a person's name: filled green only while their browser is actually reporting in, a hollow circle
 * when they are off or away, and a faded dash when the app has never seen them in this brand. That last case used to
 * draw the same circle as "offline", which claimed a colleague had logged out when nobody had ever asked.
 */
export function PresenceDot({ status, statusName, lastSeenAt, stale }: { status?: string | null; statusName?: string | null; lastSeenAt?: string | null; stale?: boolean }) {
  const seen = sinceLabel(lastSeenAt);
  if (status === "unknown" || !status) {
    return <Minus className="h-4 w-4 shrink-0 text-text-3 opacity-50" aria-label="Presence unknown"><title>Not signed in to this brand, so there is no status to show</title></Minus>;
  }
  // Green only when the browser is still reporting in: `stale` is a stored "Available" nobody has backed up since.
  if (status === "available" && !stale) {
    return <span className="flex h-4 w-4 shrink-0 items-center justify-center" title={`${statusName || "Available"}${seen ? ` · seen ${seen}` : ""}`}><span className="h-3 w-3 rounded-full border-2 border-good bg-good-soft" /></span>;
  }
  const label = stale ? "Away: said Available but has not reported in" : statusName || (status === "break" ? "On break" : "Offline");
  return <Circle className="h-4 w-4 shrink-0 text-text-3" aria-label={label}><title>{label}{stale ? " — said Available but has not reported in" : ""}{seen ? ` · last seen ${seen}` : " · never seen here"}</title></Circle>;
}
export function BreakIcon({ status, paused, name }: { status?: string | null; paused?: boolean; name?: string | null }) {
  if (status !== "break" && !paused) return null;
  return <span className="text-[var(--cx-accent,var(--link))]" title={paused ? "Paused in the queue" : `On break${name ? `: ${name}` : ""}`}><Pause className="h-4 w-4" aria-label="On break" /></span>;
}

/** Network glyph (topics get a speech bubble) for PROFILE rows. */
export function ProfileIcon({ network }: { network: string }) {
  return network === "topic" ? <MessageCircle className="h-4 w-4 shrink-0 text-text-2" aria-label="Topic" /> : <NetworkIcon kind={network} className="h-4 w-4 shrink-0 text-text-2" />;
}
