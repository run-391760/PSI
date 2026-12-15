import assert from "node:assert/strict";
import { test } from "node:test";
import { googleProblem, mapLocations, mapReview, needsTicket, parseReviewThread, parseStateProvider, reviewText, scopesFor, starLine, stateProvider } from "../src/lib/cx/google/model";

test("brand Google state round-trips and asks only for its own permission", () => {
  assert.deepEqual(parseStateProvider(stateProvider("gbp", "p1")), { purpose: "gbp", projectId: "p1" });
  assert.equal(parseStateProvider("google"), null);
  assert.ok(scopesFor("youtube").includes("https://www.googleapis.com/auth/youtube.force-ssl"));
  assert.ok(!scopesFor("youtube").some((s) => s.includes("business.manage")));
  assert.ok(scopesFor("gbp").includes("https://www.googleapis.com/auth/business.manage"));
});

test("a Business Profile review becomes one ticket thread with its stars", () => {
  const r = {
    name: "accounts/1/locations/2/reviews/abc", reviewer: { displayName: "Asha P" }, starRating: "FOUR",
    comment: "Great campus", createTime: "2026-12-10T10:00:00Z", updateTime: "2026-12-11T10:00:00Z",
  };
  const m = mapReview("accounts/1/locations/2", r, "https://maps.google.com/?cid=1")!;
  assert.equal(m.platform, "gbp");
  assert.equal(m.senderName, "Asha P");
  assert.equal(m.text, "Great campus\n★★★★☆ 4/5");
  assert.equal(m.thread.key, "gbr|accounts/1/locations/2/reviews/abc");
  assert.equal(m.thread.label, "Google review (4★)");
  assert.equal(m.messageId, "accounts/1/locations/2/reviews/abc@2026-12-11T10:00:00Z");
  assert.equal(parseReviewThread(m.thread.key), "accounts/1/locations/2/reviews/abc");
  assert.equal(parseReviewThread("lic|x|y"), null);
  assert.equal(mapReview("l", { name: "accounts/1/locations/2/reviews/z", reviewer: { isAnonymous: true }, starRating: "ONE" })!.text, "(Rating only, no written review.)\n★☆☆☆☆ 1/5");
  assert.equal(starLine(0), "");
});

test("answered reviews are skipped unless edited after the reply", () => {
  assert.equal(needsTicket({ updateTime: "2026-12-11T10:00:00Z" }), true);
  assert.equal(needsTicket({ updateTime: "2026-12-11T10:00:00Z", reviewReply: { updateTime: "2026-12-12T10:00:00Z" } }), false);
  assert.equal(needsTicket({ updateTime: "2026-12-13T10:00:00Z", reviewReply: { updateTime: "2026-12-12T10:00:00Z" } }), true);
});

test("translated reviews keep the original first", () => {
  assert.equal(reviewText("(Translated by Google) Very good\n\n(Original)\nबहुत अच्छा"), "बहुत अच्छा\n\n(Translated by Google) Very good");
  assert.equal(reviewText("  Plain  "), "Plain");
});

test("locations map to the v4 path reviews need", () => {
  const l = mapLocations("accounts/9", { locations: [
    { name: "locations/55", title: "Parul University", storefrontAddress: { addressLines: ["Waghodia"], locality: "Vadodara", administrativeArea: "Gujarat" }, metadata: { mapsUri: "https://maps.google.com/?cid=55" } },
    { name: "bad" },
  ] });
  assert.deepEqual(l, [{ path: "accounts/9/locations/55", title: "Parul University", address: "Waghodia, Vadodara, Gujarat", mapsUri: "https://maps.google.com/?cid=55" }]);
});

test("Google refusals read plainly", () => {
  assert.match(googleProblem(429, { error: { message: "Quota exceeded" } }), /approved/);
  assert.match(googleProblem(403, { error: { message: "My Business API has not been used in project 1" } }), /isn't enabled/);
});
