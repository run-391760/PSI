/**
 * Licensed AI-detector adapters + abstaining ensemble (PRD AI-01 / AI-02 / AI-04).
 *
 * Each adapter wraps one vendor's API behind a single `ProviderVerdict` shape, activated only when its
 * key is configured (Settings → Integrated apps, no redeploy). The ensemble calls every configured
 * detector in parallel and combines them with a conservative, ABSTAINING rule — it never fabricates a
 * verdict and never exposes a numeric probability to users (AI-02). Per-provider probabilities are kept
 * for restricted QA/calibration only.
 *
 * HONESTY (AI-04/AI-05): this ensemble is NOT independently calibrated against a PU corpus, so it is a
 * strong hint, not a validated detector. A directional label is only offered on agreement; disagreement
 * or missing coverage abstains. No result alone may judge a person or block publishing.
 */

export type ProviderLabel = "human" | "ai" | "mixed" | "unsupported" | "error";
export type ProviderVerdict = {
  id: string;
  name: string;
  label: ProviderLabel;
  /** Internal AI-likelihood 0..1 (QA/calibration only — never shown to users). */
  ai: number | null;
  detail?: string;
};

export type DetectorProvider = { id: string; name: string; env: string | string[]; run: (text: string) => Promise<ProviderVerdict> };

const timeout = (ms: number) => AbortSignal.timeout(ms);
const env = (k: string) => process.env[k]?.trim() || "";
/** Map a 0..1 AI-likelihood to a provider label with a neutral band in the middle. */
const bandLabel = (ai: number): ProviderLabel => (ai >= 0.7 ? "ai" : ai <= 0.3 ? "human" : "mixed");

async function post(url: string, init: RequestInit, ms = 30_000): Promise<Response> {
  return fetch(url, { ...init, signal: timeout(ms) });
}

// --------------------------------------------------------------------------------- vendor adapters

/** GPTZero — https://api.gptzero.me/v2/predict/text (x-api-key). */
const gptzero: DetectorProvider = {
  id: "gptzero",
  name: "GPTZero",
  env: "GPTZERO_API_KEY",
  async run(text) {
    const r = await post("https://api.gptzero.me/v2/predict/text", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env("GPTZERO_API_KEY") },
      body: JSON.stringify({ document: text, multilingual: false }),
    });
    if (!r.ok) return { id: "gptzero", name: "GPTZero", label: "error", ai: null, detail: `HTTP ${r.status}` };
    const d = (await r.json()) as { documents?: { class_probabilities?: { ai?: number; human?: number; mixed?: number }; predicted_class?: string }[] };
    const doc = d.documents?.[0];
    const ai = doc?.class_probabilities?.ai ?? null;
    const cls = doc?.predicted_class;
    const label: ProviderLabel = cls === "ai" ? "ai" : cls === "human" ? "human" : cls === "mixed" ? "mixed" : ai != null ? bandLabel(ai) : "error";
    return { id: "gptzero", name: "GPTZero", label, ai };
  },
};

/** Originality.ai — https://api.originality.ai/api/v1/scan/ai (X-OAI-API-KEY). */
const originalityAi: DetectorProvider = {
  id: "originality",
  name: "Originality.ai",
  env: "ORIGINALITY_API_KEY",
  async run(text) {
    const r = await post("https://api.originality.ai/api/v1/scan/ai", {
      method: "POST",
      headers: { "content-type": "application/json", "X-OAI-API-KEY": env("ORIGINALITY_API_KEY") },
      body: JSON.stringify({ content: text, aiModelVersion: "1" }),
    });
    if (!r.ok) return { id: "originality", name: "Originality.ai", label: "error", ai: null, detail: `HTTP ${r.status}` };
    const d = (await r.json()) as { ai?: { confidence?: number }; score?: { ai?: number } };
    const ai = d.ai?.confidence ?? d.score?.ai ?? null;
    return { id: "originality", name: "Originality.ai", label: ai != null ? bandLabel(ai) : "error", ai };
  },
};

