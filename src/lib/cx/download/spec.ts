import { templateById, type FilterKey, type TemplateId } from "./templates";

/**
 * A download request, as the form builds it and the file records it (pure).
 *
 * Every download writes its spec into the workbook and into the history, so months later anybody can see exactly
 * which filters produced a file instead of guessing from its name.
 */
export type DownloadSpec = {
  template: TemplateId;
  /** Inclusive dates in IST, "YYYY-MM-DD", with optional "HH:MM" times. */
  from: string | null;
  to: string | null;
  fromTime: string | null;
  toTime: string | null;
  /**
   * Which clock the dates are read against. "activity" counts a ticket if anything happened on it in the period —
   * useful for "what did we work on" and wrong for "how many came in", because an old ticket with one new reply
   * lands in this month's total. "created" is the honest basis for volumes, so it is the default here.
   */
  dateBasis: "created" | "activity";
  /** Encoded scope (clusters, topics, profiles) as the rest of CX encodes it. */
  scope: string | null;
  media: string[];
  status: string[];
  q: string | null;
  includeWorkflow: boolean;
  /** Rows the team marked irrelevant (ignored / spam). Off by default, as the heading in the file says. */
  includeIrrelevant: boolean;
  /** Messages: all of them, only those that became tickets, or only those that did not. */
  mentionKind: "all" | "ticket" | "non_ticket";
  /** Ticket activity: which kinds of action to keep. */
  actionType: string[];
  /** Brand posts: published, scheduled, failed… */
  postType: string[];
  /** Split the sheet into tabs by this, instead of one long sheet. */
  separator: "none" | "profile" | "media" | "status" | "assignee";
  /** Saved column set, or a hand-built one. Null uses the template's defaults. */
  columns: { key: string; header?: string }[] | null;
  /** Named column set this came from, for the history. */
  columnSet: string | null;
  /**
   * Filters carried over from the Tickets or Queued Tickets toolbar that this form has no control of its own for —
   * channel, priority, tag, severity and the rest. They are passed to the same ticket query the inbox list uses, so
   * a download taken from a toolbar holds the tickets that were on screen and not a wider set.
   *
   * Only the Tickets template honours them: the other templates read different tables, and a filter that applies to
   * one sheet of a workbook and not the next is worse than one that is plainly absent.
   */
  inbox: Record<string, string> | null;
  format: "xlsx" | "csv";
  limit: number;
};

/**
 * Inbox filters the download centre passes straight through, with the words it shows them in.
 *
 * Deliberately a whitelist: anything the list page grows later is dropped and named on screen rather than quietly
 * ignored, and nothing a caller invents reaches the ticket query.
 */
export const INBOX_FILTERS: [key: string, label: string][] = [
  ["view", "List view"], ["channel", "Channel"], ["priority", "Priority"], ["team", "Team"], ["tag", "Tag"],
  ["sentiment", "Sentiment"], ["group", "Profile group"], ["post", "Post"], ["profile", "Profile"], ["topic", "Topic"],
  ["lang", "Language"], ["attach", "Has attachments"], ["cls", "Classification"], ["severity", "Severity"],
  ["escalated", "Escalated"], ["email", "Customer email"], ["reviewed", "Reviewed"], ["assignee", "Assigned to"],
];
const INBOX_KEYS = new Set(INBOX_FILTERS.map(([k]) => k));
export const inboxFilterLabel = (k: string) => INBOX_FILTERS.find(([x]) => x === k)?.[1] ?? k;

export const MAX_ROWS = 50_000;
export const DEFAULT_ROWS = 20_000;

export const EMPTY_SPEC: DownloadSpec = {
  template: "tickets", from: null, to: null, fromTime: null, toTime: null, dateBasis: "created",
  scope: null, media: [], status: [], q: null, includeWorkflow: true, includeIrrelevant: false,
  mentionKind: "all", actionType: [], postType: [], separator: "none", columns: null, columnSet: null, inbox: null,
  format: "xlsx", limit: DEFAULT_ROWS,
};

const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const time = (v: unknown) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
const list = (v: unknown, max = 40) =>
  (typeof v === "string" ? v.split(",") : Array.isArray(v) ? v : [])
    .map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean).slice(0, max);

