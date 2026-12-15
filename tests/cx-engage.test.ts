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
