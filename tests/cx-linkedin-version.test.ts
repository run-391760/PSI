import assert from "node:assert/strict";
import { test } from "node:test";
import { isLinkedInVersionError, linkedInVersion, linkedInVersionCandidates, linkedInVersionFor, resetLinkedInVersion } from "../src/lib/cx/linkedin-version";

const dec = new Date("2026-12-14T10:00:00Z");

test("LinkedIn version: two months back by default, env override, candidates walk back a year", () => {
  delete process.env.LINKEDIN_API_VERSION;
  resetLinkedInVersion();
  assert.equal(linkedInVersionFor(dec, 0), "202612");
  assert.equal(linkedInVersionFor(new Date("2026-01-20T00:00:00Z"), 2), "202511", "crosses the year");
  assert.equal(linkedInVersion(dec), "202610");
  process.env.LINKEDIN_API_VERSION = "202509";
  try {
    assert.equal(linkedInVersion(dec), "202509");
  } finally {
    delete process.env.LINKEDIN_API_VERSION;
  }
  const c = linkedInVersionCandidates("202610", dec);
  assert.deepEqual(c.slice(0, 3), ["202611", "202609", "202608"]);
  assert.equal(c.length, 11);
  assert.ok(!c.includes("202610"));
});

test("LinkedIn version errors are recognised, other errors are not", () => {
  assert.ok(isLinkedInVersionError(400, '{"message":"Requested version 20250901 is not active","status":426}'));
  assert.ok(isLinkedInVersionError(426, ""));
  assert.ok(isLinkedInVersionError(400, "NONEXISTENT_VERSION"));
  assert.ok(!isLinkedInVersionError(403, "Not enough permissions to access: partnerApiPostsExternal"));
  assert.ok(!isLinkedInVersionError(401, "Invalid access token"));
});

test("a retired LinkedIn version is replaced by the first recent one LinkedIn accepts, and remembered", async () => {
  delete process.env.LINKEDIN_API_VERSION;
  resetLinkedInVersion();
  const li = await import("../src/lib/cx/inbox/linkedin");
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  const ok = linkedInVersionCandidates(linkedInVersion())[3]; // LinkedIn only serves an older month
  globalThis.fetch = (async (_url: string, init: { headers: Record<string, string> }) => {
    const v = init.headers["LinkedIn-Version"];
    seen.push(v);
    if (v !== ok) return new Response(JSON.stringify({ message: `Requested version ${v}01 is not active`, status: 426 }), { status: 426 });
    return new Response(JSON.stringify({ logoV2: { "original~": { elements: [{ identifiers: [{ identifier: "https://media.licdn.com/logo.png" }] }] } } }), { status: 200 });
  }) as unknown as typeof fetch;
  try {
    assert.equal(await li.organizationLogo("urn:li:organization:991322", "tok"), "https://media.licdn.com/logo.png");
    assert.equal(seen.at(-1), ok);
    assert.equal(linkedInVersion(), ok, "remembered for later calls");
    seen.length = 0;
    await li.organizationLogo("urn:li:organization:991322", "tok");
    assert.deepEqual(seen, [ok], "next call goes straight to the accepted version");
  } finally {
    globalThis.fetch = realFetch;
    resetLinkedInVersion();
  }
});
