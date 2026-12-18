"use client";

import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** "14:05" → { h: 2, m: "05", ap: "PM" }; "" → nothing picked. */
function parts(v: string) {
  const r = /^(\d{2}):(\d{2})$/.exec(v);
  if (!r) return null;
  const h24 = Number(r[1]);
  return { h: h24 % 12 || 12, m: r[2], ap: h24 < 12 ? "AM" : "PM" };
}
const to24 = (h: number, m: string, ap: string) => `${String((h % 12) + (ap === "PM" ? 12 : 0)).padStart(2, "0")}:${m}`;
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

/**
 * A time of day as hour / minute / AM–PM selects. Browsers' own time fields follow the computer's region (24-hour on
 * many Windows PCs); this always shows the 12-hour clock. The value is "HH:MM" (24-hour) or "" when not set.
 */
export function Time12({ value, onChange, disabled, label, className, clearable = true }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; label: string; className?: string; clearable?: boolean;
}) {
  const p = parts(value);
  const set = (h: number | null, m: string, ap: string) => onChange(h == null ? "" : to24(h, m, ap));
  const cls = "h-8 min-w-0 px-1.5 pr-5 text-[12.5px]";
  return (
    <span role="group" aria-label={label} className={cn("flex min-w-0 items-center gap-1", className)}>
      <Select aria-label={`${label}: hour`} disabled={disabled} value={p ? String(p.h) : ""} className={cn(cls, "w-[3.6rem]")}
        onChange={(e) => set(e.target.value ? Number(e.target.value) : null, p?.m ?? "00", p?.ap ?? "AM")}>
        {clearable && <option value="">--</option>}
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
      </Select>
      <span className="text-text-3">:</span>
      <Select aria-label={`${label}: minute`} disabled={disabled || !p} value={p?.m ?? "00"} className={cn(cls, "w-[3.6rem]")} onChange={(e) => p && set(p.h, e.target.value, p.ap)}>
        {MINUTES.map((m) => <option key={m} value={m}>{m}</option>)}
      </Select>
      <Select aria-label={`${label}: AM or PM`} disabled={disabled || !p} value={p?.ap ?? "AM"} className={cn(cls, "w-[3.9rem]")} onChange={(e) => p && set(p.h, p.m, e.target.value)}>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </Select>
    </span>
  );
}

/** "14:05" → "2:05 PM". */
export function time12(v: string | null | undefined) {
  const p = parts(v ?? "");
  return p ? `${p.h}:${p.m} ${p.ap}` : "";
}
