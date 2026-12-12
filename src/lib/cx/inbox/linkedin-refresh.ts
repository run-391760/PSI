import { setAppCredential } from "@/lib/integrations/app-credentials";

/**
 * Keeping LinkedIn alive without a person in the loop.
 *
 * A LinkedIn access token lasts two months, so an installation that only ever pastes one goes quiet
 * roughly sixty days later — and goes quiet silently, which is the dangerous part for a listening tool:
 * nobody notices a channel that has stopped until a mention everyone needed is missing from it.
 *
 * The refresh token lasts a year, so one OAuth sign-in can cover that year. The exchange runs when a
 * call is refused, not on a timer, because LinkedIn is the only authority on whether a token is still
 * good and a 401 is it saying so.
 */

const OAUTH = "https://www.linkedin.com/oauth/v2/accessToken";
/** Who to record as having changed the key, in place of a person. */
const ACTOR = "system:linkedin-refresh";

export const linkedinRefreshable = () =>
  !!(process.env.LINKEDIN_CLIENT_ID?.trim() && process.env.LINKEDIN_CLIENT_SECRET?.trim() && process.env.LINKEDIN_REFRESH_TOKEN?.trim());

/** Only one exchange at a time: several channels failing together must not each spend the refresh token. */
let inFlight: Promise<string | null> | null = null;

async function exchange(): Promise<string | null> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: process.env.LINKEDIN_REFRESH_TOKEN!.trim(),
    client_id: process.env.LINKEDIN_CLIENT_ID!.trim(),
    client_secret: process.env.LINKEDIN_CLIENT_SECRET!.trim(),
  });
  const r = await fetch(OAUTH, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok || typeof d.access_token !== "string") {
    // A refusal here usually means the refresh token has itself expired (a year) or been revoked:
    // say which, because the fix is a fresh OAuth sign-in rather than anything in the app.
    const why = typeof d.error_description === "string" ? d.error_description : `HTTP ${r.status}`;
    console.warn(`[linkedin] Could not refresh the access token (${why}). Sign in again to issue a new refresh token.`);
    return null;
  }
  await setAppCredential("LINKEDIN_ACCESS_TOKEN", d.access_token, ACTOR);
  // LinkedIn may hand back a new refresh token; losing it would strand the next refresh.
  if (typeof d.refresh_token === "string" && d.refresh_token !== process.env.LINKEDIN_REFRESH_TOKEN)
    await setAppCredential("LINKEDIN_REFRESH_TOKEN", d.refresh_token, ACTOR);
  console.warn("[linkedin] Access token refreshed.");
  return d.access_token;
}

/** A fresh access token, or null when refreshing is not configured or LinkedIn refused. */
export async function refreshLinkedInToken(): Promise<string | null> {
  if (!linkedinRefreshable()) return null;
  inFlight ??= exchange().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