/** Read a spec from query parameters or a stored record, dropping anything that is not a value we accept. */
export function parseSpec(get: (k: string) => unknown): DownloadSpec {
  const t = templateById(String(get("template") ?? "tickets"));
  const one = <T extends string>(k: string, ok: readonly T[], fallback: T): T => {
    const v = str(get(k));
    return v && (ok as readonly string[]).includes(v) ? (v as T) : fallback;
  };
  const rawCols = get("columns");
  let columns: DownloadSpec["columns"] = null;
  if (typeof rawCols === "string" && rawCols.trim().startsWith("[")) { try { columns = JSON.parse(rawCols); } catch { columns = null; } }
  else if (Array.isArray(rawCols)) columns = rawCols as DownloadSpec["columns"];
  if (columns) {
    columns = columns
      .map((c) => (typeof c === "string" ? { key: c } : c))
      .filter((c): c is { key: string; header?: string } => !!c && typeof c.key === "string")
      .map((c) => ({ key: c.key.slice(0, 80), ...(c.header ? { header: String(c.header).slice(0, 80) } : {}) }))
      .slice(0, 120);
    if (!columns.length) columns = null;
  }
  // Carried inbox filters: a JSON object, kept to the whitelist, so a crafted link cannot reach the ticket query.
  let inbox: Record<string, string> | null = null;
  const rawInbox = get("inbox");
  const inboxObj: unknown = typeof rawInbox === "string" && rawInbox.trim().startsWith("{")
    ? (() => { try { return JSON.parse(rawInbox); } catch { return null; } })()
    : rawInbox && typeof rawInbox === "object" ? rawInbox : null;
  if (inboxObj && typeof inboxObj === "object") {
    const kept: Record<string, string> = {};
    for (const [k, v] of Object.entries(inboxObj as Record<string, unknown>)) {
      if (INBOX_KEYS.has(k) && typeof v === "string" && v.trim()) kept[k] = v.trim().slice(0, 2000);
    }
    if (Object.keys(kept).length) inbox = kept;
  }
  const num = Number(get("limit"));
  return {
    template: t.id,
    from: date(get("from")), to: date(get("to")), fromTime: time(get("fromTime")), toTime: time(get("toTime")),
    dateBasis: one("dateBasis", ["created", "activity"] as const, "created"),
    scope: str(get("scope"), 4000),
    media: list(get("media")), status: list(get("status")), q: str(get("q"), 200),
    includeWorkflow: str(get("workflow")) !== "0",
    includeIrrelevant: str(get("irrelevant")) === "1",
    mentionKind: one("mentionKind", ["all", "ticket", "non_ticket"] as const, "all"),
    actionType: list(get("actionType")), postType: list(get("postType")),
    separator: one("separator", ["none", "profile", "media", "status", "assignee"] as const, "none"),
    columns, columnSet: str(get("columnSet"), 80), inbox,
    format: one("format", ["xlsx", "csv"] as const, "xlsx"),
    limit: Number.isFinite(num) && num > 0 ? Math.min(MAX_ROWS, Math.floor(num)) : DEFAULT_ROWS,
  };
}

/** The spec as query parameters, for the download link and for repeating a past download. */
export function specToParams(s: DownloadSpec, brand: string): URLSearchParams {
  const p = new URLSearchParams({ brand, template: s.template, format: s.format, limit: String(s.limit) });
  if (s.from) p.set("from", s.from);
  if (s.to) p.set("to", s.to);
  if (s.fromTime) p.set("fromTime", s.fromTime);
  if (s.toTime) p.set("toTime", s.toTime);
  if (s.dateBasis !== "created") p.set("dateBasis", s.dateBasis);
  if (s.scope) p.set("scope", s.scope);
  if (s.media.length) p.set("media", s.media.join(","));
  if (s.status.length) p.set("status", s.status.join(","));
  if (s.q) p.set("q", s.q);
  if (!s.includeWorkflow) p.set("workflow", "0");
  if (s.includeIrrelevant) p.set("irrelevant", "1");
  if (s.mentionKind !== "all") p.set("mentionKind", s.mentionKind);
  if (s.actionType.length) p.set("actionType", s.actionType.join(","));
  if (s.postType.length) p.set("postType", s.postType.join(","));
  if (s.separator !== "none") p.set("separator", s.separator);
  if (s.columns?.length) p.set("columns", JSON.stringify(s.columns));
  if (s.columnSet) p.set("columnSet", s.columnSet);
  if (s.inbox && Object.keys(s.inbox).length) p.set("inbox", JSON.stringify(s.inbox));
  return p;
}

const DATE_BASIS_WORDS = {
  created: "when the ticket was created — the honest basis for 'how many came in'",
  activity: "when anything last happened on it — counts older tickets that saw new activity",
} as const;

