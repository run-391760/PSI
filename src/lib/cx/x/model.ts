/**
 * Pure helpers for the brand's "Connect with X" authorization: the scopes to ask for, the state's provider
 * encoding, and X's refusals turned into something a person can act on. No database, network or Next.js here,
 * so every branch is testable.
 */

/**
 * What the platform needs the account's permission for. X grants scopes at authorization time, so a token
 * issued before a scope was added never gains it — the account has to authorize again.
 * - tweet.read / users.read: read posts and tell which account authorized.
 * - tweet.write: reply and post as the account.
 * - like.write: like a post from a ticket.
 * - media.write: attach an image to a post (X API v2 media upload).
 * - offline.access: the refresh token itself. Without it X issues none and access dies after ~2 hours.
 */
export const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "like.write", "media.write", "offline.access"] as const;
export const xScopeString = () => X_SCOPES.join(" ");

/** The one scope whose absence silently breaks everything else later. */
export const OFFLINE_SCOPE = "offline.access";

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
