import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { AppError } from "@/lib/domain";
import { sarvamChat, SarvamError } from "./sarvam";

/**
 * One AI layer for every SEO and CX feature (server-only). Whichever key is configured is used, in
 * priority order ANTHROPIC_API_KEY → OPENAI_API_KEY → GEMINI_API_KEY → SARVAM_API_KEY; when a provider
 * fails the next configured one is tried. Claude runs through the SDK with server-side refusal
 * fallbacks; OpenAI (Responses API), Gemini (generateContent) and Sarvam (OpenAI-compatible chat
 * completions, providers/sarvam.ts) run over fetch, with JSON output validated against the same zod
 * schema Claude uses. Callers that need independent opinions (multi-agent review) pin providers with
 * `providersFor(n)` and the `providers` option.
 */

export type LlmProvider = "anthropic" | "openai" | "gemini" | "sarvam";
export type LlmEffort = "low" | "medium" | "high";

export const CLAUDE_DEFAULT_MODEL = "claude-opus-5-5";
/** Read on every call: a model saved in Settings applies to the next request without a restart. */
export const claudeModel = () => process.env.ANTHROPIC_MODEL?.trim() || CLAUDE_DEFAULT_MODEL;
/** @deprecated the model at start-up; use claudeModel(). */
export const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || CLAUDE_DEFAULT_MODEL;
export const OPENAI_DEFAULT_MODEL = "gpt-6-astra";
export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
const openAiModel = () => process.env.OPENAI_MODEL || OPENAI_DEFAULT_MODEL;
const geminiModel = () => process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Thinking/reasoning tokens count against the output cap on every provider; text replies get this on top. */
const THINKING_HEADROOM = 4000;

const PROVIDERS: { id: LlmProvider; env: string; label: string; name: string }[] = [
  { id: "anthropic", env: "ANTHROPIC_API_KEY", label: "Claude (Anthropic)", name: "Claude" },
  { id: "openai", env: "OPENAI_API_KEY", label: "OpenAI", name: "OpenAI" },
  { id: "gemini", env: "GEMINI_API_KEY", label: "Gemini (Google)", name: "Gemini" },
  { id: "sarvam", env: "SARVAM_API_KEY", label: "Sarvam AI", name: "Sarvam" },
];
const info = (p: LlmProvider) => PROVIDERS.find((x) => x.id === p)!;

/**
 * Which providers the WRITING layer (Optimizer, Humanizer, CX replies/briefs, guards) may use, in order.
 *
 * `LLM_PROVIDERS` pins the list — e.g. `sarvam` routes all writing to Sarvam even when an Anthropic or
 * OpenAI key is present for AI Visibility. AI Visibility is unaffected: it reads each engine's key
 * directly through providers/ai-engines.ts. The pin is strict — a pinned provider whose key is missing is
 * dropped, and if nothing pinned is configured the writing features report "not configured" rather than
 * silently falling back to a provider the operator excluded. Unset = the default order below.
 */
export function llmOrder(env: NodeJS.ProcessEnv = process.env): LlmProvider[] {
  const configured = PROVIDERS.filter((p) => !!env[p.env]?.trim()).map((p) => p.id);
  const pinned = (env.LLM_PROVIDERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!pinned.length) return configured;
  return pinned.filter((id): id is LlmProvider => (configured as string[]).includes(id));
}

/** Configured providers, most preferred first (honouring LLM_PROVIDERS). */
export const llmProviders = (): LlmProvider[] => llmOrder();

/**
 * Every provider with a key, ignoring LLM_PROVIDERS. For work that names its own model on purpose
 * rather than following the writing layer's preference — sentiment asks for Gemini specifically, and
 * pinning writing to Sarvam must not silently take Gemini away from it.
 */
export const llmKeyed = (): LlmProvider[] => PROVIDERS.filter((p) => !!process.env[p.env]?.trim()).map((p) => p.id);
export const llmConfigured = () => llmProviders().length > 0;
/**
 * Up to `n` distinct configured providers, most preferred first: one per independent reviewer in a
 * multi-agent pipeline. Fewer than `n` when fewer keys are set (callers then reuse the first).
 */
export const providersFor = (n: number): LlmProvider[] => llmProviders().slice(0, Math.max(0, Math.floor(n)));
export const providerLabel = (p: LlmProvider) => info(p).label;
/** Label of the provider that answers first, e.g. "Claude (Anthropic)". */
export const llmLabel = () => {
  const [p] = llmProviders();
  return p ? providerLabel(p) : "Not configured";
};
export const LLM_NOT_CONFIGURED = "Connect an AI key (Anthropic, OpenAI, Gemini or Sarvam) on the server to use this.";