/**
 * The filters behind a file, in plain words (pure). This is written into every workbook and shown by the history's
 * info button, so nobody has to reverse-engineer a spreadsheet from its filename.
 */
export function describeSpec(s: DownloadSpec, names: { scope?: string | null; profiles?: string[] } = {}): [string, string][] {
  const t = templateById(s.template);
  const applies = (k: FilterKey) => t.filters.includes(k);
  const out: [string, string][] = [
    ["Template", `${t.label} — ${t.row}`],
    ["Dates", s.from || s.to ? `${s.from ?? "the beginning"}${s.fromTime ? ` ${s.fromTime}` : ""} to ${s.to ?? "now"}${s.toTime ? ` ${s.toTime}` : ""} (IST)` : "All time"],
  ];
  if (applies("dateBasis")) out.push(["Dates counted by", `${s.dateBasis === "created" ? "Ticket creation date" : "Latest activity"} — ${DATE_BASIS_WORDS[s.dateBasis]}`]);
  out.push(["Profiles", names.scope || (s.scope ? "A saved selection" : "Everything in the brand")]);
  if (applies("media")) out.push(["Media type", s.media.length ? s.media.join(", ") : "All"]);
  if (applies("status")) out.push(["Ticket status", s.status.length ? s.status.join(", ") : "All"]);
  if (applies("search")) out.push(["Search within", s.q || "—"]);
  if (applies("mentionKind")) out.push(["Mentions kept", s.mentionKind === "all" ? "All" : s.mentionKind === "ticket" ? "Only those that became tickets" : "Only those that did not become tickets"]);
  if (applies("actionType")) out.push(["Action type", s.actionType.length ? s.actionType.join(", ") : "All"]);
  if (applies("postType")) out.push(["Post status", s.postType.length ? s.postType.join(", ") : "All"]);
  if (applies("workflow")) out.push(["Workflow columns", s.includeWorkflow ? "Included" : "Left out"]);
  if (applies("irrelevant")) out.push(["Rows marked irrelevant", s.includeIrrelevant ? "Included" : "Left out"]);
  if (applies("separator")) out.push(["Split into tabs by", s.separator === "none" ? "Not split" : s.separator]);
  if (applies("carried") && s.inbox && Object.keys(s.inbox).length) {
    out.push(["Carried from the list", Object.entries(s.inbox).map(([k, v]) => `${inboxFilterLabel(k)}: ${v}`).join(" · ")]);
  }
  out.push(["Columns", s.columnSet ? `Saved set "${s.columnSet}"` : s.columns?.length ? `${s.columns.length} chosen by hand` : "The template's default set"]);
  return out;
}

/**
 * A Tickets or Queued Tickets page's own query, as a download link (pure).
 *
 * Returns the parameters for `/cx/download` and, separately, the page filters the download centre cannot express.
 * Naming those is the point: a download that quietly drops a filter hands back a wider file than the list it was
 * started from, and it looks right.
 */
export function fromInboxQuery(query: string, brand: string, opts: { queue?: boolean } = {}): { params: URLSearchParams; dropped: string[] } {
  const sp = new URLSearchParams(query);
  const spec: DownloadSpec = { ...EMPTY_SPEC, template: "tickets" };
  // The list writes a date and an optional time into one value ("2026-12-01 09:30"); the form keeps them apart.
  const split = (v: string | null): [string | null, string | null] => {
    if (!v || v === "all") return [null, null];
    const [d, t] = v.trim().split(/\s+/);
    return [date(d) ?? null, time(t) ?? null];
  };
  const [from, fromTime] = split(sp.get("from"));
  const [to, toTime] = split(sp.get("to"));
  Object.assign(spec, { from, fromTime, to, toTime, q: str(sp.get("q"), 200), scope: str(sp.get("scope"), 4000) });
  spec.media = list(sp.get("media"));
  spec.status = list(sp.get("status"));
  // A listening-only list holds no tickets at all, so there is nothing for a ticket template to download.
  const dropped: string[] = [];
  const carried: Record<string, string> = {};
  for (const [k, v] of sp.entries()) {
    if (["brand", "q", "from", "to", "scope", "media", "status", "t", "ticket", "act", "page", "reset", "sort", "who", "direction", "kind"].includes(k)) continue;
    if (!v || v === "all") continue;
    if (INBOX_KEYS.has(k)) { carried[k] = v.slice(0, 2000); continue; }
    dropped.push(k);
  }
  if (opts.queue) carried.view = "queued";
  if (Object.keys(carried).length) spec.inbox = carried;
  return { params: specToParams(spec, brand), dropped };
}
