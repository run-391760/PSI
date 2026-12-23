import { NextResponse } from "next/server";
import { AppError } from "@/lib/domain";
import { agentWorkRows } from "@/lib/cx/inbox/agent-work";
import { brandUser } from "@/lib/cx/inbox/guard";
import { inboxListParams } from "@/lib/cx/inbox/list-filters";
import { buildXlsx, toCsv } from "@/lib/cx/inbox/xlsx";

export const dynamic = "force-dynamic";

/**
 * The work the picked people did (?assignee=id,id), Excel or CSV: one row per reply, note or ticket action in the
 * page's dates (when it was done), with the ticket and the customer's message. Agents may download only their own.
 */
export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const brand = sp.get("brand") ?? "";
    const { user, project } = await brandUser(brand, { write: false });
    const g = (k: string) => sp.get(k) ?? undefined;
    const ids = [...new Set((g("assignee") ?? "").split(",").filter((x) => x && x !== "none"))].slice(0, 50);
    if (!ids.length) throw new AppError("Pick one or more people under Assignee first.", 400);
    if (["agent", "viewer"].includes(project.role) && ids.some((id) => id !== user.id)) throw new AppError("You can download only your own work.", 403);
    const { from, to, fromTime, toTime } = inboxListParams(g, g("view") === "queued").filters;
    const rows = await agentWorkRows(brand, ids, { from, to, fromTime, toTime });
    const name = `work-${from ?? "all"}${to && to !== from ? `_${to}` : ""}`;
    if (sp.get("format") === "csv")
      return new Response(toCsv(rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` } });
    return new Response(new Uint8Array(buildXlsx([{ name: "Agent work", rows }])), {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}.xlsx"` },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Export failed" }, { status: e instanceof AppError ? e.status : 500 });
  }
}