let client: Anthropic | null = null;
/** The one shared Anthropic SDK client. */
export const anthropicClient = () => (client ??= new Anthropic({ timeout: 180_000, maxRetries: 2 }));

/** Translate provider/SDK errors (most specific first) into user-facing AppErrors. */
export function llmError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Anthropic.AuthenticationError) return new AppError("ANTHROPIC_API_KEY was rejected (401). Check the key on the server.", 401);
  if (error instanceof Anthropic.RateLimitError) return new AppError("Claude rate limit reached. Try again in a minute.", 429);
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new AppError("Claude did not respond in time. Try again.", 502);
  if (error instanceof Anthropic.APIConnectionError) return new AppError("Could not reach the Anthropic API.", 502);
  if (error instanceof Anthropic.BadRequestError) return new AppError(`Claude rejected the request: ${error.message}`, 400);
  if (error instanceof Anthropic.InternalServerError) return new AppError(`Anthropic API is unavailable (${error.status}): ${error.message}`, 502);
  if (error instanceof Anthropic.APIError) return new AppError(`Anthropic API error (${error.status ?? "?"}): ${error.message}`, 502);
  return new AppError(error instanceof Error ? error.message : "Unexpected error calling the AI provider.", 502);
}

// ------------------------------------------------------------------------------------------ calls

type Call = { system: string; prompt: string; maxTokens: number; timeoutMs: number; effort?: LlmEffort; json?: { name: string; schema: Record<string, unknown> } };
/** Raw answer: text, or for Claude structured calls the already-parsed object. */
type Raw = { text: string; model: string; parsed?: unknown };

async function postJson(url: string, headers: Record<string, string>, body: unknown, p: LlmProvider, timeoutMs: number): Promise<Record<string, any>> {
  const { name, env } = info(p);
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new AppError(e instanceof Error && e.name === "TimeoutError" ? `${name} did not respond in time. Try again.` : `Could not reach the ${name} API.`, 502);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (res.ok) return data;
  const msg = String(data?.error?.message ?? res.statusText ?? "").slice(0, 300);
  const code = String(data?.error?.code ?? "");
  if (res.status === 401 || res.status === 403) throw new AppError(`${env} was rejected (${res.status}). Check the key on the server.`, 401);
  // OpenAI: a key with no prepaid API credit answers 429 insufficient_quota (a ChatGPT subscription doesn't include API credit).
  if (code === "insufficient_quota" || /insufficient[_ ]quota|billing hard limit|credit balance is too low/i.test(msg))
    throw new AppError(`${name}: no API credit left on this account. Add credit in the provider's billing page, or remove the key so it isn't tried.`, 402);
  if (res.status === 429) throw new AppError(`${name} rate limit or quota reached. Try again in a minute.`, 429);
  if ((res.status === 404 || res.status === 400) && code === "model_not_found" || /model .*(does not exist|not found|do not have access|is not supported)/i.test(msg))
    throw new AppError(`${name}: this key can't use the configured model (${msg}). Set the model setting to one your account has.`, 404);
  if (res.status === 400) throw new AppError(`${name} rejected the request: ${msg}`, 400);
  throw new AppError(`${name} API error (${res.status}): ${msg}`, 502);
}

async function callAnthropic(c: Call, schema?: z.ZodType): Promise<Raw> {
  const base = {
    model: claudeModel(),
    max_tokens: c.maxTokens,
    // Server-side refusal fallbacks: a declined request is re-run on Anthropic's recommended model.
    betas: [FALLBACK_BETA],
    fallbacks: "default" as const,
    system: c.system,
    messages: [{ role: "user" as const, content: c.prompt }],
  };
  if (schema) {
    const res = await anthropicClient().beta.messages.parse({ ...base, output_config: { effort: c.effort ?? "medium", format: betaZodOutputFormat(schema) } }, { timeout: c.timeoutMs });
    if (res.stop_reason === "refusal") throw new AppError("Claude declined this request.", 422);
    if (res.stop_reason === "max_tokens") throw new AppError("Claude's answer was cut off. Try a smaller section.", 502);
    if (!res.parsed_output) throw new AppError("Claude returned an answer in an unexpected format. Try again.", 502);
    return { text: "", parsed: res.parsed_output, model: res.model ?? claudeModel() };
  }
  const res = await anthropicClient().beta.messages.create({ ...base, ...(c.effort ? { output_config: { effort: c.effort } } : {}) }, { timeout: c.timeoutMs });
  if (res.stop_reason === "refusal") throw new AppError("Claude declined this request.", 422);
  const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
  return { text, model: res.model ?? claudeModel() };
}

