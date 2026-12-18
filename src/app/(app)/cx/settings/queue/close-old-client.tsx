"use client";

import { ArchiveX, Check, ChevronDown, Loader2, Minus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { channelLabel } from "@/components/cx/inbox/ui";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Callout } from "@/components/ui/feedback";
import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";
import { Input, Select } from "@/components/ui/input";
import { Time12, time12 } from "@/components/ui/time-12";
import type { BulkCloseFilter, BulkCloseOptions, BulkClosePreview } from "@/lib/cx/inbox/bulk-close";
import { crmLabel } from "@/lib/cx/inbox/model";
import { cn } from "@/lib/utils";
import { bulkCloseAction, previewBulkCloseAction } from "./actions";

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const dmy = (d: string) => d.split("-").reverse().join("/");
const n = (x: number) => x.toLocaleString("en-IN");
const STATUSES = ["new", "open", "assigned", "wip", "responded", "reopened", "follow_up", "pending", "on_hold"];
const PRIORITIES: [string, string][] = [["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]];
const SENTIMENTS: [string, string][] = [["positive", "Positive"], ["neutral", "Neutral"], ["negative", "Negative"], ["mixed", "Mixed"]];
const QUEUE: [string, string][] = [["", "Any"], ["in_agent", "In an agent's queue (handed out)"], ["waiting", "Waiting in the queue (not handed out)"], ["not_queued", "Not in the queue"]];

/** A filter with tick boxes, Select all and Clear (floats; stays open while ticking). */
function Pick({ label, options, value, onChange, none = "All" }: { label: string; options: [string, string][]; value: string[]; onChange: (v: string[]) => void; none?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useFloating(open, btn, panel, { matchWidth: true, maxHeight: 360 });
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const allOn = options.length > 0 && options.every(([id]) => value.includes(id));
  const some = !allOn && value.length > 0;
  const name = (id: string) => options.find(([x]) => x === id)?.[1] ?? id;
  const text = !value.length ? none : value.length === 1 ? name(value[0]) : allOn ? "All selected" : `${value.length} selected`;
  const box = (on: boolean, mixed = false) => (
    <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on || mixed ? "border-brand bg-brand text-white" : "border-border-strong")}>{on ? <Check className="h-3 w-3" /> : mixed ? <Minus className="h-3 w-3" /> : null}</span>
  );
  return (
    <div ref={ref} className="min-w-0 text-[12px] text-text-3">
      {label}
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className={cn("mt-0.5 flex h-8 w-full items-center gap-1.5 rounded-md border bg-surface px-2.5 text-left text-[13px]", value.length ? "border-link text-link" : "border-border-strong text-text")}>
        <span className="min-w-0 flex-1 truncate">{text}</span><ChevronDown className="h-4 w-4 shrink-0 text-text-3" />
      </button>
      {open && (
        <div ref={panel} popover="manual" style={FLOATING_STYLE} role="menu" aria-label={label} className="scroll-thin min-w-[14rem] overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface p-1 text-text shadow-pop">
          {options.length === 0 && <p className="px-2 py-2 text-[12.5px] text-text-3">Nothing to choose.</p>}
          {options.length > 1 && (
            <button type="button" role="menuitemcheckbox" aria-checked={allOn ? true : some ? "mixed" : false} onClick={() => onChange(allOn ? [] : options.map(([id]) => id))}
              className="mb-1 flex w-full items-center gap-2 rounded border-b border-border px-2 py-1.5 text-left text-[12.5px] font-semibold hover:bg-surface-3">{box(allOn, some)}Select all</button>
          )}
          {options.map(([id, l]) => {
            const on = value.includes(id);
            return (
              <button key={id} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(on ? value.filter((x) => x !== id) : [...value, id])}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[12.5px] hover:bg-surface-3">{box(on)}<span className="min-w-0 flex-1 truncate">{l}</span></button>
            );
          })}
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="mt-1 block w-full border-t border-border px-2 pt-1.5 pb-1 text-left text-[12px] font-semibold text-link uppercase hover:underline">Clear</button>}
        </div>
      )}
    </div>
  );
}

