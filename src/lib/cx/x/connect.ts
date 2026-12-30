import { createHash, randomBytes, randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { localRedirect } from "@/lib/local-redirect";
import { decryptSecret, encryptSecret } from "@/lib/secrets";
import { cleanEnvValue, isDoubled } from "@/lib/google/credentials";
import { OFFLINE_SCOPE, missingRequiredScopes, parseXState, xAuthProblem, xRefreshProblem, xScopeRefusal, xScopeString, xStateProvider } from "./model";

/**
 * "Connect with X" for a brand (Omni-Channel Setup): the account's holder authorizes once, the refresh token
 * is stored encrypted and access renews itself.
 *
 * Why this exists at all: an X OAuth 2.0 user access token lives about two hours. A token pasted into
 * Publishing → Channels & roles therefore works until mid-morning and then every reply fails with "The
 * profile's token was refused" — which reads as a platform fault and is not one. The pasted token still
 * works and is still honoured (see publishing/data.ts); this is the path that keeps working by itself.
 *
 * X's OAuth 2.0 is PKCE-only, so the code verifier is kept with the state row for the length of the
 * round-trip and is never sent to the browser.
 */
const AUTH_URL = "https://x.com/i/oauth2/authorize";
const TOKEN_URL = "https://api.x.com/2/oauth2/token";
const REVOKE_URL = "https://api.x.com/2/oauth2/revoke";

type Obj = Record<string, any>;
const fallback = (projectId: string) => `/cx/settings/channels?brand=${projectId}`;

/**
 * The app's OAuth 2.0 client. These are the Client ID and Client Secret under "User authentication settings"
 * in the X developer portal — NOT the API Key and Secret from Keys and tokens, which authenticate the app
 * itself (see x-auth.ts) and cannot act for a user.
 */
export const xClient = (env: Record<string, string | undefined> = process.env) => ({
  id: cleanEnvValue(env.X_CLIENT_ID),
  secret: cleanEnvValue(env.X_CLIENT_SECRET),
});

/** Can this server run the authorization at all? The secret is optional: a public client uses PKCE alone. */
export const xOauthConfigured = (env: Record<string, string | undefined> = process.env) => !!xClient(env).id;

export function xRedirectUri(requestOrigin?: string) {
  const origin = (process.env.APP_ORIGIN || requestOrigin || "http://localhost:3200").replace(/\/$/, "");
  return `${origin}/api/cx/x/callback`;
}

/** What we can see of the server's X credentials, for the dialog. Never the values themselves. */
export function xClientNotes(env: Record<string, string | undefined> = process.env): string[] {
  const notes: string[] = [];
  const raw = { id: env.X_CLIENT_ID ?? "", secret: env.X_CLIENT_SECRET ?? "" };
  const { id, secret } = xClient(env);
  if (!id) notes.push("X_CLIENT_ID is not set on the server.");
  if (!secret) notes.push("X_CLIENT_SECRET is not set. A confidential client (Web App, Automated App or Bot) needs it; a public client does not.");
  for (const [name, value, cleaned] of [["X_CLIENT_ID", raw.id, id], ["X_CLIENT_SECRET", raw.secret, secret]] as const) {
    if (!cleaned) continue;
    if (value.trim() !== value || /[\r\n]/.test(value)) notes.push(`${name} has whitespace or a line break around it, which was ignored here but may have been saved into the value.`);
    if (isDoubled(cleaned)) notes.push(`${name} is the same ${cleaned.length / 2} characters twice over: it was pasted twice. Set it to a single copy.`);
  }
  // X Client IDs are base64url-ish and roughly this long; the API Key is 25 characters, which is the mix-up to catch.
  if (id && id.length <= 30) notes.push(`X_CLIENT_ID is only ${id.length} characters. That is the length of an API Key — the OAuth 2.0 Client ID is longer and comes from the app's "User authentication settings".`);
  return notes;
}

function tokenAuthHeaders(): Record<string, string> {
  const { id, secret } = xClient();
  // A confidential client authenticates with HTTP Basic; a public client sends client_id in the body only.
  return secret ? { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` } : {};
}

async function tokenRequest(body: Record<string, string>) {
  const { id, secret } = xClient();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...tokenAuthHeaders() },
    body: new URLSearchParams({ ...(secret ? {} : { client_id: id }), ...body }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string;
    error?: string; error_description?: string; title?: string; detail?: string;
  };
  return { ok: res.ok, data };
}

// ================================================================= authorize

export async function startXConnect(userId: string, projectId: string, returnTo: string, origin?: string) {
  if (!xOauthConfigured()) throw new AppError("X sign-in is not configured. Set X_CLIENT_ID (and X_CLIENT_SECRET for a confidential client) on the server.", 503);
  const state = randomBytes(24).toString("hex");
  // X's OAuth 2.0 requires PKCE. S256 over a 43–128 character verifier.
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  await query("DELETE FROM oauth_states WHERE created_at < now() - interval '1 hour'");
  await query("INSERT INTO oauth_states(state,user_id,provider,return_to,verifier) VALUES($1,$2,$3,$4,$5)", [
    state, userId, xStateProvider(projectId), localRedirect(returnTo, fallback(projectId)), verifier,
  ]);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: xClient().id,
    redirect_uri: xRedirectUri(origin),
    scope: xScopeString(),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${params}`;
}

/** The brand a callback's state belongs to, or null when the state isn't an X authorization. */
export async function xStateOf(state: string) {
  const [row] = await query<{ provider: string }>("SELECT provider FROM oauth_states WHERE state=$1", [state]);
  return parseXState(row?.provider);
}

/** Finish the authorization: store the tokens and the account. Returns the page to go back to. */
export async function finishXConnect(userId: string, code: string, state: string, origin?: string) {
  const [row] = await query<{ user_id: string; provider: string; return_to: string; verifier: string | null }>(
    "DELETE FROM oauth_states WHERE state=$1 AND created_at > now() - interval '15 minutes' RETURNING user_id, provider, return_to, verifier",
    [state],
  );
  const target = parseXState(row?.provider);
  if (!row || !target || row.user_id !== userId) throw new AppError("The X sign-in link expired or was not started from this account. Try again.", 400);
  if (!row.verifier) throw new AppError("The X sign-in lost its security code. Start again from Connect with X.", 400);
  const { projectId } = target;
  const back = localRedirect(row.return_to, fallback(projectId));

  const { ok, data } = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: xRedirectUri(origin), code_verifier: row.verifier });
  if (!ok || !data.access_token) throw new AppError(xAuthProblem(data, xRedirectUri(origin)), 502);
  // Without offline.access X issues no refresh token, and the connection would die in two hours looking fine.
  if (!data.refresh_token)
    throw new AppError(`X granted access but no refresh token, so access would stop in about two hours. Tick ${OFFLINE_SCOPE} in the app's User authentication settings, then connect again.`, 400);
  // Only the scopes without which nothing works refuse the connection; a missing like.write or media.write
  // costs one action and is shown on the connection's own card instead (xScopeLimits).
  const missing = missingRequiredScopes(data.scope);
  if (missing.length) throw new AppError(xScopeRefusal(missing), 400);

  const me = await xApiGet("https://api.x.com/2/users/me?user.fields=profile_image_url,username,name", data.access_token);
  const u = (me.data ?? {}) as Obj;
  if (!u.id) throw new AppError("X accepted the sign-in but would not say which account it was. Connect again.", 502);
  const account = { id: String(u.id), username: String(u.username ?? ""), name: String(u.name ?? u.username ?? "X account"), avatar: String(u.profile_image_url ?? "") };

  await query(
    `INSERT INTO cx_x_links(project_id,account_id,username,account_name,avatar,scopes,refresh_token_enc,access_token_enc,access_expires_at,last_error,connected_by,connected_at,refreshed_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,now() + ($9 * interval '1 second'),NULL,$10,now(),now())
     ON CONFLICT(project_id) DO UPDATE SET account_id=excluded.account_id, username=excluded.username, account_name=excluded.account_name,
       avatar=excluded.avatar, scopes=excluded.scopes, refresh_token_enc=excluded.refresh_token_enc, access_token_enc=excluded.access_token_enc,
       access_expires_at=excluded.access_expires_at, last_error=NULL, connected_by=excluded.connected_by, connected_at=now(), refreshed_at=now()`,
    [projectId, account.id, account.username, account.name, account.avatar, data.scope ?? "", encryptSecret(data.refresh_token), encryptSecret(data.access_token), Math.max(60, (data.expires_in ?? 7200) - 120), userId],
  );
  await upsertXProfile(projectId, account);
  const { track } = await import("@/lib/cx/admin/activity");
  await track(projectId, "x.connect", "X (Twitter)", `@${account.username || account.id}`);
  return back;
}

