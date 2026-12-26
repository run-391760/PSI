import { NextResponse } from "next/server";
import { AppError } from "@/lib/domain";
import { brandUser } from "@/lib/cx/inbox/guard";
import { buildXlsx, toCsv } from "@/lib/cx/inbox/xlsx";
import { can, requireAll } from "@/lib/cx/admin/roles";
import { parseSpec } from "@/lib/cx/download/spec";
import { runDownload } from "@/lib/cx/download/run";
import { recordRun } from "@/lib/cx/download/store";
import { templateById } from "@/lib/cx/download/templates";

export const dynamic = "force-dynamic";

/**
 * The download centre's file builder.
 *
 * Everything about what may leave the platform is decided here, not in the form: `export` to download at all, and
 * `export_all` to cover anybody's work but your own (AG-010). Every attempt is recorded, successful or not.
 */
export async function GET(req: Request) {
  const started = Date.now();
  const sp = new URL(req.url).searchParams;
  const brand = sp.get("brand") ?? "";
  let userId = "";
  const spec = parseSpec((k) => sp.get(k) ?? undefined);
  try {
    const { user, project } = await brandUser(brand, { write: false });
    userId = user.id;
    await requireAll(brand, user.id, [{ perm: "export", what: "download data" }]);
    const everyone = await can(brand, user.id, "export_all").catch(() => false);
    const t = templateById(spec.template);
    // A group lead downloads their group's work without needing the brand-wide right (see admin/oversight).
    const { oversightOf, peopleInScope } = await import("@/lib/cx/admin/oversight");
    const o = await oversightOf(brand, user.id, project.role);
    const scope = everyone || o.all ? null : peopleInScope(o);

    const result = await runDownload(brand, spec, {
      userId: user.id,
      userName: user.name || user.email,
      brandName: project.name ?? brand,
      everyone: everyone || o.all,
      onlyIds: scope,
      scopeLabel: scope && o.groups.length ? `You and ${o.groups.map((g) => g.name).join(", ")}` : null,
    });
    await recordRun(brand, user.id, {
      spec, filename: result.filename, rows: result.rows, total: result.total,
      truncated: result.truncated, everyone, ms: Date.now() - started,
    });

    // The file says what it holds, so a cut file is never mistaken for the whole archive (TQ-008, AG-001).
    const info: Record<string, string> = {
      "X-Export-Rows": String(result.rows),
      "X-Export-Total": result.total === null ? "" : String(result.total),
      "X-Export-Truncated": result.truncated ? "1" : "0",
    };
    if (spec.format === "csv") {
      // CSV is one grid: an archive or a tab split cannot be written as one, so those stay Excel.
      const single = result.sheets.length <= 2 && !t.parts;
      const rows = single ? result.sheets[0].rows : null;
      if (!rows) throw new AppError("This template writes more than one sheet, so it needs Excel. Choose Excel, or pick a single-sheet template.", 400);
      return new Response(toCsv(rows), {
        headers: { ...info, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${result.filename}.csv"` },
      });
    }
    return new Response(new Uint8Array(buildXlsx(result.sheets)), {
      headers: {
        ...info,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${result.filename}.xlsx"`,
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Download failed";
    if (userId) {
      await recordRun(brand, userId, {
        spec, filename: "", rows: 0, total: null, truncated: false, everyone: false, ms: Date.now() - started, error: message.slice(0, 300),
      }).catch(() => undefined);
    }
    return NextResponse.json({ error: message }, { status: e instanceof AppError ? e.status : 500 });
  }
}
