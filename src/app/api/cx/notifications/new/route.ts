import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** The signed-in user's unread review notifications since `since` (ISO), for the live pop-up. */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const raw = new URL(req.url).searchParams.get("since") ?? "";
    const since = Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString() : new Date(Date.now() - 60_000).toISOString();
    const { newNotifications } = await import("@/lib/cx/inbox/reviews");
    const items = (await newNotifications(user.id, since)).map((n) => ({ ...n, created_at: new Date(n.created_at).toISOString() }));
    return NextResponse.json({ items, now: new Date().toISOString() });
  } catch {
    return NextResponse.json({ items: [] }, { status: 401 });
  }
}
