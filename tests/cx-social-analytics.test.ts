import assert from "node:assert/strict";
import { test } from "node:test";
import { insightValues, kindOf, navigation } from "../src/lib/cx/social-analytics/collect";
import { intervals, liKind, pageViews } from "../src/lib/cx/social-analytics/linkedin";
import { comparisonRow, daysOf, engagementOf, instagramDashboard, previousRange, toCsv, type DailyRow, type PostRow } from "../src/lib/cx/social-analytics/model";

const post = (o: Partial<PostRow>): PostRow => ({
  post_id: "p", account_id: "a", kind: "image", caption: "", media_url: null, thumb_url: null, permalink: null, published_at: "2026-12-10T10:00:00Z",
  likes: null, comments: null, saves: null, shares: null, reach: null, views: null, interactions: null, replies: null, taps_forward: null, taps_back: null,
  exits: null, follows: null, profile_visits: null, tags: [], ...o,
});
const day = (o: Partial<DailyRow>): DailyRow => ({ account_id: "a", day: "2026-12-10", followers: null, following: null, media_count: null, reach: null, views: null, accounts_engaged: null, interactions: null, profile_views: null, followers_gained: null, ...o });
const R = { from: "2026-12-09", to: "2026-12-15" };

test("Instagram: engagement, engagement rate on reach, stories, reels, most engaging content type", () => {
  const posts = [
    post({ post_id: "1", kind: "reel", likes: 1000, comments: 30, saves: 20, shares: 100, reach: 20000, views: 50000, published_at: "2026-12-10T08:00:00Z" }),
    post({ post_id: "2", kind: "carousel", likes: 400, comments: 15, saves: 10, shares: 5, reach: 10000, views: 15000, published_at: "2026-12-12T08:00:00Z" }),
    post({ post_id: "3", kind: "image", likes: 100, comments: 5, saves: 0, shares: 0, reach: 5806, views: 5292, published_at: "2026-12-14T08:00:00Z" }),
    post({ post_id: "s1", kind: "story", reach: 900, views: 1000, replies: 1, taps_forward: 50, exits: 5, published_at: "2026-12-13T08:00:00Z" }),
    post({ post_id: "old", kind: "image", likes: 9999, published_at: "2026-11-01T08:00:00Z" }),
  ];
  const daily = [day({ day: "2026-12-09", followers: 14381, followers_gained: 10 }), day({ day: "2026-12-15", followers: 14457, followers_gained: 66 })];
  const d = instagramDashboard(posts, daily, R);
  assert.equal(d.kpis.posts, 3);
  assert.equal(d.kpis.stories, 1);
  assert.equal(d.kpis.engagement, 1150 + 430 + 105); // likes + comments + saves + shares
  assert.equal(d.kpis.reach, 35806);
  assert.equal(d.kpis.engagementRate, Math.round((1685 / 35806) * 10000) / 100);
  assert.equal(d.kpis.followers, 14457);
  assert.equal(d.kpis.followersAdded, 76);
  assert.equal(d.postsOverview.reels, 1);
  assert.equal(d.postsOverview.reelViews, 50000);
  assert.equal(d.storiesOverview.tapsForward, 50);
  assert.equal(d.bestType?.label, "Reel");
  assert.equal(d.topPost?.post_id, "1");
  assert.equal(d.series.length, 7);
  assert.equal(d.series.find((x) => x.date === "2026-12-12")?.carousels, 1);
});

test("LinkedIn: engagement includes clicks and the rate is on impressions (the reference's 97 / 605 = 16.03 %)", () => {
  const posts = [
    post({ post_id: "a", kind: "video", likes: 19, comments: 0, shares: 4, clicks: 32, impressions: 400, published_at: "2026-12-10T08:00:00Z" }),
    post({ post_id: "b", kind: "image", likes: 9, comments: 3, shares: 1, clicks: 29, impressions: 205, published_at: "2026-12-11T08:00:00Z" }),
  ];
  const d = instagramDashboard(posts, [day({ day: "2026-12-09", followers_gained: 20, extra: { allPageViews: 30, aboutPageViews: 1 } }), day({ day: "2026-12-10", followers: 4049, followers_gained: 13, extra: { allPageViews: 19 } })], R, "linkedin");
  assert.equal(d.kpis.engagement, 97);
  assert.equal(d.kpis.impressions, 605);
  assert.equal(d.kpis.engagementRate, 16.03);
  assert.equal(d.kpis.mostEngagedOn, "2026-12-10");
  assert.equal(d.kpis.mostFollowedOn, "2026-12-09");
  assert.equal(d.kpis.followersAdded, 33);
  assert.equal(d.pageViews.allPageViews, 49);
  assert.equal(d.bestType?.label, "Video");
});

test("comparison: likes + comments, engagement as % of followers, change vs the previous period", () => {
  const acc = { account_id: "c", username: "rival", name: "Rival", avatar: "", own: false };
  const posts = [post({ account_id: "c", likes: 900, comments: 100, published_at: "2026-12-12T08:00:00Z" }), post({ account_id: "c", likes: 400, comments: 100, published_at: "2026-12-05T08:00:00Z" })];
  const daily = [day({ account_id: "c", day: "2026-12-02", followers: 9900 }), day({ account_id: "c", day: "2026-12-15", followers: 10000 })];
  const row = comparisonRow(acc, posts, daily, R);
  assert.equal(row.engagement, 1000);
  assert.equal(row.er, 10);
  assert.equal(row.change.engagement, 100);
  assert.deepEqual(previousRange(R), { from: "2026-12-02", to: "2026-12-08" });
  assert.equal(daysOf(R).length, 7);
});

test("Graph helpers: media kinds, insight values and story navigation", () => {
  assert.equal(kindOf({ media_type: "VIDEO", media_product_type: "REELS" }), "reel");
  assert.equal(kindOf({ media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" }), "carousel");
  assert.equal(kindOf({ media_type: "IMAGE", media_product_type: "STORY" }), "story");
  assert.deepEqual(insightValues({ data: [{ name: "reach", total_value: { value: 120 } }, { name: "views", values: [{ value: 3 }, { value: 7 }] }] }), { reach: 120, views: 7 });
  assert.deepEqual(navigation({ data: [{ name: "navigation", total_value: { breakdowns: [{ results: [{ dimension_values: ["tap_forward"], value: 9 }, { dimension_values: ["tap_back"], value: 2 }, { dimension_values: ["tap_exit"], value: 1 }] }] } }] }), { tapsForward: 9, tapsBack: 2, exits: 1 });
});

test("LinkedIn helpers: page views by section, post types, time intervals; CSV quoting", () => {
  assert.deepEqual(pageViews({ totalPageStatistics: { views: { allPageViews: { pageViews: 49, uniquePageViews: 14 }, aboutPageViews: { pageViews: 1 } } } }), { allPageViews: 49, "allPageViews.unique": 14, aboutPageViews: 1 });
  assert.equal(liKind({ content: { media: { id: "urn:li:video:1" } } }), "video");
  assert.equal(liKind({ content: { multiImage: {} } }), "carousel");
  assert.equal(liKind({}), "text");
  assert.equal(intervals(1, 2), "timeIntervals=(timeRange:(start:1,end:2),timeGranularityType:DAY)");
  assert.equal(engagementOf({ likes: 1, comments: 2, saves: null, shares: 3, clicks: 4 }), 10);
  assert.equal(toCsv([{ a: 'x, "y"', b: ["t1", "t2"] }]), 'a,b\n"x, ""y""",t1, t2'.replace("t1, t2", '"t1, t2"'));
});
