import assert from "node:assert/strict";
import { test } from "node:test";
import { engageSupport } from "../src/lib/cx/engage-support";
import { coveredSince } from "../src/lib/cx/listening/crisis";

test("engageSupport: what each network's API lets the brand do", () => {
  assert.deepEqual(engageSupport({ network: "youtube", id: "video:abc" }), { like: true, reply: true });
  const ytComment = engageSupport({ network: "youtube", id: "comment:xyz" });
  assert.equal(ytComment.like, false); // YouTube's API cannot like comments
  assert.equal(ytComment.reply, true);
  assert.equal(engageSupport({ network: "x", id: "1866000000000000000" }).like, true);
  assert.equal(engageSupport({ network: "linkedin", id: "urn:li:comment:(urn:li:activity:1,2)" }).like, true);
  assert.equal(engageSupport({ network: "facebook", id: "123_456" }).like, true);
  assert.equal(engageSupport({ network: "instagram", id: "ig:1" }).like, false);
  assert.equal(engageSupport({ network: "reddit", id: "t3_a" }).like, false);
});

test("crisis coverage: a small new source no longer resets the whole topic to 'learning'", () => {
  const day = 86_400_000;
  const now = Date.UTC(2026, 11, 15);
  // YouTube and news have weeks of history; X joined 2 days ago with a few mentions.
  const sources = [
    { start: now - 30 * day, count: 400 },
    { start: now - 20 * day, count: 120 },
    { start: now - 2 * day, count: 15 },
  ];
  assert.equal(coveredSince(sources), now - 20 * day);
  // A new source that brings most of the volume still waits for its history.
  assert.equal(coveredSince([{ start: now - 30 * day, count: 10 }, { start: now - day, count: 500 }]), now - day);
  assert.equal(coveredSince([]), null);
});

test("emotionCounts: emotions of AI-read conversations with their sentiment split, plus sarcasm and humor", async () => {
  const { emotionCounts } = await import("../src/lib/cx/reports/model");
  const r = emotionCounts([
    { sentiment: "positive", emotion: "pride", sarcasm: false, humor: false },
    { sentiment: "positive", emotion: "pride", sarcasm: false, humor: true },
    { sentiment: "negative", emotion: "frustration", sarcasm: true, humor: false },
    { sentiment: "neutral", emotion: null, sarcasm: null, humor: null },
  ]);
  assert.equal(r.scored, 3);
  assert.equal(r.unscored, 1);
  assert.deepEqual(r.emotions.map((e) => [e.emotion, e.count]), [["pride", 2], ["frustration", 1]]);
  assert.equal(r.sarcasm, 1);
  assert.equal(r.humor, 1);
});

test("public social threads get the brand voice, not the help-desk one", async () => {
  const { PUBLIC_THREAD, socialVoice } = await import("../src/lib/cx/insights/intelligence");
  for (const k of ["lip|urn:li:share:1", "lic|urn:li:share:1|urn:li:comment:(x,1)", "igc:123", "fbc:1_2"]) assert.ok(PUBLIC_THREAD.test(k), k);
  assert.ok(!PUBLIC_THREAD.test("email:abc"));
  const v = socialVoice("Parul University", "linkedin");
  assert.match(v, /25 to 45 words/);
  assert.match(v, /Do NOT offer help/);
});

test("AI routing: Ask AI goes to Sarvam first by default, then the other configured AIs; a choice can be changed", async () => {
  const { aiChoice, aiRoute } = await import("../src/lib/cx/ai-routing");
  const keys = ["SARVAM_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CX_AI_ASK", "CX_AI_SENTIMENT"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    process.env.SARVAM_API_KEY = "s"; process.env.GEMINI_API_KEY = "g";
    assert.equal(aiChoice("ask"), "sarvam");
    assert.deepEqual(aiRoute("ask"), ["sarvam", "gemini"]);
    assert.deepEqual(aiRoute("sentiment"), ["gemini", "sarvam"]);
    assert.equal(aiRoute("replies"), undefined); // automatic: the server's order
    process.env.CX_AI_SENTIMENT = "sarvam";
    assert.deepEqual(aiRoute("sentiment"), ["sarvam", "gemini"]);
    process.env.CX_AI_ASK = "nonsense";
    assert.equal(aiChoice("ask"), "sarvam"); // unknown value falls back to the default
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});
