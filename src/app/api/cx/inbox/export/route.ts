import { NextResponse } from "next/server";
import { AppError } from "@/lib/domain";
import { brandUser } from "@/lib/cx/inbox/guard";
import { buildXlsx, toCsv } from "@/lib/cx/inbox/xlsx";
import { exportTicketRows } from "@/lib/cx/inbox/workspace";
import { can, requireAll } from "@/lib/cx/admin/roles";
import { inboxListParams, queueWho, scopedListFilters, withoutFilters } from "@/lib/cx/inbox/list-filters";
import { countTickets } from "@/lib/cx/inbox/store";
import { exportDate, exportDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Rows one download may hold. Above this the file is cut, and says so. */
const DEFAULT_LIMIT = 5000;
const MAX_LIMIT = 20_000;

/** Ticket export (Excel or CSV): the selected ids, or every ticket matching the page's view and filters (agent, dates, queue). */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const sp = url.searchParams;
    const brand = sp.get("brand") ?? "";
    const { user, project } = await brandUser(brand, { write: false });
    await requireAll(brand, user.id, [{ perm: "export", what: "export tickets" }]);
    const ids = sp.get("ids")?.split(",").filter(Boolean).slice(0, MAX_LIMIT);
    const raw = (k: string) => sp.get(k) ?? undefined;
    const g = (await can(brand, user.id, "filters")) ? raw : withoutFilters(raw);
    // The same tickets as on screen: the page's filters, default dates and queue scope (an agent's own queue).
    const queue = g("view") === "queued";
    const p = inboxListParams(g, queue);
    const canManageQueue = queue ? await can(brand, user.id, "manage_queue").catch(() => false) : false;
    const f = scopedListFilters(p, { queue, who: queueWho(g, queue, canManageQueue), isAgent: project.role === "agent", userId: user.id });
    // Downloading other people's tickets is its own right: without it a download holds only this person's own work,
    // so an agent cannot take the whole brand's ticket history off the platform (AG-010).
    const everyone = await can(brand, user.id, "export_all").catch(() => false);
    const scoped = everyone ? f : { ...f, assignee: user.id };
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(sp.get("limit")) || DEFAULT_LIMIT));
    // Listening mentions only (no ticket types picked): the list has no tickets, so neither does the file.
    const only = ids ?? (p.anyTickets ? undefined : []);
    const rows = await exportTicketRows(brand, user.id, scoped, only, limit);
    const count = only ? { total: only.length, exact: true } : await countTickets(brand, user.id, scoped).catch(() => ({ total: rows.length - 1, exact: false }));
    const cut = rows.length - 1 < count.total;
    const stamp = exportDate();
    const base = cut ? `tickets-${stamp}-first-${rows.length - 1}-of-${count.total}` : `tickets-${stamp}`;
    // The download says what it holds, so a cut file is never mistaken for the whole inbox (TQ-008, AG-001).
    const info = {
      "X-Export-Rows": String(rows.length - 1),
      "X-Export-Total": String(count.total),
      "X-Export-Truncated": cut ? "1" : "0",
    };
    if (sp.get("format") === "csv")
      return new Response(toCsv(rows), { headers: { ...info, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${base}.csv"` } });
    const notes: (string | number)[][] = [
      ["What this file holds", ""],
      ["Downloaded (IST)", exportDateTime(new Date())],
      ["Brand", project.name ?? brand],
      ["Downloaded by", user.name || user.email],
      ["Tickets in this file", rows.length - 1],
      [count.exact ? "Tickets matching the filters" : "Tickets matching the filters (at least)", count.total],
      ["Complete", cut ? `No — cut at ${rows.length - 1} rows. Narrow the dates or filters, or download in parts.` : "Yes"],
      ["Scope", everyone ? "Every ticket matching the page's filters" : "Only tickets assigned to the person who downloaded it"],
    ];
    return new Response(new Uint8Array(buildXlsx([{ name: "Tickets", rows }, { name: "About this file", rows: notes }])), {
      headers: { ...info, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${base}.xlsx"` },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Export failed" }, { status: e instanceof AppError ? e.status : 500 });
  }
}
