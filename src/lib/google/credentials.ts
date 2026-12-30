/**
 * The server's Google OAuth client, and what Google's token endpoint means when it refuses one.
 *
 * Pure: no database, no network, no Next.js. Both token exchanges (Search Console / Analytics, and a brand's
 * "Connect with Google") and Sign in with Google read the client through here, so one stray character in the
 * deployment's environment cannot break one of them and not the others.
 */

type Env = Record<string, string | undefined>;

/**
 * An environment value as the operator meant it (pure).
 *
 * `docker --env-file` and most process managers keep everything after the `=` verbatim: a value pasted with
 * surrounding quotes, a trailing space or a Windows line ending reaches the app with those characters still in
 * it, and Google then answers "The provided client secret is invalid" for a secret that is otherwise correct.
 * Only a matching pair of surrounding quotes is removed — a real client id or secret contains neither quotes nor
 * whitespace, so nothing valid is changed.
 */
export function cleanEnvValue(raw: string | undefined | null): string {
  let v = String(raw ?? "").replace(/[\r\n]+/g, "").trim();
  while (v.length > 1 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1).trim();
  return v;
}

/**
 * A value that is its own first half twice over — "abcabc" — i.e. pasted twice (pure).
 *
 * The console shows a secret as `****OByt`, so a doubled value still ends in the right four characters and still
 * looks right to the eye; only its length gives it away. Google then refuses it as an invalid secret. This is
 * reported, never repaired: a credential is not something to guess at on the server's behalf.
 */
export const isDoubled = (v: string) => v.length >= 8 && v.length % 2 === 0 && v.slice(0, v.length / 2) === v.slice(v.length / 2);

/** The OAuth client this server signs in with (id and secret, cleaned). */
export const googleClient = (env: Env = process.env) => ({
  id: cleanEnvValue(env.GOOGLE_CLIENT_ID),
  secret: cleanEnvValue(env.GOOGLE_CLIENT_SECRET),
});

type TokenError = { error?: string; error_description?: string };

/**
 * What a refused token exchange means, in words an administrator can act on (pure).
 *
 * Google's own text is kept, because it is often the precise fact ("The provided client secret is invalid"), but
 * on its own it reads as though the person signing in did something wrong. These are server-side settings, so the
 * message says which, and what to do about it.
 */
export function googleAuthProblem(data: TokenError, redirect = ""): string {
  const code = String(data.error ?? "");
  // Google's descriptions sometimes end in a full stop and sometimes do not; one is enough.
  const said = String(data.error_description ?? "").trim().replace(/\.+$/, "");
  const quoted = said ? `Google said: ${said}.` : "";
  if (code === "invalid_client" || /client secret|client_id|client is unauthorized/i.test(said))
    return `This server's Google sign-in details were refused. ${quoted} GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be the id and the secret of the same Google Cloud "Web application" OAuth client, and the secret must be the current one — a rotated or deleted secret stops working, and a value pasted with quotes or a line break around it is not the secret. Fix them on the server and connect again.`;
  if (code === "redirect_uri_mismatch" || /redirect.?uri/i.test(said))
    return `Google does not recognise this server's callback address. ${quoted}${redirect ? ` Add ${redirect} to the OAuth client's authorised redirect URIs (exactly, including https and no trailing slash), then connect again.` : ""}`;
  if (code === "invalid_grant")
    return `The Google sign-in could not be completed. ${quoted} The one-time code had already been used or had expired — start "Connect with Google" again and finish it in one go.`;
  if (code === "unauthorized_client" || code === "access_denied")
    return `Google refused this sign-in. ${quoted} Check that the Google account is allowed to use this app (OAuth consent screen → test users, if the app is still in testing).`;
  return said ? `Google did not accept the sign-in: ${said}.` : `Google did not accept the sign-in (${code || "unknown error"}).`;
}

/**
 * What is visibly wrong with the server's OAuth client, without ever printing the secret (pure).
 *
 * Google's refusal says the secret is invalid but not why, and the two usual causes are invisible from the Google
 * Cloud console: the value in the environment is not the one you think (it was rotated, or truncated when pasted),
 * or it carries quotes, spaces or a line ending that came along with the paste. These notes are shown to an
 * administrator beside the failure, so the obvious cases are ruled out before anyone goes hunting.
 */
export function googleClientNotes(env: Env = process.env): string[] {
  const notes: string[] = [];
  const check = (name: "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET") => {
    const raw = env[name];
    const clean = cleanEnvValue(raw);
    if (!clean) return notes.push(`${name} is not set on the server.`), clean;
    if (raw !== clean) notes.push(`${name} has quotes, spaces or a line break around it in the server's environment. They are ignored here, but remove them — most things that read this file do not.`);
    if (isDoubled(clean)) notes.push(`${name} is the same ${clean.length / 2} characters twice over: it was pasted twice. It ends in the right characters and looks correct, but Google refuses it. Set it to a single copy.`);
    return clean;
  };
  const id = check("GOOGLE_CLIENT_ID");
  const secret = check("GOOGLE_CLIENT_SECRET");
  if (id && !id.endsWith(".apps.googleusercontent.com"))
    notes.push("GOOGLE_CLIENT_ID does not end in .apps.googleusercontent.com, so it is probably not a Google OAuth client id.");
  // The last four characters are what the Google Cloud console itself shows for a secret it will no longer reveal
  // ("****OByt"), so printing them here — and nothing more — is what makes the two comparable at a glance.
  if (secret)
    notes.push(
      `GOOGLE_CLIENT_SECRET is set: ${secret.length} characters, ending ****${secret.slice(-4)}${secret.startsWith("GOCSPX-") ? "" : ", and not beginning GOCSPX- as secrets created since 2021 do"}. ` +
        "Compare those four characters with the secret shown on the OAuth client in the Google Cloud console — if they differ, this is a different client's secret. Google will not show a secret again, so if it is lost, add a new one there and put that here.",
    );
  return notes;
}
