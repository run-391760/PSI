import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { finishGoogleAuth } from "@/lib/google/oauth";
import { appOrigin } from "@/lib/google/signin";
import { brandStateOf, finishBrandGoogle } from "@/lib/cx/google/connect";

export const dynamic = "force-dynamic";

/**
 * Google redirects here after consent (must match the OAuth client's authorized redirect URI). Shared by the
 * user's Search Console / Analytics sign-in and a brand's "Connect with Google" (YouTube channel, Business
 * Profile), told apart by the state.
 */
export async function GET(request: NextRequest) {
  // Behind the proxy request.url is the container's own address (0.0.0.0:3200); send people to the public one.
  const origin = appOrigin(request.nextUrl.origin);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const sp = request.nextUrl.searchParams;
  const fail = (message: string, to = "/settings?tab=integrations") => {
    const url = new URL(to, origin);
    url.searchParams.set("google_error", message);
    return NextResponse.redirect(url);
  };
  const code = sp.get("code");
  const state = sp.get("state");
  const brand = state ? await brandStateOf(state) : null;
  if (brand) {
    const to = `/cx/settings/channels?brand=${encodeURIComponent(brand.projectId)}`;
    if (sp.get("error")) return fail(sp.get("error") === "access_denied" ? "Google access was not granted." : `Google sign-in failed: ${sp.get("error")}`, to);
    if (!code) return fail("Google sign-in returned no authorization code.", to);
    try {
      const url = new URL(await finishBrandGoogle(user.id, code, state!, request.nextUrl.origin), origin);
      url.searchParams.set("google", brand.purpose);
      return NextResponse.redirect(url);
    } catch (e) {
      return fail(e instanceof AppError ? e.message : "Google sign-in failed.", to);
    }
  }
  if (sp.get("error")) return fail(sp.get("error") === "access_denied" ? "Google access was not granted." : `Google sign-in failed: ${sp.get("error")}`);
  if (!code || !state) return fail("Google sign-in returned no authorization code.");
  try {
    const returnTo = await finishGoogleAuth(user.id, code, state, request.nextUrl.origin);
    const url = new URL(returnTo, origin);
    url.searchParams.set("google", "connected");
    return NextResponse.redirect(url);
  } catch (e) {
    return fail(e instanceof AppError ? e.message : "Google sign-in failed.");
  }
}