/**
 * The connected account shows as an X profile in Omni-Channel Setup, which is also how the rest of the
 * platform learns the brand's own handle: ownAccounts() reads config.username, so the account's own posts
 * stop arriving as customer tickets.
 */
async function upsertXProfile(projectId: string, a: { id: string; username: string; name: string; avatar: string }) {
  const [ch] = await query<{ id: string }>("SELECT id FROM cx_channels WHERE project_id=$1 AND kind='x' ORDER BY created_at LIMIT 1", [projectId]);
  const config = { accountId: a.id, username: a.username, label: a.username ? `@${a.username}` : a.id, avatar: a.avatar, via: "x-oauth" };
  const name = (a.name || a.username || "X account").slice(0, 80);
  if (ch) await query("UPDATE cx_channels SET name=$2, config=config || $3::jsonb, status='active', last_error=NULL WHERE id=$1", [ch.id, name, JSON.stringify(config)]);
  else await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'x',$3,$4::jsonb)", [randomUUID(), projectId, name, JSON.stringify(config)]);
}

// ================================================================= read + renew

export type XLink = {
  account_id: string; username: string; account_name: string; avatar: string; scopes: string;
  last_error: string | null; connected_at: string; refreshed_at: string | null; connected_by: string | null;
};
export async function xLink(projectId: string): Promise<XLink | null> {
  const [r] = await query<XLink>(
    "SELECT account_id,username,account_name,avatar,scopes,last_error,connected_at,refreshed_at,connected_by FROM cx_x_links WHERE project_id=$1",
    [projectId],
  );
  return r ? { ...r, connected_at: new Date(r.connected_at).toISOString(), refreshed_at: r.refreshed_at ? new Date(r.refreshed_at).toISOString() : null } : null;
}

