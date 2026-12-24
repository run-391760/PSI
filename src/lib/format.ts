/** Display formatting. Safe for server and client components. */

const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat("en-US");

/** 1,284 / 12.9K / 4.2M / 1.1B. Nullish -> "n/a". */
export function compact(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return "n/a";
  if (Math.abs(n) < 10000) return intFmt.format(Math.round(n));
  return compactFmt.format(n);
}
export function num(n: number | null | undefined, digits = 0) {
  if (n == null || Number.isNaN(n)) return "n/a";
  return n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
export function pct(n: number | null | undefined, digits = 1, signed = false) {
  if (n == null || Number.isNaN(n)) return "n/a";
  const s = `${n.toFixed(digits)}%`;
  return signed && n > 0 ? `+${s}` : s;
}
export function money(n: number | null | undefined, compactLarge = true) {
  if (n == null || Number.isNaN(n)) return "n/a";
  if (compactLarge && Math.abs(n) >= 10000) return `$${compactFmt.format(n)}`;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 })}`;
}
export function signed(n: number | null | undefined, formatter: (x: number) => string = (x) => compact(x)) {
  if (n == null) return "n/a";
  if (n === 0) return "0";
  return `${n > 0 ? "+" : "−"}${formatter(Math.abs(n))}`;
}
export function duration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}
/**
 * The zone every clock time is shown in. Without it `Intl` follows the machine's zone: the server renders UTC and
 * the browser renders the viewer's, so a timestamp changed by 5 h 30 min after a page load and React's hydration
 * found two different texts (BUG-001, BUG-010, AG-015). One fixed zone makes server and client agree and matches
 * the audience. A brand may override it per page with the `tz` argument of the formatters below.
 */
export const DISPLAY_TZ = "Asia/Kolkata";
/** The locale used for every date: day before month, as the audience reads it (BUG-028). */
export const DISPLAY_LOCALE = "en-IN";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
/** Intl formatters are expensive to build, so they are made once per (options, zone). */
function fmt(opts: Intl.DateTimeFormatOptions, tz = DISPLAY_TZ, locale = "en-US") {
  const key = `${locale}|${tz}|${JSON.stringify(opts)}`;
  let f = fmtCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: tz });
    } catch {
      f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" });
    }
    fmtCache.set(key, f);
  }
  return f;
}

const monthFmt = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const monthShort = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "2026-09" -> "Sep 2026" */
export const monthLabel = (ym: string) => monthFmt.format(new Date(`${ym.slice(0, 7)}-01T00:00:00Z`));
/** "2026-09" -> "Sep" */
export const monthShortLabel = (ym: string) => monthShort.format(new Date(`${ym.slice(0, 7)}-01T00:00:00Z`));
/** "2026-09-14" -> "Sep 14" */
export const dayLabel = (d: string) => dayFmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
export const dateLabel = (d: string | Date) => fullFmt.format(typeof d === "string" ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d) : d);
const asDate = (d: string | Date) => (typeof d === "string" ? new Date(d) : d);
/** "Dec 23, 12:35 PM" in the display zone. Identical on the server and in the browser. */
export const dateTimeLabel = (d: string | Date, tz?: string) => fmt({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, tz).format(asDate(d));
/** "23/12/2026, 12:35 pm" — the long form for logs, activity and anything dated to the minute. */
export const dateTimeFull = (d: string | Date, tz?: string) =>
  fmt({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }, tz, DISPLAY_LOCALE).format(asDate(d));
/** "23/12/2026" — a date with no time. */
export const dateOnlyLabel = (d: string | Date, tz?: string) =>
  fmt({ day: "2-digit", month: "2-digit", year: "numeric" }, tz, DISPLAY_LOCALE).format(asDate(d));
/**
 * "2026-12-23 13:42:50" for downloads: the display zone, seconds included, no "T" or "Z" (TQ-012). Year first so
 * the column sorts as text and no reader has to guess whether 03/12 is March or December; Excel still reads it as
 * a date. Name the column "… (IST)" so the zone is clear without opening the file.
 */
export function exportDateTime(d: string | Date | null | undefined, tz = DISPLAY_TZ) {
  if (d == null || d === "") return "";
  const date = asDate(d as string | Date);
  if (Number.isNaN(date.getTime())) return "";
  const p = Object.fromEntries(
    fmt({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }, tz).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
/** "2026-12-23" for download filenames and day columns, in the display zone. */
export function exportDate(d: string | Date = new Date(), tz = DISPLAY_TZ) {
  const date = asDate(d);
  if (Number.isNaN(date.getTime())) return "";
  const p = Object.fromEntries(fmt({ day: "2-digit", month: "2-digit", year: "numeric" }, tz).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** Short label of the display zone, for column headers and notes. */
export const tzLabel = (tz = DISPLAY_TZ) => (tz === "Asia/Kolkata" ? "IST" : tz);
export function timeAgo(d: string | Date) {
  const t = (typeof d === "string" ? new Date(d) : d).getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return dateLabel(new Date(t));
}
export function truncateMiddle(s: string, max = 60) {
  if (s.length <= max) return s;
  const half = Math.floor((max - 1) / 2);
  return `${s.slice(0, half)}…${s.slice(-half)}`;
}
/** Strip protocol for display. */
export const displayUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
