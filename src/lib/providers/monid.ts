/**
 * Monid REST client (https://api.monid.ai/v1): one key and one prepaid wallet in front of many data
 * providers, billed per call. `run` is synchronous for some providers and asynchronous for others
 * (202 + a run id to poll), so both are handled here.
 *
 * Monid is READ-ONLY. It can discover and fetch public data, but it cannot post, reply or react —
 * those always need the platform's own API. See docs/BUILD-BRIEF.md.
 */

const BASE = "https://api.monid.ai/v1";
const TERMINAL = new Set(["COMPLETED", "FAILED", "BLOCKED", "STOPPED", "TIMED_OUT"]);

export const monidEnabled = () => !!process.env.MONID_API_KEY?.trim();

export type MonidRun<T = unknown> = {
  runId?: string;
  status?: string;
  output?: T;
  providerResponse?: { httpStatus?: number; error?: unknown };
  price?: { type?: string; amount?: { value?: number; currency?: string } };
  billedUnits?: number;
  reason?: string;
};

async function call<T>(path: string, body: unknown, method: "POST" | "GET" = "POST"): Promise<T> {
  const key = process.env.MONID_API_KEY?.trim();
  if (!key) throw new Error("Monid is not configured: add MONID_API_KEY in Settings → Integrations.");
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await r.json().catch(() => ({}))) as Record<string, any>;
  // Monid errors are { code, message }; 402 means the wallet is empty, 401 a bad key.
  if (!r.ok && r.status !== 202) {
    const msg = typeof data.message === "string" ? data.message : `Monid ${r.status}`;
    throw new Error(r.status === 402 ? `Monid wallet is out of credit: ${msg}` : msg);
  }
  return data as T;
}

/** The endpoint's input JSON Schema and live price. Free, per Monid's docs — use it to confirm a schema. */
export async function monidInspect(provider: string, endpoint: string) {
  return call<Record<string, any>>("/inspect", { provider, endpoint });
}

/**
 * Run one Monid endpoint and return its `output`. Polls when the provider is asynchronous.
 * A provider "no match" (COMPLETED with a 4xx providerResponse) returns null rather than throwing:
 * Monid does not bill those, and an empty result is not an error for listening.
 */
export async function monidRun<T = unknown>(provider: string, endpoint: string, input: Record<string, unknown> = {}, opts: { pollMs?: number; maxWaitMs?: number } = {}): Promise<T | null> {
  let run = await call<MonidRun<T>>("/run", { provider, endpoint, input });
  const deadline = Date.now() + (opts.maxWaitMs ?? 120_000);
  while (run.runId && run.status && !TERMINAL.has(run.status)) {
    if (Date.now() > deadline) throw new Error(`Monid run ${run.runId} did not finish within the time limit.`);
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 2_000));
    run = await call<MonidRun<T>>(`/runs/${run.runId}`, undefined, "GET");
  }
  if (run.status === "BLOCKED") throw new Error(`Monid blocked the run: ${run.reason ?? "spend control"}`);
  if (run.status && run.status !== "COMPLETED") throw new Error(`Monid run ${run.status.toLowerCase()}.`);
  const upstream = run.providerResponse?.httpStatus;
  if (upstream && upstream >= 400) return null; // provider found nothing; not billed
  return (run.output ?? null) as T | null;
}