/** Super Admin: close every open ticket posted before a date and time (IST), narrowed by filters, after checking how many. */
export function CloseOldTicketsPanel({ brand, brandName, options }: { brand: string; brandName: string; options: BulkCloseOptions }) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirm();
  const [date, setDate] = useState(istToday());
  const [time, setTime] = useState("10:00");
  const [f, setF] = useState<Required<Omit<BulkCloseFilter, "queue">> & { queue: string }>({ assignees: [], queue: "", platforms: [], profiles: [], statuses: [], priorities: [], sentiments: [] });
  const [preview, setPreview] = useState<BulkClosePreview | null>(null);
  const [busy, setBusy] = useState<"check" | "close" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF((x) => ({ ...x, [k]: v })); setPreview(null); };
  const filter: BulkCloseFilter = { ...f, queue: (f.queue || null) as BulkCloseFilter["queue"] };

  const people: [string, string][] = [["none", "Unassigned"], ...options.agents.map((a) => [a.id, a.role ? `${a.name} · ${a.role}` : a.name] as [string, string])];
  const platforms: [string, string][] = options.platforms.map((p) => [p.id, `${channelLabel(p.id)} (${n(p.n)} open)`]);
  const profiles: [string, string][] = options.profiles.map((p) => [p.id, `${p.name} · ${channelLabel(p.kind)}`]);
  const statuses: [string, string][] = STATUSES.map((s) => [s, crmLabel(s)]);
  const nameOf = (list: [string, string][], ids: string[]) => ids.map((id) => list.find(([x]) => x === id)?.[1]?.replace(/ \(.*\)$/, "") ?? id).join(", ");
  const summary = [
    f.assignees.length && `assigned to ${nameOf(people, f.assignees)}`,
    f.queue && QUEUE.find(([v]) => v === f.queue)?.[1].toLowerCase(),
    f.platforms.length && `on ${nameOf(platforms, f.platforms)}`,
    f.profiles.length && `profile ${nameOf(profiles, f.profiles)}`,
    f.statuses.length && `status ${nameOf(statuses, f.statuses)}`,
    f.priorities.length && `priority ${nameOf(PRIORITIES, f.priorities)}`,
    f.sentiments.length && `sentiment ${nameOf(SENTIMENTS, f.sentiments)}`,
  ].filter(Boolean).join("; ");
  const label = `${dmy(date)} ${time12(time)} IST${summary ? ` (${summary})` : ""}`;
  const filtersOn = !!summary;

  const check = async () => {
    setBusy("check"); setError(null); setDone(null);
    const r = await previewBulkCloseAction(brand, date, time, filter);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setPreview(r.data);
  };
  const run = async () => {
    if (!preview?.total) return;
    const ok = await confirm({
      title: `Close ${n(preview.total)} tickets?`,
      description: `Every open ticket in ${brandName} from before ${dmy(date)} ${time12(time)} IST${summary ? `, ${summary}` : ""} becomes Closed: ${n(preview.assigned)} assigned to agents, ${n(preview.unassigned)} unassigned (${n(preview.queued)} in the queue). Nothing is sent to customers. A new message from a customer starts a new ticket. You can reopen a ticket one at a time later.`,
      confirmLabel: `Close ${n(preview.total)} tickets`,
      tone: "danger",
      requireText: "CLOSE",
    });
    if (!ok) return;
    setBusy("close"); setError(null);
    const r = await bulkCloseAction(brand, date, time, label, filter);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setDone(`Closed ${n(r.data)} tickets from before ${label}.`);
    setPreview(null);
    router.refresh();
  };
  const clearFilters = () => { setF({ assignees: [], queue: "", platforms: [], profiles: [], statuses: [], priorities: [], sentiments: [] }); setPreview(null); };

  return (
    <Card>
      <CardHeader title="Close old tickets" description="Close every ticket that is still open and whose message was posted before a date and time (Indian time), e.g. news articles found today that were published two weeks ago. Narrow it with the filters below; leave them empty to close everything from before that moment." />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[12px] text-text-3">Posted before (date)<Input type="date" value={date} max={istToday()} onChange={(e) => { setDate(e.target.value); setPreview(null); }} className="mt-0.5 h-8 w-[10.5rem] text-[13px]" /></label>
          <div className="text-[12px] text-text-3">Time (IST)<Time12 value={time} clearable={false} onChange={(v) => { setTime(v); setPreview(null); }} label="Time (IST)" className="mt-0.5" /></div>
        </div>

        <fieldset className="rounded-md border border-border p-3">
          <legend className="px-1 text-[12px] font-semibold text-text-2">Only tickets that match (optional)</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Pick label="Assigned to" options={people} value={f.assignees} onChange={(v) => set("assignees", v)} none="Anyone" />
            <label className="min-w-0 text-[12px] text-text-3">Queue
              <Select value={f.queue} onChange={(e) => set("queue", e.target.value)} className={cn("mt-0.5 h-8 w-full text-[13px]", f.queue && "border-link text-link")}>
                {QUEUE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </label>
            <Pick label="Platform" options={platforms} value={f.platforms} onChange={(v) => set("platforms", v)} />
            <Pick label="Profile" options={profiles} value={f.profiles} onChange={(v) => set("profiles", v)} />
            <Pick label="Status" options={statuses} value={f.statuses} onChange={(v) => set("statuses", v)} none="Any open status" />
            <Pick label="Priority" options={PRIORITIES} value={f.priorities} onChange={(v) => set("priorities", v)} />
            <Pick label="Sentiment" options={SENTIMENTS} value={f.sentiments} onChange={(v) => set("sentiments", v)} />
            {filtersOn && <div className="flex items-end"><button type="button" onClick={clearFilters} className="inline-flex h-8 items-center gap-1 text-[12.5px] text-link hover:underline"><X className="h-3.5 w-3.5" />Clear filters</button></div>}
          </div>
        </fieldset>

        <Button variant="secondary" onClick={check} loading={busy === "check"} disabled={!!busy || !date}>Check how many</Button>

        {preview && (
          preview.total ? (
            <Callout tone="warning" title={`${n(preview.total)} open tickets match: from before ${dmy(date)} ${time12(time)} IST${summary ? `, ${summary}` : ""}`}>
              {n(preview.assigned)} assigned to agents · {n(preview.unassigned)} unassigned · {n(preview.queued)} in the queue
              {preview.oldest && <> · oldest from {new Date(preview.oldest).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</>}.
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div><div className="mb-0.5 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">By platform</div>
                  <ul className="text-[12.5px]">{preview.byPlatform.map((p) => <li key={p.id} className="flex justify-between gap-3"><span>{channelLabel(p.id)}</span><span className="tabular-nums">{n(p.n)}</span></li>)}</ul></div>
                <div><div className="mb-0.5 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">By agent</div>
                  <ul className="scroll-thin max-h-40 overflow-y-auto text-[12.5px]">{preview.byAssignee.map((a) => <li key={a.id ?? "none"} className="flex justify-between gap-3"><span className="truncate">{a.id ? a.name : "Unassigned"}</span><span className="tabular-nums">{n(a.n)}</span></li>)}</ul></div>
              </div>
              <div className="mt-3"><Button variant="danger" onClick={run} disabled={!!busy}>{busy === "close" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArchiveX className="h-3.5 w-3.5" />}{busy === "close" ? "Closing…" : `Close ${n(preview.total)} tickets`}</Button></div>
            </Callout>
          ) : <Callout tone="good" title="No open tickets match">Nothing to close for this date, time and filters.</Callout>
        )}
        {done && <Callout tone="good" title="Done">{done}</Callout>}
        {error && <p className="text-[12.5px] text-critical-ink" role="alert">{error}</p>}
      </CardBody>
      {confirmDialog}
    </Card>
  );
}
