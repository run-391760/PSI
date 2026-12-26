import { exportDate, exportDateTime } from "@/lib/format";
import { agentWorkRows, WORK_HEADER } from "@/lib/cx/inbox/agent-work";
import { countTickets, type TicketFilters } from "@/lib/cx/inbox/store";
import { decodeScope, isEmptyScope, resolveScope, scopeOptions, type ResolvedScope } from "@/lib/cx/ops/scope";
import { ticketRows } from "./rows-tickets";
import { bookmarkRows, csatRows, mentionRows, messageRows, postRows, taskRows } from "./rows-other";
import { describeSpec, type DownloadSpec } from "./spec";
import { templateById, type TemplateId } from "./templates";

type Cell = string | number | null | undefined;
export type Sheet = { name: string; rows: Cell[][] };

/** Who is downloading, and how much of the brand they are allowed to take. */
export type Downloader = {
  userId: string;
  userName: string;
  brandName: string;
  /** export_all: without it a file holds only this person's own tickets (AG-010). */
  everyone: boolean;
  /**
   * When not `everyone`, the people the file may cover: themselves, plus the members of any user group they lead
   * (a grievance admin over the grievance team). Null means themselves alone. See admin/oversight.
   */
  onlyIds?: string[] | null;
  /** How to describe that scope on the About sheet, when it is more than one person. */
  scopeLabel?: string | null;
  /** The agent's own-queue scope, when the queue restricts what they may see. */
  baseFilters?: TicketFilters;
};

/** Excel forbids : \ / ? * [ ] in a tab name and caps it at 31 characters. */
export function sheetName(raw: string, used: Set<string> = new Set()): string {
  let n = (raw || "Sheet").replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
  if (used.has(n)) {
    for (let i = 2; i < 500; i++) { const t = `${n.slice(0, 27)} (${i})`; if (!used.has(t)) { n = t; break; } }
  }
  used.add(n);
  return n;
}

/**
 * Split one sheet into tabs on a column (pure).
 *
 * Rows whose value is blank go to "Not set" rather than being dropped — a tab split must never lose a row, or the
 * tabs quietly stop adding up to the total the file claims.
 */
export function splitRows(rows: Cell[][], header: string): Sheet[] {
  if (rows.length < 2) return [{ name: "No rows", rows }];
  const head = rows[0];
  const i = head.findIndex((h) => String(h ?? "").toLowerCase() === header.toLowerCase());
  if (i < 0) return [];
  const by = new Map<string, Cell[][]>();
  for (const r of rows.slice(1)) {
    const k = String(r[i] ?? "").trim() || "Not set";
    const b = by.get(k) ?? [head];
    if (b.length === 1) by.set(k, b);
    b.push(r);
  }
  const used = new Set<string>();
  return [...by.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 60)
    .map(([k, r]) => ({ name: sheetName(k, used), rows: r }));
}

const SEPARATOR_COLUMN: Record<Exclude<DownloadSpec["separator"], "none">, string> = {
  profile: "Profile", media: "Media type", status: "Status", assignee: "Assigned to",
};

/** The spec as ticket filters. Dates, profiles, media, status and the search box all come from here. */
export function ticketFiltersOf(s: DownloadSpec, d: Downloader, scope: ResolvedScope | null): TicketFilters {
  // Carried toolbar filters go in first: this form's own controls win over them, and the permission scoping below
  // wins over both, so a carried value can only ever narrow what somebody was already allowed to see.
  const carried = templateById(s.template).filters.includes("carried") ? (s.inbox ?? {}) : {};
  const f: TicketFilters = {
    ...(d.baseFilters ?? {}),
    ...carried,
    from: s.from ?? undefined, to: s.to ?? undefined, fromTime: s.fromTime ?? undefined, toTime: s.toTime ?? undefined,
    dateBasis: s.dateBasis,
    q: s.q ?? undefined,
    media: s.media.length ? s.media.join(",") : undefined,
    status: s.status.length ? s.status.join(",") : undefined,
    scope: s.scope ?? undefined,
    ...(scope ? { resolvedScope: scope } : {}),
    // Irrelevant rows are off unless asked for, and the About sheet says so (the audit's "default exports are
    // incomplete" risk: a file that silently drops rows reads as a complete archive).
    ...(s.includeIrrelevant ? {} : { actionable: "actionable" as const }),
  };
  if (!d.everyone) f.assignee = (d.onlyIds?.length ? d.onlyIds : [d.userId]).join(",");
  return f;
}

const ACTIVITY_KIND: Record<string, string[]> = {
  ticket: ["Ticket change", "Merge", "Parent / child", "Severity", "Sentiment", "Review", "Lock", "Status change", "Assigned", "Reassigned"],
  social: ["Reply", "Public reply", "Comment", "Mention", "Email"],
  crm: ["Private note", "Coaching note", "Task", "Reminder", "Survey"],
  queue: ["Queue", "Picked from queue", "Queue change"],
};

/** Keep only the chosen kinds of action, matching on the Action column the activity sheet already writes. */
function filterActivity(rows: Cell[][], kinds: string[]): Cell[][] {
  if (!kinds.length || rows.length < 2) return rows;
  const i = rows[0].findIndex((h) => String(h ?? "") === "Action");
  if (i < 0) return rows;
  const want = kinds.flatMap((k) => ACTIVITY_KIND[k] ?? [k]).map((x) => x.toLowerCase());
  return [rows[0], ...rows.slice(1).filter((r) => {
    const a = String(r[i] ?? "").toLowerCase();
    return want.some((w) => a === w || a.includes(w));
  })];
}

