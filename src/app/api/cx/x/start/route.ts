import { NextResponse, type NextRequest } from "next/server";
import { currentUser, rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { assertIpAllowed } from "@/lib/cx/admin/ip";
import { requirePermission } from "@/lib/cx/admin/roles";
import { startXConnect } from "@/lib/cx/x/connect";
import { brandUser } from "@/lib/cx/inbox/guard";
import { appOrigin } from "@/lib/google/signin";

export const dynamic = "force-dynamic";

/** Begin "Connect with X" for a brand: ?brand=<id> (Settings: channels permission). */
export async function GET(request: NextRequest) {
  // Behind the proxy request.url is the container's own address (0.0.0.0:3200); send people to the public one.
  const origin = appOrigin(request.nextUrl.origin);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const brand = request.nextUrl.searchParams.get("brand") ?? "";
  const back = new URL(`/cx/settings/channels?brand=${encodeURIComponent(brand)}`, origin);
  try {
    await brandUser(brand);
    await requirePermission(brand, user.id, "page:settings.channels", "change channels");
    await assertIpAllowed(brand, user.id);
    await rateLimit(`x-brand:${user.id}`, 10, 600);
    return NextResponse.redirect(await startXConnect(user.id, brand, `${back.pathname}${back.search}`, request.nextUrl.origin));
  } catch (e) {
    back.searchParams.set("x_error", e instanceof AppError ? e.message : "Could not start the X sign-in.");
    return NextResponse.redirect(back);
  }
}
