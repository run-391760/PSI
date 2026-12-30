/**
 * Pure helpers for the brand's "Connect with X" authorization: the scopes to ask for, the state's provider
 * encoding, and X's refusals turned into something a person can act on. No database, network or Next.js here,
 * so every branch is testable.
 */

/**
 * What the platform asks the account's permission for. X grants scopes at authorization time, so a token
 * issued before a scope was added never gains it — the account has to authorize again.
 *
 * Required, because without any one of them the connection cannot do its job:
 * - tweet.read / users.read: read posts and tell which account authorized.
 * - tweet.write: reply and post as the account.
 */
export const X_REQUIRED_SCOPES = ["tweet.read", "tweet.write", "users.read"] as const;

/**
 * Asked for, but not worth refusing the whole connection over: each one's absence costs a single action,
 * and X withholds them on some apps and plans.
 * - like.write: like a post from a ticket.
 * - media.write: attach an image to a published post (X API v2 media upload).
 */
export const X_OPTIONAL_SCOPES = ["like.write", "media.write"] as const;

/** The one scope whose absence silently breaks everything else later. */
export const OFFLINE_SCOPE = "offline.access";

/** Everything the authorization asks for, in the order X is asked. */
export const X_SCOPES = [...X_REQUIRED_SCOPES, ...X_OPTIONAL_SCOPES, OFFLINE_SCOPE] as const;
export const xScopeString = () => X_SCOPES.join(" ");

/** oauth_states.provider for a brand's X authorization, kept apart from Google's own entries. */
export const X_STATE_PREFIX = "cx-x:";
export const xStateProvider = (projectId: string) => `${X_STATE_PREFIX}${projectId}`;
export function parseXState(provider: string | null | undefined): { projectId: string } | null {
  if (typeof provider !== "string" || !provider.startsWith(X_STATE_PREFIX)) return null;
  const projectId = provider.slice(X_STATE_PREFIX.length);
  return projectId ? { projectId } : null;
}

/** Scopes X actually granted, as a set (X returns them space-separated, in its own order). */
export const grantedScopes = (scope: string | null | undefined) => new Set(String(scope ?? "").split(/\s+/).filter(Boolean));

/** Scopes we asked for that X did not grant, in the order we asked. */
export const missingScopes = (scope: string | null | undefined) => {
  const got = grantedScopes(scope);
  return X_SCOPES.filter((s) => !got.has(s));
};

/** The ones whose absence means the connection cannot work at all, so the authorization is refused. */
export const missingRequiredScopes = (scope: string | null | undefined) => {
  const got = grantedScopes(scope);
  return X_REQUIRED_SCOPES.filter((s) => !got.has(s));
};

/**
 * What a connection cannot do, because X withheld an optional scope. Said plainly and with what still
 * works, so a missing permission reads as one lost action rather than a broken connection.
 */
const OPTIONAL_LIMIT: Record<(typeof X_OPTIONAL_SCOPES)[number], string> = {
  "like.write": "X did not grant like.write, so liking a post from a ticket will be refused. Replying is unaffected.",
  "media.write":
    "X did not grant media.write, so a post published to X cannot carry an image or video. Replying and liking from a ticket are unaffected.",
};
export const xScopeLimits = (scope: string | null | undefined): string[] => {
  const got = grantedScopes(scope);
  return X_OPTIONAL_SCOPES.filter((s) => !got.has(s)).map((s) => OPTIONAL_LIMIT[s]);
};

/**
 * Why an authorization was refused, naming what to change. X's own app screen says OAuth 1.0a permissions
 * do not apply to apps created from December 2026, so pointing only at the Read-and-write radio misleads.
 */
export const xScopeRefusal = (missing: readonly string[]) =>
  `X did not grant ${missing.join(", ")}. These are OAuth 2.0 scopes, granted when the account presses Authorize app — ` +
  `if the app's "User authentication settings" changed after an earlier attempt, connect again. On an older app that still ` +
  `offers OAuth 1.0a permissions, set App permissions to Read and write first.`;

type TokenError = { error?: string; error_description?: string; errors?: { message?: string }[]; title?: string; detail?: string };

/**
 * X's token-endpoint refusals, named in terms of what to change. X's own bodies are terse ("invalid_request")
 * or absent, and its 401 for a wrong client is indistinguishable from a wrong redirect URI unless you say so.
 * `redirect` is the redirect URI we sent, which the app's own settings must list character for character.
 */
export function xAuthProblem(data: TokenError, redirect = ""): string {
  const raw = String(data.error_description ?? data.detail ?? data.errors?.[0]?.message ?? data.title ?? "").trim().replace(/\.+$/, "");
  const detail = raw ? ` X says: ${raw}.` : "";
  switch (data.error) {
    case "invalid_client":
      return `X did not accept the app's credentials. Check X_CLIENT_ID and X_CLIENT_SECRET — these are the OAuth 2.0 Client ID and Client Secret from the app's "User authentication settings", not the API Key and Secret.${detail}`;
    case "unauthorized_client":
      return `X refused this app's authorization. In the app's "User authentication settings", set Type of App to a confidential client (Web App, Automated App or Bot) and save, then connect again.${detail}`;
    case "invalid_grant":
      return `X refused the authorization code. It is single-use and expires within seconds, so start from "Connect with X" again rather than re-opening the link.${detail}`;
    case "invalid_request":
      return `X rejected the request${redirect ? `. Check that ${redirect} is listed exactly, character for character, as a Callback URI in the app's "User authentication settings"` : ""}.${detail}`;
    case "access_denied":
      return `The X account did not grant access. Connect again and press Authorize app.${detail}`;
    default:
      return `X refused the sign-in${data.error ? ` (${data.error})` : ""}.${detail || " Check the app's User authentication settings in the X developer portal."}`;
  }
}

/** Why a stored connection stopped working, told apart by X's error, for the connection's own banner. */
export function xRefreshProblem(data: TokenError): string {
  if (data.error === "invalid_grant")
    return "X no longer accepts this connection: the account revoked the app, or the stored refresh token was already spent. Connect with X again.";
  if (data.error === "invalid_client")
    return "X did not accept the app's credentials while renewing access. Check X_CLIENT_ID and X_CLIENT_SECRET on the server, then connect again.";
  return xAuthProblem(data);
}
