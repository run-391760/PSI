import { NextResponse, type NextRequest } from "next/server";
import { ACTIVITY_CATEGORIES, activityUsers, listActivity } from "@/lib/cx/admin/activity";
import { activityApi, activityRange } from "@/lib/cx/admin/activity-access";
import { AppError } from "@/lib/domain";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};

/** Tool activity as CSV for the chosen period and filters, scoped as the page is (brand-wide, or a lead's own groups). Up to 20,000 rows. */
export async function GET(req: NextRequest) {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  try {
    const { brand, whole, people } = await activityApi(sp.brand ?? "");
    const r = activityRange(sp);
    const users = await activityUsers(brand.id, people);
    const names = whole ? null : users.map((u) => u.name);
    const user = users.find((u) => u.id === sp.user);
    const category = ACTIVITY_CATEGORIES.some((c) => c.id === sp.category) ? sp.category : null;
    const all = [];
    for (let offset = 0; offset < 20_000; offset += 500) {
      const { rows, more } = await listActivity(brand.id, { from: r.from, to: r.to, category, user: user?.id ?? null, userName: user?.name ?? null, q: sp.q || null, limit: 500, offset, people, peopleNames: names });
      all.push(...rows);
      if (!more) break;
    }
    const lines = [["Time (IST)", "Who", "Area", "Action", "On", "Details"].join(",")];
    for (const a of all)
      lines.push([new Date(a.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }), a.who, ACTIVITY_CATEGORIES.find((c) => c.id === a.category)?.label ?? a.category, a.label, a.target, a.detail].map(cell).join(","));
    return new NextResponse(`﻿${lines.join("\r\n")}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="tool-activity-${r.from}-to-${r.to}.csv"` } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof AppError ? e.message : "Export failed." }, { status: e instanceof AppError ? e.status : 500 });
  }
}
