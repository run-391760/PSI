import { NextResponse } from "next/server";
import { AppError } from "@/lib/domain";
import { brandUser } from "@/lib/cx/inbox/guard";
import { buildXlsx, toCsv } from "@/lib/cx/inbox/xlsx";
import { exportTicketRows } from "@/lib/cx/inbox/workspace";
import { can, requireAll } from "@/lib/cx/admin/roles";
import { inboxListParams, queueWho, scopedListFilters, withoutFilters } from "@/lib/cx/inbox/list-filters";

export const dynamic = "force-dynamic";

/** Ticket export (Excel or CSV): the selected ids, or every ticket matching the page's view and filters (agent, dates, queue). */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const sp = url.searchParams;
    const brand = sp.get("brand") ?? "";
    const { user, project } = await brandUser(brand, { write: false });
    await requireAll(brand, user.id, [{ perm: "export", what: "export tickets" }]);
    const ids = sp.get("ids")?.split(",").filter(Boolean).slice(0, 5000);
    const raw = (k: string) => sp.get(k) ?? undefined;
    const g = (await can(brand, user.id, "filters")) ? raw : withoutFilters(raw);
    // The same tickets as on screen: the page's filters, default dates and queue scope (an agent's own queue).
    const queue = g("view") === "queued";
    const p = inboxListParams(g, queue);
    const canManageQueue = queue ? await can(brand, user.id, "manage_queue").catch(() => false) : false;
    const f = scopedListFilters(p, { queue, who: queueWho(g, queue, canManageQueue), isAgent: project.role === "agent", userId: user.id });
    // Listening mentions only (no ticket types picked): the list has no tickets, so neither does the file.
    const rows = await exportTicketRows(brand, user.id, f, ids ?? (p.anyTickets ? undefined : []));
    const stamp = new Date().toISOString().slice(0, 10);
    if (sp.get("format") === "csv")
      return new Response(toCsv(rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="tickets-${stamp}.csv"` } });
    return new Response(new Uint8Array(buildXlsx([{ name: "Tickets", rows }])), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="tickets-${stamp}.xlsx"` } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Export failed" }, { status: e instanceof AppError ? e.status : 500 });
  }
}