/**
 * X rotates the refresh token on every renewal and refuses the old one, so two renewals racing would
 * leave the brand disconnected. One process serves this deployment, so sharing the in-flight renewal is
 * enough — and the loser of the race gets the same fresh token rather than spending a spent one.
 */
const renewing = new Map<string, Promise<string | null>>();

/** A valid access token for the brand's X account, renewed when needed; null when not connected or revoked. */
export async function brandXToken(projectId: string, force = false): Promise<string | null> {
  const [row] = await query<{ refresh_token_enc: string; access_token_enc: string | null; valid: boolean }>(
    "SELECT refresh_token_enc, access_token_enc, (access_expires_at > now()) AS valid FROM cx_x_links WHERE project_id=$1",
    [projectId],
  );
  if (!row) return null;
  if (!force && row.valid && row.access_token_enc) {
    try {
      return decryptSecret(row.access_token_enc);
    } catch {
      /* unreadable: renew below */
    }
  }
  const inflight = renewing.get(projectId);
  if (inflight) return inflight;
  const task = renew(projectId, row.refresh_token_enc).finally(() => renewing.delete(projectId));
  renewing.set(projectId, task);
  return task;
}

async function renew(projectId: string, refreshEnc: string): Promise<string | null> {
  if (!xOauthConfigured()) {
    await setXLinkError(projectId, "X sign-in is not configured on the server (X_CLIENT_ID), so access cannot be renewed.");
    return null;
  }
  let refresh: string;
  try {
    refresh = decryptSecret(refreshEnc);
  } catch {
    await setXLinkError(projectId, "The stored X sign-in can't be read (the server's APP_SECRET changed). Connect with X again.");
    return null;
  }
  const { ok, data } = await tokenRequest({ refresh_token: refresh, grant_type: "refresh_token" });
  if (!ok || !data.access_token) {
    await setXLinkError(projectId, xRefreshProblem(data));
    return null;
  }
  // X returns a new refresh token each time and invalidates the one just used: store it or the next renewal fails.
  await query(
    `UPDATE cx_x_links SET access_token_enc=$2, access_expires_at=now() + ($3 * interval '1 second'),
       refresh_token_enc=COALESCE($4, refresh_token_enc), scopes=COALESCE(NULLIF($5,''), scopes), last_error=NULL, refreshed_at=now()
     WHERE project_id=$1`,
    [projectId, encryptSecret(data.access_token), Math.max(60, (data.expires_in ?? 7200) - 120), data.refresh_token ? encryptSecret(data.refresh_token) : null, data.scope ?? ""],
  );
  return data.access_token;
}

