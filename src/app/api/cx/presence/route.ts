import { NextResponse, type NextRequest } from "next/server";
import { currentUser, rateLimit } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { heartbeat, myStatus, pickStatus } from "@/lib/cx/admin/presence";
import { AppError } from "@/lib/domain";

export const dynamic = "force-dynamic";

/** Agent presence for the profile menu: GET ?brand= → my status; POST {active} heartbeat; PUT {brand, choice} pick a status. */
async function brandFor(userId: string, brand: string | null) {
  const { brand: b } = await cxContext(userId, brand ? { brand } : {});
  if (!b) throw new AppError("No brand.", 404);
  return b.id;
}
const fail = (e: unknown) => NextResponse.json({ error: e instanceof AppError ? e.message : "Something went wrong." }, { status: e instanceof AppError ? e.status : 500 });

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  try {
    return NextResponse.json(await myStatus(await brandFor(user.id, req.nextUrl.searchParams.get("brand")), user.id));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  try {
    // Each open tab beats once a minute. Six a minute turned ordinary use (a few tabs, a reload, a second brand)
    // into HTTP 429; the beats were lost and the presence sweep then marked a working agent Offline (BUG-009).
    await rateLimit(`presence:${user.id}`, 60, 60);
    const body = (await req.json().catch(() => ({}))) as { active?: unknown };
    await heartbeat(user.id, user.name || user.email, body.active === true);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { brand?: string; choice?: string };
    const brand = await brandFor(user.id, typeof body.brand === "string" ? body.brand : null);
    if (typeof body.choice !== "string" || !body.choice) throw new AppError("Pick a status.");
    await pickStatus(brand, user.id, user.name || user.email, body.choice);
    return NextResponse.json(await myStatus(brand, user.id));
  } catch (e) {
    return fail(e);
  }
}
