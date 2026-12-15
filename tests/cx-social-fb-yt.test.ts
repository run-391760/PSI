import assert from "node:assert/strict";
import { test } from "node:test";
import { FB_DAILY, fbKind, fbValues } from "../src/lib/cx/social-analytics/facebook";
import { instagramDashboard, rateBase, type PostRow } from "../src/lib/cx/social-analytics/model";
import { analyticsRows, seconds, ytKind } from "../src/lib/cx/social-analytics/youtube";

test("Facebook post types and daily values (end_time is the end of the day measured)", () => {
  assert.equal(fbKind({ attachments: { data: [{ media_type: "photo" }] } }), "image");
  assert.equal(fbKind({ attachments: { data: [{ media_type: "album" }] } }), "carousel");
  assert.equal(fbKind({ status_type: "added_video" }), "video");
  assert.equal(fbKind({ attachments: { data: [{ media_type: "link" }] } }), "article");
  assert.equal(fbKind({ message: "hi" }), "text");
  assert.deepEqual(fbValues({ data: [{ values: [{ value: 12, end_time: "2026-12-10T08:00:00+0000" }, { value: { a: 1 }, end_time: "2026-12-11T08:00:00+0000" }] }] }), [{ day: "2026-12-09", value: 12 }]);
  // Current metric names only (Meta retired page_impressions* and page_fans in 2025).
  assert.ok(FB_DAILY.every(([m]) => !/page_impressions|page_fans/.test(m)));
});

test("YouTube durations, Shorts and Analytics rows", () => {
  assert.equal(seconds("PT1H2M3S"), 3723);
  assert.equal(seconds("PT45S"), 45);
  assert.equal(seconds("P1DT1S"), 86401);
  assert.equal(seconds("nope"), null);
  assert.equal(ytKind(59), "short");
  assert.equal(ytKind(600), "video");
  assert.equal(ytKind(null), "video");
  assert.deepEqual(analyticsRows({ columnHeaders: [{ name: "day" }, { name: "views" }], rows: [["2026-12-01", 10]] }), [{ day: "2026-12-01", views: 10 }]);
  assert.deepEqual(analyticsRows({ columnHeaders: [{ name: "day" }] }), []);
});

test("engagement rate base per network, and insights Meta refused read as unknown, not 0", () => {
  assert.equal(rateBase("linkedin"), "impressions");
  assert.equal(rateBase("youtube"), "views");
  assert.equal(rateBase("facebook"), "reach");
  const p = (o: Partial<PostRow>): PostRow => ({ post_id: "1", account_id: "a", kind: "video", caption: "", media_url: null, thumb_url: null, permalink: null, published_at: "2026-12-10T10:00:00Z", likes: 10, comments: 2, saves: null, shares: null, reach: null, views: null, interactions: null, replies: null, taps_forward: null, taps_back: null, exits: null, follows: null, profile_visits: null, tags: [], ...o } as PostRow);
  const r = { from: "2026-12-09", to: "2026-12-15" };
  const noInsights = instagramDashboard([p({})], [], r, "instagram");
  assert.equal(noInsights.kpis.reach, null);
  assert.equal(noInsights.kpis.views, null);
  assert.equal(noInsights.postsOverview.saves, null);
  assert.equal(noInsights.kpis.engagement, 12);
  const yt = instagramDashboard([p({ views: 400 })], [], r, "youtube");
  assert.equal(yt.kpis.engagementRate, 3);
});