export async function setXLinkError(projectId: string, error: string | null) {
  await query("UPDATE cx_x_links SET last_error=$2 WHERE project_id=$1", [projectId, error?.slice(0, 500) ?? null]);
}

export async function disconnectBrandX(projectId: string) {
  const [row] = await query<{ refresh_token_enc: string; username: string }>("DELETE FROM cx_x_links WHERE project_id=$1 RETURNING refresh_token_enc, username", [projectId]);
  if (!row) return;
  const { track } = await import("@/lib/cx/admin/activity");
  await track(projectId, "x.disconnect", "X (Twitter)", row.username ? `@${row.username}` : "");
  // The profile card goes with it, but only the one this flow created: a hand-made X profile is left alone.
  await query("DELETE FROM cx_channels WHERE project_id=$1 AND kind='x' AND config->>'via'='x-oauth'", [projectId]);
  const { secret } = xClient();
  if (!secret) return; // revoking needs the confidential client's credentials
  try {
    await fetch(REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...tokenAuthHeaders() },
      body: new URLSearchParams({ token: decryptSecret(row.refresh_token_enc), token_type_hint: "refresh_token" }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    /* removed locally either way */
  }
}

// ================================================================= calling X as the brand

async function xApiGet(url: string, token: string): Promise<Obj> {
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  const j = (await res.json().catch(() => ({}))) as Obj;
  if (!res.ok) {
    const msg = j.detail ?? j.title ?? (Array.isArray(j.errors) ? j.errors[0]?.message : null) ?? `HTTP ${res.status}`;
    throw Object.assign(new AppError(`X refused the request: ${String(msg).slice(0, 240)}`, res.status === 401 ? 401 : 400), { status: res.status });
  }
  return j;
}

/** Read the connected account as itself, renewing and retrying once when X rejects the token. */
export async function brandXApi(projectId: string, url: string): Promise<Obj> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await brandXToken(projectId, attempt > 0);
    if (!token) throw new AppError("Connect the X account first (Settings → Omni-Channel Setup → X).", 409);
    try {
      return await xApiGet(url, token);
    } catch (e) {
      if ((e as { status?: number }).status === 401 && attempt === 0) continue;
      throw e;
    }
  }
  throw new AppError("X no longer accepts this connection. Connect with X again.", 401);
}

/** Does the connection work right now, and as whom — the dialog's own check, and a safe one (read-only). */
export async function checkXConnection(projectId: string): Promise<{ username: string; name: string; id: string }> {
  const j = await brandXApi(projectId, "https://api.x.com/2/users/me?user.fields=username,name");
  const u = (j.data ?? {}) as Obj;
  return { id: String(u.id ?? ""), username: String(u.username ?? ""), name: String(u.name ?? "") };
}
