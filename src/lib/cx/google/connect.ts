import { randomBytes, randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { localRedirect } from "@/lib/local-redirect";
import { decryptSecret, encryptSecret } from "@/lib/secrets";
import { oauthConfigured, redirectUri } from "@/lib/google/oauth";
import { GOOGLE_PURPOSES, googleProblem, parseStateProvider, scopesFor, stateProvider, type GooglePurpose } from "./model";

/**
 * "Connect with Google" for a brand (Omni-Channel Setup): the YouTube channel's owner and the Business Profile
 * manager each sign in once; the refresh token is stored (encrypted) and access tokens renew themselves.
 * Uses the same OAuth client and redirect URI as Search Console (`/api/integrations/google/callback`); the
 * callback tells the two apart by the state's provider.
 */
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
type Obj = Record<string, any>;
const fallback = (projectId: string) => `/cx/settings/channels?brand=${projectId}`;

export async function startBrandGoogle(userId: string, projectId: string, purpose: GooglePurpose, returnTo: string, origin?: string) {
  if (!oauthConfigured()) throw new AppError("Google sign-in is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server.", 503);
  const state = randomBytes(24).toString("hex");
  await query("DELETE FROM oauth_states WHERE created_at < now() - interval '1 hour'");
  await query("INSERT INTO oauth_states(state,user_id,provider,return_to) VALUES($1,$2,$3,$4)", [state, userId, stateProvider(purpose, projectId), localRedirect(returnTo, fallback(projectId))]);
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: scopesFor(purpose).join(" "),
    access_type: "offline",
    // Always ask: Google returns a refresh token only on consent, and the account chooser lets the user pick
    // the right Google account (or the YouTube brand account) instead of the one they're signed in with.
    prompt: "consent select_account",
    state,
  });
  return `${AUTH_URL}?${params}`;
}

/** The brand connection a callback's state belongs to, or null for other Google sign-ins. */
export async function brandStateOf(state: string) {
  const [row] = await query<{ provider: string }>("SELECT provider FROM oauth_states WHERE state=$1", [state]);
  return parseStateProvider(row?.provider);
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...body }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; id_token?: string; error?: string; error_description?: string };
  return { ok: res.ok, data };
}

/** Finish the sign-in: store the tokens and who/what was connected. Returns the page to go back to. */
export async function finishBrandGoogle(userId: string, code: string, state: string, origin?: string) {
  const [row] = await query<{ user_id: string; provider: string; return_to: string }>(
    "DELETE FROM oauth_states WHERE state=$1 AND created_at > now() - interval '15 minutes' RETURNING user_id, provider, return_to",
    [state],
  );
  const target = parseStateProvider(row?.provider);
  if (!row || !target || row.user_id !== userId) throw new AppError("The Google sign-in link expired or was not started from this account. Try again.", 400);
  const { projectId, purpose } = target;
  const back = localRedirect(row.return_to, fallback(projectId));
  const { ok, data } = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri(origin) });
  if (!ok || !data.access_token) throw new AppError(`Google did not accept the sign-in: ${data.error_description ?? data.error ?? "unknown error"}.`, 502);
  const need = GOOGLE_PURPOSES[purpose];
  if (!(data.scope ?? "").split(" ").includes(need.scope)) throw new AppError(`Google didn't grant the ${need.label} permission. Connect again and tick it on Google's screen.`, 400);
  let refresh = data.refresh_token;
  if (!refresh) {
    const [old] = await query<{ refresh_token_enc: string }>("SELECT refresh_token_enc FROM cx_google_links WHERE project_id=$1 AND purpose=$2", [projectId, purpose]);
    if (!old) throw new AppError("Google did not return offline access. Remove the app from the Google account's third-party access and connect again.", 502);
    refresh = decryptSecret(old.refresh_token_enc);
  }
  let email = "";
  try {
    email = JSON.parse(Buffer.from((data.id_token ?? "").split(".")[1] ?? "", "base64url").toString("utf8")).email ?? "";
  } catch {
    /* informational only */
  }
  // What was connected: the YouTube channel picked on Google's screen.
  let account = { id: "", name: email, avatar: "" };
  if (purpose === "youtube") {
    const j = await getJson(`https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true`, data.access_token);
    const ch = (j.items ?? [])[0] as Obj | undefined;
    if (!ch) throw new AppError("That Google account has no YouTube channel. Connect again and pick the brand's channel on Google's screen.", 400);
    account = { id: String(ch.id), name: String(ch.snippet?.title ?? "YouTube channel"), avatar: String(ch.snippet?.thumbnails?.default?.url ?? "") };
  }
  await query(
    `INSERT INTO cx_google_links(project_id,purpose,email,scopes,refresh_token_enc,access_token_enc,access_expires_at,account_id,account_name,avatar,last_error,connected_by,connected_at)
     VALUES($1,$2,$3,$4,$5,$6,now() + ($7 * interval '1 second'),$8,$9,$10,NULL,$11,now())
     ON CONFLICT(project_id,purpose) DO UPDATE SET email=excluded.email, scopes=excluded.scopes, refresh_token_enc=excluded.refresh_token_enc,
       access_token_enc=excluded.access_token_enc, access_expires_at=excluded.access_expires_at, account_id=excluded.account_id,
       account_name=excluded.account_name, avatar=excluded.avatar, last_error=NULL, connected_by=excluded.connected_by, connected_at=now()`,
    [projectId, purpose, email, data.scope ?? "", encryptSecret(refresh), encryptSecret(data.access_token), Math.max(60, (data.expires_in ?? 3600) - 60), account.id, account.name, account.avatar, userId],
  );
  if (purpose === "youtube") await upsertYoutubeProfile(projectId, account);
  const { track } = await import("@/lib/cx/admin/activity");
  await track(projectId, "google.connect", GOOGLE_PURPOSES[purpose].label, `${email}${account.id ? ` · ${account.name}` : ""}`);
  return back;
}