async function callOpenAi(c: Call): Promise<Raw> {
  const model = openAiModel();
  const data = await postJson(
    "https://api.openai.com/v1/responses",
    { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    {
      model,
      instructions: c.system,
      input: c.prompt,
      max_output_tokens: c.maxTokens,
      store: false,
      ...(c.json ? { text: { format: { type: "json_schema", name: c.json.name, schema: c.json.schema, strict: strictCompatible(c.json.schema) } } } : {}),
    },
    "openai",
    c.timeoutMs,
  );
  const parts = ((data.output ?? []) as any[]).flatMap((o) => (o?.type === "message" ? ((o.content ?? []) as any[]) : []));
  if (parts.some((p) => p?.type === "refusal")) throw new AppError("OpenAI declined this request.", 422);
  const text = parts.filter((p) => p?.type === "output_text").map((p) => String(p.text ?? "")).join("").trim();
  if (data.status === "incomplete" && (c.json || !text)) throw new AppError(`OpenAI's answer was cut off (${data.incomplete_details?.reason ?? "incomplete"}). Try a smaller section.`, 502);
  return { text, model: String(data.model ?? model) };
}

async function callGemini(c: Call): Promise<Raw> {
  const model = geminiModel();
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
    {
      systemInstruction: { parts: [{ text: c.system }] },
      contents: [{ role: "user", parts: [{ text: c.prompt }] }],
      generationConfig: { maxOutputTokens: c.maxTokens, ...(c.json ? { responseMimeType: "application/json", responseJsonSchema: c.json.schema } : {}) },
    },
    "gemini",
    c.timeoutMs,
  );
  if (data.promptFeedback?.blockReason) throw new AppError("Gemini declined this request.", 422);
  const cand = (data.candidates ?? [])[0] as any;
  const finish = String(cand?.finishReason ?? "");
  if (["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(finish)) throw new AppError("Gemini declined this request.", 422);
  const text = ((cand?.content?.parts ?? []) as any[]).filter((p) => !p?.thought).map((p) => String(p?.text ?? "")).join("").trim();
  if (finish === "MAX_TOKENS" && (c.json || !text)) throw new AppError("Gemini's answer was cut off. Try a smaller section.", 502);
  return { text, model: String(data.modelVersion ?? model) };
}

async function callSarvam(c: Call): Promise<Raw> {
  const r = await sarvamChat(c.system, c.prompt, { maxTokens: c.maxTokens, timeoutMs: c.timeoutMs, effort: c.effort });
  return { text: r.text, model: r.model };
}

const callText = (p: LlmProvider, c: Call) => (p === "anthropic" ? callAnthropic(c) : p === "openai" ? callOpenAi(c) : p === "gemini" ? callGemini(c) : callSarvam(c));

/**
 * Try each provider in order (the configured ones, or the caller's pinned subset of them); the first
 * success wins, otherwise the first error is thrown.
 */
/**
 * Providers that just failed for account reasons (no credit, rejected key: 15 min) or were rate limited (1 min) are
 * tried last for a while, so every request doesn't first wait on a provider that can't answer. Still tried when
 * they're the only ones; a success or a Test in Settings clears the mark.
 */
const resting = ((globalThis as { synapseLlmResting?: Map<LlmProvider, { until: number; reason: string }> }).synapseLlmResting ??= new Map());
/** Forget which providers are resting (tests, or after keys change). */
export const clearResting = () => resting.clear();
export const restingProviders = () => [...resting.entries()].filter(([, v]) => v.until > Date.now()).map(([p, v]) => ({ provider: p, until: new Date(v.until).toISOString(), reason: v.reason }));
function rest(p: LlmProvider, err: AppError) {
  const ms = err.status === 402 || err.status === 401 ? 15 * 60_000 : err.status === 429 ? 60_000 : 0;
  if (ms) resting.set(p, { until: Date.now() + ms, reason: err.message });
}

async function firstSuccess<T>(attempt: (p: LlmProvider) => Promise<T>, only?: LlmProvider[], ignorePin = false): Promise<T & { provider: LlmProvider }> {
  const configured = ignorePin ? llmKeyed() : llmProviders();
  // A caller's list is tried in ITS order (e.g. "Sarvam first, then Gemini"); otherwise the configured order.
  const listed = only?.length ? only.filter((p, i) => configured.includes(p) && only.indexOf(p) === i) : configured;
  if (!listed.length) throw new AppError(LLM_NOT_CONFIGURED, 400);
  const isResting = (p: LlmProvider) => (resting.get(p)?.until ?? 0) > Date.now();
  const providers = [...listed.filter((p) => !isResting(p)), ...listed.filter(isResting)];
  let first: AppError | null = null;
  for (const [i, p] of providers.entries()) {
    try {
      const out = { ...(await attempt(p)), provider: p };
      resting.delete(p);
      return out;
    } catch (e) {
      const err = llmError(e);
      rest(p, err);
      first ??= err;
      if (i < providers.length - 1) console.warn(`[llm] ${info(p).name} failed, trying ${info(providers[i + 1]).name}: ${err.message}`);
    }
  }
  throw first!;
}

/**
 * One tiny request to a provider with its configured model (Settings → AI providers → Test). Says plainly whether
 * it works: no credit, rejected key, model not available, rate limited or unreachable.
 */
export async function testProvider(p: LlmProvider): Promise<{ ok: true; model: string; ms: number } | { ok: false; error: string; status: number }> {
  if (!process.env[info(p).env]?.trim()) return { ok: false, error: `No ${info(p).name} key is set.`, status: 400 };
  const started = Date.now();
  try {
    const r = await callText(p, { system: "You are a connection check. Reply with the single word OK.", prompt: "OK?", maxTokens: 64 + THINKING_HEADROOM, timeoutMs: 25_000, effort: "low" });
    resting.delete(p);
    return { ok: true, model: r.model, ms: Date.now() - started };
  } catch (e) {
    const err = llmError(e);
    rest(p, err);
    return { ok: false, error: err.message, status: err.status };
  }
}

// ------------------------------------------------------------------------------------------ text

/** `providers`: try only these (in configured priority order), e.g. one entry of providersFor(n). */
type TextOpts = { maxTokens?: number; timeoutMs?: number; providers?: LlmProvider[]; ignorePin?: boolean };

/** Plain-text completion; throws an AppError with a user-facing message when no provider answers. */
export async function completeOrThrow(system: string, prompt: string, opts: TextOpts = {}): Promise<{ text: string; provider: LlmProvider; model: string }> {
  const c: Call = { system, prompt, maxTokens: (opts.maxTokens ?? 1200) + THINKING_HEADROOM, timeoutMs: opts.timeoutMs ?? 60_000, effort: "low" };
  return firstSuccess(async (p) => {
    const r = await callText(p, c);
    if (!r.text) throw new AppError(`${info(p).name} returned an empty answer.`, 502);
    return { text: r.text, model: r.model };
  }, opts.providers, opts.ignorePin);
}

/** Plain-text completion that never throws: null when no AI key is configured or every provider failed. */
export async function complete(system: string, prompt: string, opts: TextOpts = {}): Promise<string | null> {
  if (!llmConfigured()) return null;
  try {
    return (await completeOrThrow(system, prompt, opts)).text;
  } catch (e) {
    console.warn(`[llm] completion failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

// ------------------------------------------------------------------------------------------ structured

/** JSON Schema for OpenAI/Gemini from a zod schema: no $schema key, `const` spelled as a one-value enum. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "$schema") continue;
      if (k === "const") out.enum = [x];
      else out[k] = walk(x);
    }
    return out;
  };
  return walk(z.toJSONSchema(schema, { target: "draft-2020-12", io: "output" })) as Record<string, unknown>;
}

/** OpenAI strict mode needs every object closed with all properties required. */
function strictCompatible(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.every(strictCompatible);
  if (!schema || typeof schema !== "object") return true;
  const s = schema as Record<string, unknown>;
  if (s.type === "object" && s.properties) {
    const keys = Object.keys(s.properties as object);
    const req = new Set((s.required as string[] | undefined) ?? []);
    if (s.additionalProperties !== false || keys.some((k) => !req.has(k))) return false;
  }
  return Object.values(s).every(strictCompatible);
}

function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(t);
  } catch {
    // A JSON object wrapped in a sentence (seen with JSON-mode-only providers).
    const i = t.indexOf("{");
    const j = t.lastIndexOf("}");
    if (i < 0 || j <= i) return undefined;
    try {
      return JSON.parse(t.slice(i, j + 1));
    } catch {
      return undefined;
    }
  }
}

const issuesOf = (error: z.ZodError) =>
  error.issues
    .slice(0, 6)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ");

/**
 * Sarvam: JSON-schema mode (falling back to json_object mode if the schema is refused), the schema
 * repeated in the system prompt as a JSON-only instruction, zod validation and one repair round
 * that shows the model its invalid answer and the validation issues.
 */
async function structuredSarvam<T extends z.ZodType>(schema: T, c: Call, json: NonNullable<Call["json"]>): Promise<{ data: z.infer<T>; model: string }> {
  const system = `${c.system}\n\nAnswer with a single JSON object only: no prose, no markdown, no code fences. It must validate against this JSON Schema:\n${JSON.stringify(json.schema)}`;
  let base = { maxTokens: c.maxTokens, timeoutMs: c.timeoutMs, effort: c.effort };
  let mode: "schema" | "object" = "schema";
  // sarvam-105b's reasoning counts toward max_tokens: an answer cut off mid-JSON is retried once with
  // low reasoning effort and a larger budget (the API documents no upper max_tokens; 32k fits its 128k context).
  const ask = async (prompt: string) => {
    try {
      return await askOnce(prompt);
    } catch (e) {
      if (!(e instanceof SarvamError) || e.code !== "length" || base.effort === "low") throw e;
      base = { ...base, effort: "low", maxTokens: Math.min(32_000, Math.max(base.maxTokens * 2, 24_000)) };
      return askOnce(prompt);
    }
  };
  const askOnce = async (prompt: string) => {
    if (mode === "schema") {
      try {
        return await sarvamChat(system, prompt, { ...base, json: { ...json, strict: strictCompatible(json.schema) } });
      } catch (e) {
        // A schema feature the endpoint does not accept: plain JSON mode plus the instruction above.
        if (!(e instanceof SarvamError) || e.status !== 400) throw e;
        mode = "object";
      }
    }
    return sarvamChat(system, prompt, { ...base, json: true });
  };
  const first = await ask(c.prompt);
  const raw = parseJson(first.text);
  let parsed = schema.safeParse(raw);
  if (parsed.success) return { data: parsed.data as z.infer<T>, model: first.model };
  const repair = `${c.prompt}\n\n---\nYour previous answer did not validate (${raw === undefined ? "not valid JSON" : issuesOf(parsed.error)}). Previous answer:\n${first.text.slice(0, 8000)}\n\nReturn the corrected JSON object only.`;
  const second = await ask(repair);
  parsed = schema.safeParse(parseJson(second.text));
  if (!parsed.success) throw new AppError("Sarvam returned an answer in an unexpected format. Try again.", 502);
  return { data: parsed.data as z.infer<T>, model: second.model };
}

/**
 * Schema-constrained output. Claude uses structured outputs via the SDK; OpenAI and Gemini get the
 * JSON Schema and their answer is validated with the zod schema; Sarvam gets JSON mode with one
 * repair retry (structuredSarvam). `providers` pins the attempt to a subset (see providersFor). Throws AppError.
 */
export async function structured<T extends z.ZodType>(
  schema: T,
  system: string,
  prompt: string,
  opts: { maxTokens?: number; effort?: LlmEffort; timeoutMs?: number; name?: string; providers?: LlmProvider[]; ignorePin?: boolean } = {},
): Promise<{ data: z.infer<T>; model: string; provider: LlmProvider }> {
  const c: Call = { system, prompt, maxTokens: opts.maxTokens ?? 16000, timeoutMs: opts.timeoutMs ?? 180_000, effort: opts.effort ?? "medium" };
  let json: Call["json"];
  return firstSuccess(async (p) => {
    if (p === "anthropic") {
      const r = await callAnthropic(c, schema);
      return { data: r.parsed as z.infer<T>, model: r.model };
    }
    json ??= { name: (opts.name ?? "result").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64), schema: jsonSchemaOf(schema) };
    // `effort` only reaches Claude (OpenAI/Gemini reasoning params are model-specific and 400 on
    // non-reasoning models), so their default reasoning gets the same headroom as text replies.
    const oc: Call = { ...c, json, maxTokens: c.maxTokens + THINKING_HEADROOM };
    if (p === "sarvam") return structuredSarvam(schema, oc, json);
    const r = p === "openai" ? await callOpenAi(oc) : await callGemini(oc);
    const parsed = schema.safeParse(parseJson(r.text));
    if (!parsed.success) throw new AppError(`${info(p).name} returned an answer in an unexpected format. Try again.`, 502);
    return { data: parsed.data as z.infer<T>, model: r.model };
  }, opts.providers, opts.ignorePin);
}