async function partRows(part: TemplateId, projectId: string, s: DownloadSpec, d: Downloader, scope: ResolvedScope | null, limit: number): Promise<Cell[][]> {
  const f = ticketFiltersOf(s, d, scope);
  switch (part) {
    case "tickets": return ticketRows(projectId, d.userId, f, { limit, columns: s.columns, includeWorkflow: s.includeWorkflow });
    case "messages": return messageRows(projectId, s, limit, scope);
    case "activity": {
      // Ticket activity is per-person by design: without export_all it holds only this person's own work.
      const ids = d.everyone ? await brandUserIds(projectId) : d.onlyIds?.length ? d.onlyIds : [d.userId];
      const rows = await agentWorkRows(projectId, ids, { from: s.from ?? undefined, to: s.to ?? undefined, fromTime: s.fromTime ?? undefined, toTime: s.toTime ?? undefined }, limit)
        .catch(() => [WORK_HEADER] as Cell[][]);
      return filterActivity(rows, s.actionType);
    }
    case "mentions": return mentionRows(projectId, s, limit, scope);
    case "bookmarks": return bookmarkRows(projectId, d.userId, s, limit);
    case "tasks": return taskRows(projectId, s, limit);
    case "csat": return csatRows(projectId, s, limit, scope);
    case "posts": return postRows(projectId, s, limit, scope);
    default: return [["Nothing to download"]];
  }
}

async function brandUserIds(projectId: string): Promise<string[]> {
  const { query } = await import("@/lib/db");
  const rows = await query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.id = (SELECT owner_id FROM projects WHERE id=$1)
        OR EXISTS (SELECT 1 FROM cx_members m WHERE m.project_id=$1 AND m.user_id=u.id)`, [projectId]);
  return rows.map((r) => r.id);
}

export type DownloadResult = {
  sheets: Sheet[];
  /** Data rows in the file (header excluded), across every sheet. */
  rows: number;
  /** How many matched the filters, where that can be counted exactly. */
  total: number | null;
  truncated: boolean;
  filename: string;
  about: [string, string][];
};

/**
 * Run a download: resolve the scope, build every sheet, and write the "About this file" sheet that records the
 * filters behind it.
 *
 * Nothing here trusts the caller's idea of what they may see — `Downloader.everyone` and `baseFilters` come from the
 * route's permission check, and every ticket-shaped query runs through `listTickets`, which applies them again.
 */
export async function runDownload(projectId: string, s: DownloadSpec, d: Downloader): Promise<DownloadResult> {
  const t = templateById(s.template);
  const value = decodeScope(s.scope);
  let scope: ResolvedScope | null = null;
  let scopeName: string | null = null;
  if (s.scope && !isEmptyScope(value)) {
    const opts = await scopeOptions(projectId).catch(() => null);
    scope = await resolveScope(projectId, value, opts ?? undefined).catch(() => null);
    if (opts) {
      const named = [
        ...value.clusters.map((id) => opts.clusters.find((c) => c.id === id)?.name),
        ...value.topics.map((id) => opts.topics.find((c) => c.id === id)?.name),
        ...value.profiles.map((id) => opts.profiles.find((c) => c.id === id)?.name),
      ].filter(Boolean) as string[];
      if (named.length) scopeName = named.slice(0, 8).join(", ") + (named.length > 8 ? ` and ${named.length - 8} more` : "");
    }
  }

  const parts = t.parts ?? [t.id];
  // An archive splits its row budget across its three sheets, so "20,000 rows" means the file, not each sheet.
  const per = Math.max(500, Math.floor(s.limit / parts.length));
  const built: Sheet[] = [];
  let rows = 0;
  for (const part of parts) {
    const r = await partRows(part, projectId, s, d, scope, parts.length > 1 ? per : s.limit);
    rows += Math.max(0, r.length - 1);
    const label = templateById(part).label;
    if (parts.length === 1 && s.separator !== "none") {
      const split = splitRows(r, SEPARATOR_COLUMN[s.separator]);
      if (split.length) { built.push(...split); continue; }
    }
    built.push({ name: sheetName(label.slice(0, 31)), rows: r });
  }

  let total: number | null = null;
  if (parts.length === 1 && s.template === "tickets") {
    total = await countTickets(projectId, d.userId, ticketFiltersOf(s, d, scope)).then((c) => (c.exact ? c.total : null)).catch(() => null);
  }
  // With an exact count we know; otherwise a sheet that came back full is the only honest signal that rows were cut.
  const cap = parts.length > 1 ? per : s.limit;
  const truncated = total !== null ? rows < total : built.some((b) => b.rows.length - 1 >= cap);

  const about: [string, string][] = [
    ["What this file holds", `${t.label} — ${t.row}`],
    ["Downloaded (IST)", exportDateTime(new Date())],
    ["Brand", d.brandName],
    ["Downloaded by", d.userName],
    ["Rows in this file", String(rows)],
    ...(total !== null ? ([["Rows matching the filters", String(total)]] as [string, string][]) : []),
    ["Complete", truncated
      ? `No — cut at ${rows} rows. Narrow the dates or filters, or download in parts.`
      : "Yes, every row matching the filters is here."],
    ["Who the rows cover", d.everyone ? "Everyone in the brand" : d.scopeLabel ?? "Only the person who downloaded it"],
    ...describeSpec(s, { scope: scopeName }),
  ];

  const stamp = exportDate();
  const base = `${t.id}-${stamp}${truncated ? `-first-${rows}` : ""}`;
  return { sheets: [...built, { name: "About this file", rows: about.map(([k, v]) => [k, v]) }], rows, total, truncated, filename: base, about };
}