/** The connected channel shows as a YouTube profile in Omni-Channel Setup. */
async function upsertYoutubeProfile(projectId: string, a: { id: string; name: string; avatar: string }) {
  const [ch] = await query<{ id: string }>("SELECT id FROM cx_channels WHERE project_id=$1 AND kind='youtube' AND config->>'accountId'=$2", [projectId, a.id]);
  const config = { accountId: a.id, label: a.name, avatar: a.avatar, via: "google" };
  if (ch) await query("UPDATE cx_channels SET name=$2, config=config || $3::jsonb, status='active', last_error=NULL WHERE id=$1", [ch.id, a.name.slice(0, 80), JSON.stringify(config)]);
  else await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'youtube',$3,$4::jsonb)", [randomUUID(), projectId, a.name.slice(0, 80), JSON.stringify(config)]);
}

export type GoogleLink = { purpose: GooglePurpose; email: string; account_id: string; account_name: string; avatar: string; last_error: string | null; connected_at: string };
export async function googleLinks(projectId: string): Promise<GoogleLink[]> {
  const rows = await query<GoogleLink>("SELECT purpose,email,account_id,account_name,avatar,last_error,connected_at FROM cx_google_links WHERE project_id=$1", [projectId]);
  return rows.map((r) => ({ ...r, connected_at: new Date(r.connected_at).toISOString() }));
}

/** A valid access token for the brand's connection, renewed when needed; null when not connected or revoked. */
export async function brandGoogleToken(projectId: string, purpose: GooglePurpose, force = false): Promise<string | null> {
  const [row] = await query<{ refresh_token_enc: string; access_token_enc: string | null; valid: boolean }>(
    "SELECT refresh_token_enc, access_token_enc, (access_expires_at > now()) AS valid FROM cx_google_links WHERE project_id=$1 AND purpose=$2",
    [projectId, purpose],
  );
  if (!row) return null;
  try {
    if (!force && row.valid && row.access_token_enc) return decryptSecret(row.access_token_enc);
  } catch {
    /* refresh below */
  }
  if (!oauthConfigured()) return null;
  let refresh: string;
  try {
    refresh = decryptSecret(row.refresh_token_enc);
  } catch {
    await setLinkError(projectId, purpose, "The stored Google sign-in can't be read (the server secret changed). Connect with Google again.");
    return null;
  }
  const { ok, data } = await tokenRequest({ refresh_token: refresh, grant_type: "refresh_token" });
  if (!ok || !data.access_token) {
    await setLinkError(projectId, purpose, data.error === "invalid_grant"
      ? "Google access was revoked or expired (an OAuth app in Testing mode expires sign-ins after 7 days). Connect with Google again."
      : `Google refused to renew access: ${data.error_description ?? data.error ?? "unknown error"}.`);
    return null;
  }
  await query("UPDATE cx_google_links SET access_token_enc=$3, access_expires_at=now() + ($4 * interval '1 second'), last_error=NULL WHERE project_id=$1 AND purpose=$2", [
    projectId, purpose, encryptSecret(data.access_token), Math.max(60, (data.expires_in ?? 3600) - 60),
  ]);
  return data.access_token;
}

export async function setLinkError(projectId: string, purpose: GooglePurpose, error: string | null) {
  await query("UPDATE cx_google_links SET last_error=$3 WHERE project_id=$1 AND purpose=$2", [projectId, purpose, error?.slice(0, 500) ?? null]);
}

export async function disconnectBrandGoogle(projectId: string, purpose: GooglePurpose) {
  const [row] = await query<{ refresh_token_enc: string; account_id: string }>("DELETE FROM cx_google_links WHERE project_id=$1 AND purpose=$2 RETURNING refresh_token_enc, account_id", [projectId, purpose]);
  if (!row) return;
  const { track } = await import("@/lib/cx/admin/activity");
  await track(projectId, "google.disconnect", GOOGLE_PURPOSES[purpose].label);
  if (purpose === "youtube" && row.account_id) await query("DELETE FROM cx_channels WHERE project_id=$1 AND kind='youtube' AND config->>'via'='google' AND config->>'accountId'=$2", [projectId, row.account_id]);
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decryptSecret(row.refresh_token_enc))}`, { method: "POST", signal: AbortSignal.timeout(10_000) });
  } catch {
    /* removed locally either way */
  }
}

async function getJson(url: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<Obj> {
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const j = (await res.json().catch(() => ({}))) as Obj;
  if (!res.ok) throw Object.assign(new AppError(googleProblem(res.status, j), res.status === 401 ? 401 : 400), { status: res.status });
  return j;
}

/** Authorized call with the brand's connection (renews and retries once on 401). */
export async function brandGoogleApi(projectId: string, purpose: GooglePurpose, url: string, init: { method?: string; body?: unknown } = {}): Promise<Obj> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await brandGoogleToken(projectId, purpose, attempt > 0);
    if (!token) throw new AppError(`Connect ${GOOGLE_PURPOSES[purpose].label} with Google first (Settings → Omni-Channel Setup).`, 409);
    try {
      return await getJson(url, token, init);
    } catch (e) {
      if ((e as { status?: number }).status === 401 && attempt === 0) continue;
      throw e;
    }
  }
  throw new AppError("Google no longer accepts this connection. Connect with Google again.", 401);
}
