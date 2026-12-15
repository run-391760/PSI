import assert from "node:assert/strict";
import { test } from "node:test";
import { mapInstagramBusinessDiscovery } from "../src/lib/cx/listening/instagram-discovery";
import { profileFetchable } from "../src/lib/cx/admin/pure/settings";

// Shape of Meta's Business Discovery answer.
const json = {
  business_discovery: {
    id: "1784", username: "rivaluni", name: "Rival University", followers_count: 20000, follows_count: 300, media_count: 812,
    profile_picture_url: "https://scontent.cdninstagram.com/p.jpg", website: "https://rival.example",
    media: { data: [
      { id: "1", caption: "Convocation day!", media_type: "IMAGE", media_url: "https://cdn/1.jpg", permalink: "https://www.instagram.com/p/1/", timestamp: "2026-12-14T10:00:00+0000", like_count: 900, comments_count: 40 },
      { id: "2", caption: "Campus tour", media_type: "VIDEO", thumbnail_url: "https://cdn/2.jpg", permalink: "https://www.instagram.com/p/2/", timestamp: "2026-12-07T10:00:00+0000", like_count: 300, comments_count: 20 },
      { id: "3", caption: "Admissions open", media_type: "IMAGE", media_url: "https://cdn/3.jpg", permalink: "https://www.instagram.com/p/3/", timestamp: "2026-11-30T10:00:00+0000", like_count: 600, comments_count: 30 },
    ] },
  },
};

test("Business Discovery: a competitor's posts become mentions, with stats for analysis", () => {
  const r = mapInstagramBusinessDiscovery(json, Date.UTC(2026, 11, 15));
  assert.equal(r.posts.length, 3);
  assert.equal(r.posts[0]!.externalId, "ig:1");
  assert.equal(r.posts[0]!.author, "@rivaluni");
  assert.deepEqual(r.posts[1]!.engagement, { likes: 300, comments: 20 });
  assert.equal(r.posts[1]!.media?.[0]?.type, "video");
  assert.equal(r.avatar, "https://scontent.cdninstagram.com/p.jpg");
  assert.equal(r.stats.followers, 20000);
  assert.equal(r.stats.avgLikes, 600);
  assert.equal(r.stats.avgComments, 30);
  assert.equal(r.stats.engagementRate, 3.15); // (600 + 30) / 20000
  assert.equal(r.stats.postsPerWeek, 1); // 3 posts over 2 weeks: 2 intervals / 2 weeks
  assert.equal(r.stats.topPost?.likes, 900);
  assert.equal(r.stats.lastPostAt, "2026-12-14T10:00:00.000Z");
});

test("Instagram profiles are readable once the brand's Instagram account is connected", () => {
  const k = { reddit: false, youtubeKey: false };
  assert.equal(profileFetchable("instagram", { ...k, instagram: false }, "rivaluni").ok, false);
  assert.equal(profileFetchable("instagram", { ...k, instagram: true }, "rivaluni").ok, true);
  assert.equal(profileFetchable("tiktok", { ...k, instagram: true }, "x").ok, false);
});
