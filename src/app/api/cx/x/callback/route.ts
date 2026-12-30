import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { appOrigin } from "@/lib/google/signin";
import { finishXConnect, xStateOf } from "@/lib/cx/x/connect";

export const dynamic = "force-dynamic";

/**
 * X redirects here after the account authorizes (this exact URL must be a Callback URI in the app's
 * "User authentication settings"). Always lands back on Omni-Channel Setup, with the reason on failure.
 */
export async function GET(request: NextRequest) {
  // Behind the proxy request.url is the container's own address (0.0.0.0:3200); send people to the public one.
  const origin = appOrigin(request.nextUrl.origin);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const sp = request.nextUrl.searchParams;
  const code = sp.get("code");
  const state = sp.get("state");
  const target = state ? await xStateOf(state) : null;
  const to = `/cx/settings/channels${target ? `?brand=${encodeURIComponent(target.projectId)}` : ""}`;
  const fail = (message: string) => {
    const url = new URL(to, origin);
    url.searchParams.set("x_error", message);
    return NextResponse.redirect(url);
  };
  const error = sp.get("error");
  if (error) return fail(error === "access_denied" ? "The X account did not grant access. Connect again and press Authorize app." : `X sign-in failed: ${error}.`);
  if (!code || !state) return fail("X returned no authorization code.");
  if (!target) return fail("That X sign-in link is no longer valid. Start again from Connect with X.");
  try {
    const url = new URL(await finishXConnect(user.id, code, state, request.nextUrl.origin), origin);
    url.searchParams.set("x", "connected");
    return NextResponse.redirect(url);
  } catch (e) {
    return fail(e instanceof AppError ? e.message : "X sign-in failed.");
  }
}
