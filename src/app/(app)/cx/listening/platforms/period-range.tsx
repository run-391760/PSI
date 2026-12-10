"use client";

import { CalendarDays, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MAX_RANGE_DAYS } from "@/lib/cx/listening/platforms";
import { cn } from "@/lib/utils";

/**
 * Custom date range for the Platforms dashboards. readPeriod() already accepts ?from=&to= (inclusive
 * UTC days, capped) — this is the control that sets them. The same limits are mirrored here so the
 * reason a range is refused is visible before navigating, rather than silently falling back to 7 days.
 */


const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const field = "h-7 rounded border border-border-strong bg-surface px-1.5 text-[12.5px] text-text";

export function PeriodRange({ brandId, from, to, custom, keep }: { brandId: string; from: string; to: string; custom: boolean; keep: Record<string, string | undefined> }) {
  const router = useRouter();
  const [open, setOpen] = useState(custom);
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);
  const today = isoDay(new Date());

  const span = f && t && f <= t ? Math.round((Date.parse(t) - Date.parse(f)) / 86400000) + 1 : 0;
  const error = !f || !t ? "Pick both dates." : f > t ? "The start date must be on or before the end date." : span > MAX_RANGE_DAYS ? `That is ${span} days; the longest range is ${MAX_RANGE_DAYS}.` : null;

  const go = (params: Record<string, string | undefined>) => {
    const u = new URLSearchParams({ brand: brandId });
    for (const [k, v] of Object.entries({ ...keep, ...params })) if (v) u.set(k, String(v));
    router.push(`/cx/listening/platforms?${u}`);
  };

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 py-1 text-[12.5px] font-medium text-text-2 hover:text-text" aria-label="Choose a custom date range">
        <CalendarDays className="h-3.5 w-3.5" />
        Custom
      </button>
    );

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input type="date" value={f} max={today} onChange={(e) => setF(e.target.value)} className={field} aria-label="From date" />
      <span className="text-[12.5px] text-text-3">to</span>
      <input type="date" value={t} max={today} onChange={(e) => setT(e.target.value)} className={field} aria-label="To date" />
      <button
        type="button"
        disabled={!!error}
        onClick={() => go({ from: f, to: t, days: undefined })}
        className={cn("rounded px-2.5 py-1 text-[12.5px] font-medium", error ? "cursor-not-allowed bg-surface-3 text-text-3" : "bg-brand text-white")}
        title={error ?? `Show ${span} day${span === 1 ? "" : "s"}`}
      >
        Apply
      </button>
      <button type="button" onClick={() => { setOpen(false); if (custom) go({ days: "7", from: undefined, to: undefined }); }} className="rounded p-1 text-text-3 hover:text-text" aria-label="Clear the custom range">
        <X className="h-3.5 w-3.5" />
      </button>
      {error && <span className="w-full text-[11.5px] text-bad-ink">{error}</span>}
    </div>
  );
}
