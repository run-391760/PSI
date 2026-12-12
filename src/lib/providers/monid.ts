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
 * A run that was accepted — and therefore billed — but had not finished when we stopped waiting.
 * It carries its `runId` so the caller can store it and collect the output later with `monidCollect`:
 * giving up on the wait must never mean giving up on results that have already been paid for.
 */
export class MonidPendingError extends Error {
  readonly runId: string;
  constructor(runId: string) {
    super(`Monid run ${runId} is still running; it will be collected on the next fetch.`);
    this.name = "MonidPendingError";
    this.runId = runId;
  }
}
export const isMonidPending = (e: unknown): e is MonidPendingError => e instanceof MonidPendingError;

/**
 * How long to wait for one asynchronous run. Scraper providers routinely need several minutes for a
 * large `maxItems`, and the old two-minute limit cut them off mid-run — paying for results that were
 * then thrown away. Waiting longer is free; abandoning a run is not.
 */
const MAX_WAIT_MS = () => {
  const n = Number(process.env.MONID_MAX_WAIT_MS);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 900_000) : 300_000;
};

/** Terminal-state handling shared by `monidRun` and `monidCollect`. */
function finish<T>(run: MonidRun<T>): T | null {
  if (run.status === "BLOCKED") throw new Error(`Monid blocked the run: ${run.reason ?? "spend control"}`);
  if (run.status && run.status !== "COMPLETED") throw new Error(`Monid run ${run.status.toLowerCase()}.`);
  const upstream = run.providerResponse?.httpStatus;
  if (upstream && upstream >= 400) return null; // provider found nothing; not billed
  return (run.output ?? null) as T | null;
}

/** Poll one run to a terminal state, or throw MonidPendingError when the deadline passes. */
async function poll<T>(run: MonidRun<T>, opts: { pollMs?: number; maxWaitMs?: number }): Promise<T | null> {
  const deadline = Date.now() + (opts.maxWaitMs ?? MAX_WAIT_MS());
  while (run.runId && run.status && !TERMINAL.has(run.status)) {
    if (Date.now() > deadline) throw new MonidPendingError(run.runId);
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 2_000));
    run = await call<MonidRun<T>>(`/runs/${run.runId}`, undefined, "GET");
  }
  return finish(run);
}

/**
 * Run one Monid endpoint and return its `output`. Polls when the provider is asynchronous.
 * A provider "no match" (COMPLETED with a 4xx providerResponse) returns null rather than throwing:
 * Monid does not bill those, and an empty result is not an error for listening.
 * A run that outlives the wait throws MonidPendingError rather than a plain error, so the caller can
 * keep its id and collect the output on the next pass instead of paying for the same work twice.
 */
export async function monidRun<T = unknown>(provider: string, endpoint: string, input: Record<string, unknown> = {}, opts: { pollMs?: number; maxWaitMs?: number } = {}): Promise<T | null> {
  return poll<T>(await call<MonidRun<T>>("/run", { provider, endpoint, input }), opts);
}

/**
 * Collect a run started earlier (by id). Already-billed work, so this is free: it either returns the
 * output, throws MonidPendingError if the run is somehow still going, or throws if the run failed.
 */
export async function monidCollect<T = unknown>(runId: string, opts: { pollMs?: number; maxWaitMs?: number } = {}): Promise<T | null> {
  return poll<T>(await call<MonidRun<T>>(`/runs/${runId}`, undefined, "GET"), opts);
}
