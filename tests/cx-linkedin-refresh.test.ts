import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const KEYS = ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_REFRESH_TOKEN", "LINKEDIN_ACCESS_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
const warn = console.warn;
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  console.warn = () => {};
});
afterEach(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  globalThis.fetch = realFetch;
  console.warn = warn;
});

const mod = () => import(`../src/lib/cx/inbox/linkedin-refresh?${Math.random()}`);

test("refreshing is off until the whole trio is configured", async () => {
  const { linkedinRefreshable } = await mod();
  assert.equal(linkedinRefreshable(), false);
  process.env.LINKEDIN_CLIENT_ID = "id";
  process.env.LINKEDIN_CLIENT_SECRET = "secret";
  assert.equal(linkedinRefreshable(), false, "a partial trio must not look ready");
  process.env.LINKEDIN_REFRESH_TOKEN = "refresh";
  assert.equal(linkedinRefreshable(), true);
});

test("a refused refresh returns null rather than throwing", async () => {
  process.env.LINKEDIN_CLIENT_ID = "id";
  process.env.LINKEDIN_CLIENT_SECRET = "secret";
  process.env.LINKEDIN_REFRESH_TOKEN = "expired";
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error_description: "refresh token expired" }), { status: 400, headers: { "content-type": "application/json" } })) as typeof fetch;
  const { refreshLinkedInToken } = await mod();
  // The caller surfaces LinkedIn's own error instead; a dead refresh token needs a human, not a retry.
  assert.equal(await refreshLinkedInToken(), null);
});

test("concurrent refreshes share one exchange, so the token is spent once", async () => {
  process.env.LINKEDIN_CLIENT_ID = "id";
  process.env.LINKEDIN_CLIENT_SECRET = "secret";
  process.env.LINKEDIN_REFRESH_TOKEN = "refresh";
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return new Response(JSON.stringify({ access_token: "fresh" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const { refreshLinkedInToken } = await mod();
  // setAppCredential needs a database; the exchange itself is what matters here.
  const [a, b, c] = await Promise.all([refreshLinkedInToken(), refreshLinkedInToken(), refreshLinkedInToken()].map((p) => p.catch(() => "db")));
  assert.equal(calls, 1, "three channels failing together must not spend the refresh token three times");
  assert.deepEqual([a, b, c], [a, a, a], "all callers get the same outcome");
});
