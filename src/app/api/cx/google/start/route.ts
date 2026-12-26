import { NextResponse, type NextRequest } from "next/server";
import { currentUser, rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { assertIpAllowed } from "@/lib/cx/admin/ip";
import { requirePermission } from "@/lib/cx/admin/roles";
import { startBrandGoogle } from "@/lib/cx/google/connect";
import { isPurpose } from "@/lib/cx/google/model";
import { brandUser } from "@/lib/cx/inbox/guard";
import { appOrigin } from "@/lib/google/signin";

export const dynamic = "force-dynamic";

/** Begin "Connect with Google" for a brand: ?brand=<id>&purpose=youtube|gbp (Settings: channels permission). */
export async function GET(request: NextRequest) {
  // Behind the proxy request.url is the container's own address (0.0.0.0:3200); send people to the public one.
  const origin = appOrigin(request.nextUrl.origin);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const sp = request.nextUrl.searchParams;
  const brand = sp.get("brand") ?? "";
  const purpose = sp.get("purpose");
  const back = new URL(`/cx/settings/channels?brand=${encodeURIComponent(brand)}`, origin);
  try {
    if (!isPurpose(purpose)) throw new AppError("Unknown Google connection.", 400);
    await brandUser(brand);
    await requirePermission(brand, user.id, "page:settings.channels", "change channels");
    await assertIpAllowed(brand, user.id);
    await rateLimit(`google-brand:${user.id}`, 10, 600);
    return NextResponse.redirect(await startBrandGoogle(user.id, brand, purpose, `${back.pathname}${back.search}`, request.nextUrl.origin));
  } catch (e) {
    back.searchParams.set("google_error", e instanceof AppError ? e.message : "Could not start Google sign-in.");
    return NextResponse.redirect(back);
  }
}
