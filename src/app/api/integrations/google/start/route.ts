import { NextResponse, type NextRequest } from "next/server";
import { currentUser, rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { localRedirect } from "@/lib/local-redirect";
import { appOrigin } from "@/lib/google/signin";
import { startGoogleAuth } from "@/lib/google/oauth";

export const dynamic = "force-dynamic";

/** Begin Google sign-in for Search Console + Analytics (read-only). */
export async function GET(request: NextRequest) {
  // Behind the proxy request.url is the container's own address (0.0.0.0:3200); send people to the public one.
  const origin = appOrigin(request.nextUrl.origin);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const returnTo = request.nextUrl.searchParams.get("returnTo") || "/settings?tab=integrations";
  try {
    await rateLimit(`google-oauth:${user.id}`, 10, 600);
    return NextResponse.redirect(await startGoogleAuth(user.id, returnTo, request.nextUrl.origin));
  } catch (e) {
    const message = e instanceof AppError ? e.message : "Could not start Google sign-in.";
    const back = new URL(localRedirect(returnTo, "/settings"), origin);
    back.searchParams.set("google_error", message);
    return NextResponse.redirect(back);
  }
}