/** Winston AI — https://api.gowinston.ai/v2/ai-content-detection (Bearer). Returns 0..100 human score. */
const winston: DetectorProvider = {
  id: "winston",
  name: "Winston AI",
  env: "WINSTON_API_KEY",
  async run(text) {
    const r = await post("https://api.gowinston.ai/v2/ai-content-detection", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env("WINSTON_API_KEY")}` },
      body: JSON.stringify({ text }),
    });
    if (!r.ok) return { id: "winston", name: "Winston AI", label: "error", ai: null, detail: `HTTP ${r.status}` };
    const d = (await r.json()) as { score?: number };
    // Winston's `score` is the HUMAN likelihood (0..100).
    const ai = typeof d.score === "number" ? 1 - d.score / 100 : null;
    return { id: "winston", name: "Winston AI", label: ai != null ? bandLabel(ai) : "error", ai };
  },
};

/** Pangram — https://text.api.pangramlabs.com (x-api-key). */
const pangram: DetectorProvider = {
  id: "pangram",
  name: "Pangram",
  env: "PANGRAM_API_KEY",
  async run(text) {
    const r = await post("https://text.api.pangramlabs.com/predict", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env("PANGRAM_API_KEY") },
      body: JSON.stringify({ text }),
    });
    if (!r.ok) return { id: "pangram", name: "Pangram", label: "error", ai: null, detail: `HTTP ${r.status}` };
    const d = (await r.json()) as { ai_likelihood?: number; prediction?: string };
    const ai = d.ai_likelihood ?? null;
    const label: ProviderLabel = d.prediction === "AI" ? "ai" : d.prediction === "Human" ? "human" : ai != null ? bandLabel(ai) : "error";
    return { id: "pangram", name: "Pangram", label, ai };
  },
};

/** Copyleaks — login (email + key) then AI-detection check. */
const copyleaks: DetectorProvider = {
  id: "copyleaks",
  name: "Copyleaks",
  env: ["COPYLEAKS_EMAIL", "COPYLEAKS_API_KEY"],
  async run(text) {
    const login = await post("https://id.copyleaks.com/v3/account/login/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: env("COPYLEAKS_EMAIL"), key: env("COPYLEAKS_API_KEY") }),
    });
    if (!login.ok) return { id: "copyleaks", name: "Copyleaks", label: "error", ai: null, detail: `login HTTP ${login.status}` };
    const token = ((await login.json()) as { access_token?: string }).access_token;
    if (!token) return { id: "copyleaks", name: "Copyleaks", label: "error", ai: null, detail: "no token" };
    const scanId = `syn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const r = await post(`https://api.copyleaks.com/v2/writer-detector/${scanId}/check`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ text }),
    });
    if (!r.ok) return { id: "copyleaks", name: "Copyleaks", label: "error", ai: null, detail: `HTTP ${r.status}` };
    const d = (await r.json()) as { summary?: { ai?: number; human?: number }; results?: { ai?: number } };
    const ai = d.summary?.ai ?? d.results?.ai ?? null;
    return { id: "copyleaks", name: "Copyleaks", label: ai != null ? bandLabel(ai) : "error", ai };
  },
};

export const DETECTORS: DetectorProvider[] = [gptzero, originalityAi, winston, pangram, copyleaks];

/** The detector keys that may be configured in-app (surfaced to app-credentials CONFIGURABLE). */
export const DETECTOR_ENV_KEYS = ["GPTZERO_API_KEY", "ORIGINALITY_API_KEY", "WINSTON_API_KEY", "PANGRAM_API_KEY", "COPYLEAKS_EMAIL", "COPYLEAKS_API_KEY"] as const;

const hasKeys = (p: DetectorProvider) => (Array.isArray(p.env) ? p.env.every((e) => env(e)) : !!env(p.env));
/** Configured, ready-to-call detectors. */
export const configuredDetectors = () => DETECTORS.filter(hasKeys);
export const licensedDetectorNames = () => configuredDetectors().map((p) => p.name);

/** Run every configured detector in parallel (errors become error-verdicts, never throw). */
export async function runDetectors(text: string): Promise<ProviderVerdict[]> {
  return Promise.all(
    configuredDetectors().map((p) =>
      p.run(text).catch((e): ProviderVerdict => ({ id: p.id, name: p.name, label: "error", ai: null, detail: e instanceof Error ? e.message : "failed" })),
    ),
  );
}
