import { query } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/secrets";

/**
 * Server-wide API keys configured in the app (Settings → Integrated Apps) instead of the VM env.
 *
 * Stored encrypted in `app_credentials` (AES-256-GCM, APP_SECRET) and OVERLAID onto `process.env` at
 * boot and on every save. Because every reader already reads `process.env` — the registry's `isSet()`,
 * all `src/lib/providers/*`, and each credential's `configured()` — nothing else has to change, and a
 * key can be added, rotated or removed with no developer, no VM access and no redeploy. Values are
 * never returned to the client (the settings UI is write-only).
 */

/** The env vars that may be set from the app: provider keys + their model/tuning vars. */
export const CONFIGURABLE = new Set<string>([
  "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL",
  "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_IMAGE_MODEL",
  "GEMINI_API_KEY", "GEMINI_MODEL",
  "SARVAM_API_KEY", "SARVAM_MODEL",
  "PERPLEXITY_API_KEY", "PERPLEXITY_MODEL", "PERPLEXITY_PRESET",
  // Pins which provider(s) the writing layer uses, e.g. "sarvam" (AI Visibility is unaffected).
  "LLM_PROVIDERS",
  // CX: which AI answers each task first (see lib/cx/ai-routing.ts): "sarvam", "gemini", "openai", "anthropic" or "auto".
  "CX_AI_ASK", "CX_AI_SENTIMENT", "CX_AI_REPLIES",
  // Monid: one prepaid wallet in front of many data providers (read-only). Reddit listening fallback.
  "MONID_API_KEY", "MONID_MAX_WAIT_MS", "MONID_REDDIT_PROVIDER", "MONID_REDDIT_ENDPOINT", "MONID_REDDIT_MAX_ITEMS", "MONID_REDDIT_BACKFILL_ITEMS", "MONID_REDDIT_MAX_CALLS", "MONID_REDDIT_MAX_RUN_MS", "MONID_REDDIT_TIME", "MONID_REDDIT_SORT", "MONID_REDDIT_SUBREDDITS", "CX_SENTIMENT_MAX_CHARS",
  "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD",
  "PAGESPEED_API_KEY",
  // Social channel server keys (configurable in-app so no redeploy is needed to connect them).
  "X_BEARER_TOKEN", "X_CONSUMER_KEY", "X_CONSUMER_SECRET", "X_USER_ID", "X_USER_ACCESS_TOKEN",
  // "Connect with X": the app's OAuth 2.0 client, so the brand's account can authorize itself and access renews.
  "X_CLIENT_ID", "X_CLIENT_SECRET",
  "YOUTUBE_API_KEY", "YOUTUBE_UPLOAD_ACCESS_TOKEN",
  "META_APP_SECRET", "META_VERIFY_TOKEN", "META_PAGE_ACCESS_TOKEN",
  "WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN",
  "LINKEDIN_ACCESS_TOKEN", "LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_REFRESH_TOKEN",
  "REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET",
  "BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD",
  "THREADS_USER_ID", "THREADS_ACCESS_TOKEN",
  "GBP_LOCATION", "GBP_ACCESS_TOKEN",
  "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET",
  "PINTEREST_APP_ID", "PINTEREST_APP_SECRET",
  "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN",
  // Licensed AI-detector + plagiarism providers for the AI Detector & Humanizer (no redeploy).
  "GPTZERO_API_KEY", "ORIGINALITY_API_KEY", "WINSTON_API_KEY", "PANGRAM_API_KEY", "COPYLEAKS_EMAIL", "COPYLEAKS_API_KEY",
]);

export const isConfigurable = (name: string) => CONFIGURABLE.has(name);

let loaded = false;
let appNames = new Set<string>();

/**
 * Decrypt every stored credential and overlay it onto `process.env`. Idempotent; called at boot
 * (instrumentation.ts) and after each write. A value that cannot be decrypted (APP_SECRET changed)
 * is skipped, leaving the env as it was.
 */
export async function loadAppCredentials(): Promise<void> {
  try {
    const rows = await query<{ name: string; secret_enc: string }>("SELECT name, secret_enc FROM app_credentials");
    const names = new Set<string>();
    for (const r of rows) {
      if (!CONFIGURABLE.has(r.name)) continue;
      try {
        process.env[r.name] = decryptSecret(r.secret_enc);
        names.add(r.name);
      } catch {
        /* un-decryptable (APP_SECRET changed): keep the existing env value */
      }
    }
    appNames = names;
    loaded = true;
  } catch {
    /* table missing / DB not ready yet: env-only until the next load */
  }
}

/** Names currently provided by the app DB (vs the VM env). Loads once if it has not run yet. */
export async function appConfiguredNames(): Promise<Set<string>> {
  if (!loaded) await loadAppCredentials();
  return new Set(appNames);
}

/** Encrypt, store and overlay a key so it takes effect immediately and survives restarts. */
export async function setAppCredential(name: string, value: string, userId: string): Promise<void> {
  if (!CONFIGURABLE.has(name)) throw new Error("That key cannot be configured in the app.");
  const v = value.trim();
  if (!v) throw new Error("Enter a value.");
  const enc = encryptSecret(v);
  await query(
    `INSERT INTO app_credentials(name, secret_enc, updated_by, updated_at) VALUES($1,$2,$3,now())
     ON CONFLICT(name) DO UPDATE SET secret_enc=$2, updated_by=$3, updated_at=now()`,
    [name, enc, userId],
  );
  process.env[name] = v;
  appNames.add(name);
}

/**
 * Remove an app-configured key. If the same variable was also set in the VM env, that value returns
 * only after the next restart (the live overlay is cleared now).
 */
export async function clearAppCredential(name: string): Promise<void> {
  await query("DELETE FROM app_credentials WHERE name=$1", [name]);
  delete process.env[name];
  appNames.delete(name);
}
