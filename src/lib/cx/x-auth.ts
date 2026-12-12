/**
 * App-only (read) authentication for the X API v2.
 *
 * X shows an app's Bearer Token exactly once, when it is generated: the developer portal afterwards
 * offers only Revoke and Rotate, and rotating invalidates whatever is already deployed. An app whose
 * token was not copied at the time therefore looks, to its owner, like an app with no token at all.
 *
 * It is not. The same credential can be minted on demand from the Consumer Key and Secret, which the
 * portal does keep readable — X's OAuth 2.0 client-credentials grant returns exactly the bearer token
 * the portal would have shown. Apps created from December 2026 have no OAuth 1.0a at all, so for them
 * this is the only app-only route that does not involve rotating a live token.
 *
 * App-only means read-only: it can search posts and read public metrics, and cannot post, reply or
 * act for a user. Publishing needs a user access token (see publishing/adapters.ts).
 */

const TOKEN_URL = "https://api.x.com/oauth2/token";

/** Minted tokens do not expire — they live until revoked — so one per process is enough. */
let minted: string | null = null;

const trimmed = (name: string) => process.env[name]?.trim() || "";
/** Consumer Key / Secret under either the portal's name or the older API key / secret wording. */
const consumer = () => ({
  key: trimmed("X_CONSUMER_KEY") || trimmed("X_API_KEY"),
  secret: trimmed("X_CONSUMER_SECRET") || trimmed("X_API_SECRET"),
});

/** Can this server authenticate to X for reads at all — by stored token or by minting one? */
export function xAuthConfigured(): boolean {
  const c = consumer();
  return !!trimmed("X_BEARER_TOKEN") || !!(c.key && c.secret);
}

/**
 * Exchange the Consumer Key and Secret for an app-only bearer token.
 * Per X's spec both halves are URL-encoded before being joined and base64'd — a secret containing a
 * character that needs escaping would otherwise authenticate locally and be rejected by X.
 */
async function mint(key: string, secret: string): Promise<string> {
  const basic = Buffer.from(`${encodeURIComponent(key)}:${encodeURIComponent(secret)}`).toString("base64");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: "grant_type=client_credentials",
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; token_type?: string; errors?: { message?: string }[] };
  if (res.status === 403) throw new Error("X refused to issue an app-only token. Check that the app's Consumer Key and Secret are current (regenerating one invalidates the other's pairing).");
  if (!res.ok || !body.access_token) {
    const detail = body.errors?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`X would not issue an app-only token from X_CONSUMER_KEY / X_CONSUMER_SECRET: ${detail}`);
  }
  return body.access_token;
}

/**
 * The bearer token to read X with: the one that was saved, else one minted from the consumer
 * credentials. A minted token is also written back to `process.env.X_BEARER_TOKEN`, because the
 * Publishing and Analytics modules read that variable synchronously and would otherwise still
 * consider the channel unconfigured.
 */
export async function xBearerToken(): Promise<string> {
  const saved = trimmed("X_BEARER_TOKEN");
  if (saved) return saved;
  if (minted) return minted;
  const { key, secret } = consumer();
  if (!key || !secret)
    throw new Error("X is not configured: add X_BEARER_TOKEN, or the app's X_CONSUMER_KEY and X_CONSUMER_SECRET (Keys & Tokens in the X developer portal) and the bearer token is minted from them.");
  minted = await mint(key, secret);
  process.env.X_BEARER_TOKEN = minted;
  return minted;
}

/**
 * Forget a minted token after X rejects it (revoked, rotated, or the consumer keys regenerated), so
 * the next call mints a fresh one instead of retrying a credential that will never work again.
 * A token the operator saved themselves is left alone — re-minting over it would hide their mistake.
 */
export function forgetMintedXToken(): boolean {
  if (!minted) return false;
  if (process.env.X_BEARER_TOKEN?.trim() === minted) delete process.env.X_BEARER_TOKEN;
  minted = null;
  return true;
}
