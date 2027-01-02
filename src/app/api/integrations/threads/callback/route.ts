import { NextResponse } from "next/server";

/**
 * Threads "Redirect callback URL": https://<host>/api/integrations/threads/callback
 *
 * Meta requires the app to name one before the Threads use case can be saved, but Threads publishing here
 * uses an access token entered in Publishing rather than a sign-in flow, so nothing sends anyone to this
 * address today. It answers plainly instead of 404ing, so that a person who somehow arrives is not left at an
 * error page, and so the URL Meta holds is a real one. When a Connect with Threads flow is built, it lands here.
 */
export function GET() {
  return NextResponse.json(
    { error: "Threads sign-in isn't enabled. Add the Threads account's access token in Publishing → Channels instead." },
    { status: 404 },
  );
}
