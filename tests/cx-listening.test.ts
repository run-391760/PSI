import assert from "node:assert/strict";
import { test } from "node:test";

const c = await import("../src/lib/cx/listening/connectors");
const s = await import("../src/lib/cx/listening/sources");
const sp = await import("../src/lib/cx/listening/spikes");
const a = await import("../src/lib/cx/listening/analytics");

// Fixtures follow the real response shapes of each API (trimmed).

test("Google News RSS → mentions", () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>
  <item><title>Acme recalls widgets after fire reports - Reuters</title><link>https://news.google.com/rss/articles/abc?oc=5</link>
  <guid isPermaLink="false">CBMiabc</guid><pubDate>Mon, 21 Sep 2026 14:05:00 GMT</pubDate>
  <description>&lt;a href="https://news.google.com/x"&gt;Acme recalls widgets after fire reports&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;Reuters&lt;/font&gt;</description>
  <source url="https://www.reuters.com">Reuters</source></item>
  <item><title>Dup - X</title><link>https://news.google.com/rss/articles/abc2</link><guid>CBMiabc</guid><pubDate>Mon, 21 Sep 2026 14:05:00 GMT</pubDate></item>
  </channel></rss>`;
  const r = c.mapNewsRss(xml);
  assert.equal(r.length, 1);
  assert.equal(r[0].source, "news");
  assert.equal(r[0].title, "Acme recalls widgets after fire reports");
  assert.equal(r[0].author, "Reuters");
  assert.equal(r[0].authorHandle, "www.reuters.com");
  assert.equal(r[0].externalId, "CBMiabc");
  assert.equal(r[0].publishedAt, "2026-09-21T14:05:00.000Z");
});

test("Hacker News Algolia hits → mentions (story + comment)", () => {
  const r = c.mapHackerNews({
    hits: [
      { objectID: "41000001", title: "Show HN: Acme CLI", url: "https://acme.dev", author: "pg", points: 120, num_comments: 45, created_at: "2026-09-20T10:00:00.000Z", story_text: null },
      { objectID: "41000002", comment_text: "Acme&#x27;s pricing is <i>terrible</i>", story_title: "Acme raises prices", author: "dang", created_at: "2026-09-20T11:00:00.000Z" },
      { title: "no id" },
    ],
  });
  assert.equal(r.length, 2);
  assert.deepEqual(r[0].engagement, { points: 120, comments: 45 });
  assert.equal(r[0].url, "https://news.ycombinator.com/item?id=41000001");
  assert.equal(r[0].body, "https://acme.dev");
  assert.equal(r[1].title, "Comment on: Acme raises prices");
  assert.equal(r[1].body, "Acme's pricing is terrible");
});

test("Mastodon statuses → mentions", () => {
  const r = c.mapMastodon([
    { id: "1131", uri: "https://fosstodon.org/users/jo/statuses/1131", url: "https://fosstodon.org/@jo/1131", created_at: "2026-09-20T09:00:00.000Z", language: "de", content: "<p>Neues <a href='x'>#acme</a> Update</p>", favourites_count: 3, reblogs_count: 1, replies_count: 0, account: { acct: "jo@fosstodon.org", display_name: "Jo", followers_count: 812 } },
    { id: "9", created_at: "2026-09-20T09:00:00.000Z", content: "hi", account: { acct: "local", display_name: "" } },
  ]);
  assert.equal(r[0].externalId, "https://fosstodon.org/users/jo/statuses/1131");
  assert.equal(r[0].body, "Neues #acme Update");
  assert.equal(r[0].authorHandle, "@jo@fosstodon.org");
  assert.equal(r[0].authorFollowers, 812);
  assert.equal(r[0].language, "de");
  assert.deepEqual(r[0].engagement, { likes: 3, reposts: 1, replies: 0 });
  assert.equal(r[1].authorHandle, "@local@mastodon.social");
  assert.equal(r[1].externalId, "mastodon.social:9");
});

test("Apple customer reviews JSON → mentions (skips app entry)", () => {
  const r = c.mapAppStore(
    {
      feed: {
        entry: [
          { id: { label: "app" }, title: { label: "Acme" } },
          { author: { name: { label: "Dr ian" } }, updated: { label: "2026-09-27T07:16:58-07:00" }, "im:rating": { label: "1" }, id: { label: "14599711637" }, title: { label: "Crashes" }, content: { label: "Crashes on launch" }, "im:voteCount": { label: "2" } },
        ],
      },
    },
    "6448311069",
    "gb",
  );
  assert.equal(r.length, 1);
  assert.equal(r[0].externalId, "6448311069:14599711637");
  assert.equal(r[0].publishedAt, "2026-09-27T14:16:58.000Z");
  assert.deepEqual(r[0].engagement, { rating: 1, votes: 2 });
  assert.equal(r[0].country, "GB");
  assert.equal(c.mapAppStore({ feed: { entry: [] } }, "1").length, 0);
});

test("Reddit listing → mentions", () => {
  const r = c.mapReddit({ data: { children: [{ kind: "t3", data: { name: "t3_abc", id: "abc", title: "Acme support ignored me", selftext: "Three weeks", author: "u1", subreddit_name_prefixed: "r/acme", permalink: "/r/acme/comments/abc/x/", created_utc: 1790000000, score: 42, num_comments: 7 } }] } });
  assert.equal(r[0].externalId, "t3_abc");
  assert.equal(r[0].title, "r/acme: Acme support ignored me");
  assert.equal(r[0].url, "https://www.reddit.com/r/acme/comments/abc/x/");
  assert.equal(r[0].publishedAt, new Date(1790000000 * 1000).toISOString());
  assert.deepEqual(r[0].engagement, { score: 42, comments: 7 });
});

test("YouTube search + commentThreads → mentions", () => {
  const v = c.mapYouTubeSearch({ items: [{ id: { kind: "youtube#video", videoId: "vid1" }, snippet: { publishedAt: "2026-09-19T08:00:00Z", channelId: "UC1", title: "Acme review &amp; test", description: "d", channelTitle: "Tech" } }, { id: { kind: "youtube#channel", channelId: "x" }, snippet: {} }] });
  assert.equal(v.length, 1);
  assert.equal(v[0].externalId, "video:vid1");
  assert.equal(v[0].title, "Acme review & test");
  const cm = c.mapYouTubeComments({ items: [{ id: "th1", snippet: { videoId: "vid1", totalReplyCount: 2, topLevelComment: { id: "cm1", snippet: { authorDisplayName: "@bob", authorChannelId: { value: "UC2" }, textOriginal: "Love Acme", likeCount: 5, publishedAt: "2026-09-19T09:00:00Z" } } } }] }, "Acme review");
  assert.equal(cm[0].externalId, "comment:cm1");
  assert.equal(cm[0].url, "https://www.youtube.com/watch?v=vid1&lc=cm1");
  assert.deepEqual(cm[0].engagement, { likes: 5, replies: 2 });
});

test("Bluesky searchPosts → mentions", () => {
  const r = c.mapBluesky({ posts: [{ uri: "at://did:plc:xyz/app.bsky.feed.post/3kabc", cid: "c", author: { handle: "jo.bsky.social", displayName: "Jo", followersCount: 99 }, record: { text: "acme is down again", createdAt: "2026-09-20T12:00:00.000Z", langs: ["en-US"] }, likeCount: 4, repostCount: 0, replyCount: 1 }] });
  assert.equal(r[0].url, "https://bsky.app/profile/jo.bsky.social/post/3kabc");
  assert.equal(r[0].language, "en");
  assert.equal(r[0].authorFollowers, 99);
});

test("Monid Reddit → mentions, tolerant across provider field names", () => {
  // snake_case shape (reddit-native naming), wrapped in { items: [...] }
  const a = c.mapMonidReddit({ items: [{ id: "abc", title: "Acme support ignored me", selftext: "Three weeks", author: "u1", subreddit: "acme", permalink: "/r/acme/comments/abc/x/", created_utc: 1790000000, score: 42, num_comments: 7 }] });
  assert.equal(a[0].externalId, "t3_abc", "bare ids are normalised to Reddit fullnames so they de-dupe with the official connector");
  assert.equal(a[0].title, "r/acme: Acme support ignored me");
  assert.equal(a[0].url, "https://www.reddit.com/r/acme/comments/abc/x/");
  assert.equal(a[0].authorHandle, "u/u1");
  assert.equal(a[0].publishedAt, new Date(1790000000 * 1000).toISOString());
  assert.deepEqual(a[0].engagement, { score: 42, comments: 7 });

  // camelCase shape, bare array, absolute URL, ISO timestamp, already-prefixed fullname
  const b = c.mapMonidReddit([{ name: "t3_xyz", title: "Parul fees", body: "text", username: "u/bob", subredditNamePrefixed: "r/india", url: "https://www.reddit.com/r/india/comments/xyz/", createdAt: "2026-11-02T10:00:00Z", ups: 5, numComments: 2 }]);
  assert.equal(b[0].externalId, "t3_xyz", "an existing fullname is left alone");
  assert.equal(b[0].url, "https://www.reddit.com/r/india/comments/xyz/");
  assert.equal(b[0].authorHandle, "u/bob", "a u/ prefix is not doubled");
  assert.deepEqual(b[0].engagement, { score: 5, comments: 2 });

  // VERIFIED shape from a real apify /practicaltools/apify-reddit-api run (10 Dec 2026): note the
  // camelCase communityName / upVotes / numberOfComments, which differ from Reddit's own naming.
  const real = c.mapMonidReddit([
    { id: "t3_1ygsv5i", parsedId: "1ygsv5i", url: "https://www.reddit.com/r/THE_CHARUSAT/comments/1ygsv5i/helpp/", username: "fragileone1210", title: "Helpp", communityName: "r/THE_CHARUSAT", parsedCommunityName: "THE_CHARUSAT", body: "rn I'm studying in parul university", numberOfComments: 3, upVotes: 1, isAd: false, createdAt: "2026-12-09T15:35:16.000Z", dataType: "post" },
    { id: "t3_ad1", title: "Promoted", communityName: "r/x", isAd: true },
  ]);
  assert.equal(real.length, 1, "promoted posts are dropped");
  assert.equal(real[0].externalId, "t3_1ygsv5i");
  assert.equal(real[0].title, "r/THE_CHARUSAT: Helpp");
  assert.equal(real[0].author, "fragileone1210");
  assert.equal(real[0].authorHandle, "u/fragileone1210");
  assert.equal(real[0].url, "https://www.reddit.com/r/THE_CHARUSAT/comments/1ygsv5i/helpp/");
  assert.equal(real[0].publishedAt, "2026-12-09T15:35:16.000Z");
  assert.deepEqual(real[0].engagement, { score: 1, comments: 3 }, "upVotes/numberOfComments are read");

  // { data: { ... } } row wrapper, and rows with no usable id are dropped
  const d = c.mapMonidReddit({ results: [{ data: { post_id: "p1", title: "t" } }, { title: "no id" }] });
  assert.equal(d.length, 1);
  assert.equal(d[0].externalId, "t3_p1");
  // a comments ARRAY must not be mistaken for a count
  const e = c.mapMonidReddit([{ id: "k", comments: [{ body: "hi" }] }]);
  assert.deepEqual(e[0].engagement, {});
  assert.deepEqual(c.mapMonidReddit(null), [], "no output is not an error");
});

test("Instagram hashtag recent_media → mentions (no author/comments, counts only)", () => {
  const r = c.mapInstagramHashtag(
    { data: [{ id: "178xyz", caption: "Loving #paruluniversity campus", media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/x.jpg", permalink: "https://www.instagram.com/p/ABC/", timestamp: "2026-11-02T10:00:00+0000", like_count: 12, comments_count: 3 }] },
    "paruluniversity",
  );
  assert.equal(r[0].source, "instagram");
  assert.equal(r[0].externalId, "ig:178xyz");
  assert.equal(r[0].url, "https://www.instagram.com/p/ABC/");
  assert.equal(r[0].author, "#paruluniversity");
  assert.equal(r[0].authorHandle, null);
  assert.equal(r[0].body, "Loving #paruluniversity campus");
  assert.deepEqual(r[0].engagement, { likes: 12, comments: 3 });
  assert.equal(r[0].media?.[0].type, "image");
  // VIDEO media_type maps to a video item.
  const v = c.mapInstagramHashtag({ data: [{ id: "9", media_type: "VIDEO", media_url: "https://x/v.mp4", permalink: "https://www.instagram.com/p/V/" }] }, "tag");
  assert.equal(v[0].media?.[0].type, "video");
  // Instagram is a registered, non-strict listening source.
  assert.ok(s.LISTEN_SOURCES.includes("instagram"));
  assert.equal(s.STRICT_MATCH.instagram, false);
});

test("topic keyword rules, exclusions and queries", () => {
  assert.deepEqual(s.parseRule('acme AND (refund OR "late delivery")'), [["acme"], ["refund", "late delivery"]]);
  assert.ok(s.matchesTopic("Acme refund took weeks", ["acme AND (refund OR delay)"], []));
  assert.ok(!s.matchesTopic("Acme is great", ["acme AND (refund OR delay)"], []));
  assert.ok(!s.matchesTopic("Acmeville news", ["acme"], []), "whole words only");
  assert.ok(s.matchesTopic("loving #acme today", ["acme"], []));
  assert.ok(!s.matchesTopic("Acme careers: we're hiring", ["acme"], ["hiring"]));
  assert.equal(s.booleanQuery('acme AND (refund OR "late delivery")', ["jobs"]), 'acme (refund OR "late delivery") -jobs');
  assert.deepEqual(s.simpleQueries("acme AND (refund OR delay)"), ["acme refund", "acme delay"]);
  assert.deepEqual(s.hashtagsFor("Acme Corp OR acme"), ["acmecorp", "acme"]);
  assert.deepEqual(s.parseAppId("gb/284882215"), { country: "gb", id: "284882215" });
  assert.equal(s.parseAppId("abc"), null);
});

test("spike detection: z-score vs trailing baseline", () => {
  const now = new Date("2026-09-28T12:00:00Z");
  const H = 3600_000;
  const mk = (hoursAgo: number, neg = false) => ({ published_at: new Date(now.getTime() - hoursAgo * H).toISOString(), sentiment: neg ? "negative" : "neutral" });
  // 14 days of ~4 mentions/day, then 30 mentions (20 negative) in the last 24h.
  const rows = [];
  for (let d = 1; d <= 14; d++) for (let i = 0; i < 4; i++) rows.push(mk(d * 24 + 2 + i, i === 0));
  for (let i = 0; i < 30; i++) rows.push(mk(1 + i * 0.5, i < 20));
  const b = sp.bucketize(rows, now, 24, 14);
  assert.equal(b.length, 15);
  assert.equal(b[14].total, 30);
  assert.equal(b[0].total, 4);
  const r = sp.detectSpike(b, sp.DEFAULT_SPIKE_SETTINGS);
  assert.ok(r.ready);
  assert.equal(r.volume.mean, 4);
  assert.ok(r.volume.z > 10);
  assert.equal(r.kind, "both");
  assert.equal(r.severity, "critical");

  // Normal day: no trigger.
  const calm = sp.detectSpike(sp.bucketize(rows.slice(0, 56).concat([mk(2), mk(3), mk(4), mk(5)]), now, 24, 14), sp.DEFAULT_SPIKE_SETTINGS);
  assert.equal(calm.triggered, false);

  // Below minimum mentions: no trigger even with a big z.
  const tiny = sp.detectSpike([{ start: "", end: "", total: 0, negative: 0 }, { start: "", end: "", total: 0, negative: 0 }, { start: "", end: "", total: 0, negative: 0 }, { start: "", end: "", total: 3, negative: 0 }], sp.DEFAULT_SPIKE_SETTINGS);
  assert.equal(tiny.triggered, false);

  // Coverage: windows before complete data are dropped → not ready (first fetch is never a spike).
  const early = sp.bucketize(rows, now, 24, 14, new Date(now.getTime() - 30 * H));
  assert.equal(early.length, 1);
  assert.equal(sp.detectSpike(early, sp.DEFAULT_SPIKE_SETTINGS).ready, false);
  assert.equal(sp.zScore(5, [0, 0, 0]).sd, 1);
});

test("dashboard aggregations and tokenization", () => {
  const base = { author_followers: null, author_handle: null, language: "en", intent: "other", title: "" };
  const rows = [
    { ...base, id: "1", topic_id: "a", source: "news", author: "Reuters", body: "Acme outage hits customers", published_at: "2026-09-27T10:00:00.000Z", sentiment: "negative" },
    { ...base, id: "2", topic_id: "a", source: "mastodon", author: "Jo", author_followers: 100, body: "Acme outage again, customers angry", published_at: "2026-09-28T10:00:00.000Z", sentiment: "negative" },
    { ...base, id: "3", topic_id: "b", source: "news", author: "Reuters", body: "Beta launches great product", published_at: "2026-09-28T11:00:00.000Z", sentiment: "positive" },
  ];
  const topics = [{ id: "a", name: "Acme", kind: "brand", keywords: ["acme"] }, { id: "b", name: "Beta", kind: "competitor", keywords: ["beta"] }];
  const sum = a.summary(rows);
  assert.equal(sum.mentions, 3);
  assert.equal(Math.round(sum.netSentiment!), -33);
  assert.equal(sum.reach, 100);
  const sov = a.shareOfVoice(rows, topics);
  assert.equal(sov[0].name, "Acme");
  assert.equal(Math.round(sov[0].share! * 100), 67);
  const trend = a.dailyTrend(rows, a.days("2026-09-28T23:00:00Z", 2));
  assert.deepEqual(trend.map((t) => t.mentions), [1, 2]);
  const terms = a.topTerms(rows, topics);
  assert.equal(terms[0].term, "customers");
  assert.ok(!terms.some((t) => t.term === "acme"));
  assert.equal(terms.find((t) => t.term === "outage")?.tone, "negative");
  assert.deepEqual(a.tokenize("The Acme's app https://x.y is 2026 BROKEN!"), ["acme", "app", "broken"]);
  assert.equal(a.topAuthors(rows).byMentions[0].author, "Reuters");
  assert.equal(a.delta(12, 3, 10), null);
});

test("own-subreddit posts are marked trusted so strict matching keeps them", () => {
  // A post in the brand's own subreddit that never spells the brand name out.
  const raw = [{ id: "t3_z1", title: "Embarrassing moment", body: "", communityName: "r/paruluniversity", username: "someone", createdAt: "2026-12-05T00:00:00Z" }];
  assert.equal(c.mapMonidReddit(raw)[0].trusted, undefined, "keyword-searched mentions are not trusted");
  assert.equal(c.mapMonidReddit(raw, { trusted: true })[0].trusted, true, "subreddit-feed mentions are");
});

test("Reddit fetch window is the smallest bucket that still reaches the last fetch", async () => {
  const { windowSince } = await import("../src/lib/cx/listening/monid-reddit");
  const now = Date.parse("2026-12-10T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
  // Never fetched: there is no floor to work from, so take everything.
  assert.equal(windowSince(null, now), "all");
  assert.equal(windowSince("not a date", now), "all");
  // A recent run only needs the newest posts.
  assert.equal(windowSince(ago(10 * MIN), now), "hour");
  // The half-hour pad is deliberate: 45 minutes ago needs more than an hour of cover, because Reddit
  // indexes posts late and anything missed is never looked for again.
  assert.equal(windowSince(ago(45 * MIN), now), "day");
  assert.equal(windowSince(ago(20 * HOUR), now), "day");
  assert.equal(windowSince(ago(3 * DAY), now), "week");
  assert.equal(windowSince(ago(20 * DAY), now), "month");
  assert.equal(windowSince(ago(200 * DAY), now), "year");
  assert.equal(windowSince(ago(900 * DAY), now), "all", "a very old last fetch falls back to everything");
});

test("Reddit comments get their parent post as a title", () => {
  const url = "https://www.reddit.com/r/paruluniversity/comments/1yary73/parul_university_online_mca_2026_batch_looking/19tjt4vrrfele/";
  assert.equal(c.parentPostTitle(url), "Parul university online mca 2026 batch looking");
  assert.equal(c.parentPostTitle("https://www.reddit.com/r/x/"), "", "a post permalink has no parent");

  const [m] = c.mapMonidReddit([{ id: "t1_19tjt4vrrfele", url, username: "someone", body: "fees?", communityName: "r/paruluniversity", createdAt: "2026-12-03T05:10:00Z", dataType: "comment", upVotes: 1, numberOfreplies: 2 }]);
  assert.equal(m.title, "r/paruluniversity: Comment on: Parul university online mca 2026 batch looking");
  assert.equal(m.externalId, "t1_19tjt4vrrfele", "comment fullnames are preserved, not forced to t3_");
  assert.deepEqual(m.engagement, { score: 1, replies: 2 });

  // A comment whose permalink gives nothing still says what it is rather than showing an empty title.
  const [bare] = c.mapMonidReddit([{ id: "t1_zz", url: "https://www.reddit.com/", body: "hi", dataType: "comment" }]);
  assert.equal(bare.title, "Comment");
});

test("X API v2 search → mentions (authors and media come from includes)", () => {
  const json = {
    data: [
      {
        id: "1801", author_id: "u1", text: "Parul University placements were solid this year", created_at: "2026-12-09T08:30:00.000Z", lang: "en",
        public_metrics: { retweet_count: 4, reply_count: 2, like_count: 31, quote_count: 1, impression_count: 9400 },
        attachments: { media_keys: ["m1", "m2"] },
      },
      { id: "1802", author_id: "ghost", text: "no expansion for this author", created_at: "2026-12-09T09:00:00.000Z", lang: "und", public_metrics: {} },
    ],
    includes: {
      users: [{ id: "u1", name: "Riya", username: "riya_v", verified: true, public_metrics: { followers_count: 820 } }],
      media: [
        { media_key: "m1", type: "photo", url: "https://pbs.twimg.com/media/a.jpg", alt_text: "campus" },
        { media_key: "m2", type: "video", preview_image_url: "https://pbs.twimg.com/p/b.jpg", variants: [{ content_type: "video/mp4", bit_rate: 320000, url: "https://video.twimg.com/lo.mp4" }, { content_type: "video/mp4", bit_rate: 2176000, url: "https://video.twimg.com/hi.mp4" }] },
      ],
    },
  };
  const [first, second] = c.mapX(json);
  assert.equal(first.source, "x");
  assert.equal(first.externalId, "1801");
  assert.equal(first.url, "https://x.com/riya_v/status/1801");
  assert.equal(first.author, "Riya");
  assert.equal(first.authorHandle, "@riya_v");
  assert.equal(first.authorFollowers, 820);
  assert.equal(first.authorVerified, true);
  assert.equal(first.language, "en");
  assert.deepEqual(first.engagement, { likes: 31, reposts: 4, replies: 2, quotes: 1, views: 9400 });
  assert.deepEqual(first.media?.[0], { type: "image", url: "https://pbs.twimg.com/media/a.jpg", preview: null, alt: "campus" });
  assert.equal(first.media?.[1].url, "https://video.twimg.com/hi.mp4", "the highest-bitrate mp4 variant wins");
  // A post whose author was not expanded still maps; "und" is X saying it does not know, not a language.
  assert.equal(second.author, "unknown");
  assert.equal(second.authorHandle, null);
  assert.equal(second.language, null);
  assert.deepEqual(second.engagement, {});
  assert.equal(c.mapX({}).length, 0);
});

test("X is a listening source with a label and strict matching", () => {
  assert.ok((s.LISTEN_SOURCES as readonly string[]).includes("x"));
  assert.equal(s.sourceLabel("x"), "X (Twitter)");
  assert.equal(s.STRICT_MATCH.x, true);
});

test("a Reddit fetch that stops short keeps what it already paid for", async () => {
  const { PartialFetchError } = c;
  const mentions = c.mapMonidReddit([{ id: "t3_a", title: "Parul University fees", body: "", communityName: "r/india", username: "u", createdAt: "2026-12-09T00:00:00Z" }]);
  const e = new PartialFetchError("Reddit: wallet is out of credit", mentions);
  assert.equal(e.mentions.length, 1, "the batch travels with the error instead of being discarded");
  assert.ok(e instanceof Error);
});

test("Monid Reddit job plan is deterministic, so a cursor into it survives across runs", async () => {
  const { planJobs } = await import("../src/lib/cx/listening/monid-reddit");
  const opts = { deep: true, time: "all", maxItems: 100, sorts: ["new", "top"], subreddits: ["paruluniversity"], maxQueries: 12 };
  const a1 = planJobs(["parul university", "piet"], opts);
  const a2 = planJobs(["parul university", "piet"], opts);
  // 2 queries x 2 sorts x 2 modes (posts, comments) + 1 subreddit x 2 sorts.
  assert.equal(a1.length, 10);
  assert.deepEqual(a1, a2, "same inputs, same plan — otherwise resuming would skip or repeat work");
  assert.equal(a1[0].trusted, false);
  assert.equal(a1.at(-1)?.trusted, true, "the brand's own subreddit is planned last, so a cap loses it last");
  assert.equal(a1[0].input.searchPosts, true);
  assert.equal(a1[1].input.searchComments, true, "posts and comments are separate calls");
  // A feed cannot be sorted by relevance, so it falls back to hot.
  assert.equal(planJobs([], { ...opts, sorts: ["relevance"] })[0].input.sort, "hot");
});

test("pending Monid run ids are kept until they are stale, and the list stays bounded", async () => {
  const { livePending } = await import("../src/lib/cx/listening/monid-reddit");
  const now = Date.parse("2026-12-10T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  assert.deepEqual(livePending(null, now), []);
  assert.deepEqual(livePending([{ id: "r1", at: ago(3_600_000) }], now), [{ id: "r1", at: ago(3_600_000) }]);
  assert.deepEqual(livePending([{ id: "old", at: ago(48 * 3_600_000) }], now), [], "a run nobody collected in a day is lost, not polled forever");
  assert.equal(livePending([{ id: "r", at: "" }], now).length, 1, "an unparsable timestamp is kept rather than silently dropped");
  assert.equal(livePending(Array.from({ length: 80 }, (_, i) => ({ id: `r${i}`, at: ago(0) })), now).length, 40);
  assert.deepEqual(livePending([{ at: ago(0) }, "", { id: "ok", at: ago(0) }], now), [{ id: "ok", at: ago(0) }]);
});

test("X auth: a saved bearer token wins, consumer keys also count as configured", async () => {
  const { xAuthConfigured, forgetMintedXToken, xBearerToken } = await import("../src/lib/cx/x-auth");
  const saved = { b: process.env.X_BEARER_TOKEN, k: process.env.X_CONSUMER_KEY, s: process.env.X_CONSUMER_SECRET, a: process.env.X_API_KEY, as: process.env.X_API_SECRET };
  try {
    for (const n of ["X_BEARER_TOKEN", "X_CONSUMER_KEY", "X_CONSUMER_SECRET", "X_API_KEY", "X_API_SECRET"]) delete process.env[n];
    assert.equal(xAuthConfigured(), false);
    // X shows the bearer token once; the consumer pair is what stays readable in the portal, so it
    // has to be enough on its own or the channel looks unconfigured to its owner.
    process.env.X_CONSUMER_KEY = "ck";
    assert.equal(xAuthConfigured(), false, "half a pair is not a credential");
    process.env.X_CONSUMER_SECRET = "cs";
    assert.equal(xAuthConfigured(), true);
    delete process.env.X_CONSUMER_KEY;
    delete process.env.X_CONSUMER_SECRET;
    process.env.X_API_KEY = "ck";
    process.env.X_API_SECRET = "cs";
    assert.equal(xAuthConfigured(), true, "the portal's older API key / secret wording works too");
    process.env.X_BEARER_TOKEN = "  saved-token  ";
    assert.equal(await xBearerToken(), "saved-token", "a saved token is used as-is, never re-minted");
    assert.equal(forgetMintedXToken(), false, "and is never discarded on our own initiative");
    assert.equal(process.env.X_BEARER_TOKEN, "  saved-token  ");
    delete process.env.X_BEARER_TOKEN;
    delete process.env.X_API_KEY;
    delete process.env.X_API_SECRET;
    await assert.rejects(xBearerToken(), /X is not configured/);
  } finally {
    for (const [n, v] of [["X_BEARER_TOKEN", saved.b], ["X_CONSUMER_KEY", saved.k], ["X_CONSUMER_SECRET", saved.s], ["X_API_KEY", saved.a], ["X_API_SECRET", saved.as]] as const)
      if (v === undefined) delete process.env[n]; else process.env[n] = v;
  }
});

test("X counts as a configured channel from either credential", async () => {
  const { channelAvailable } = await import("../src/lib/cx/providers");
  const saved = { b: process.env.X_BEARER_TOKEN, k: process.env.X_CONSUMER_KEY, s: process.env.X_CONSUMER_SECRET };
  try {
    for (const n of ["X_BEARER_TOKEN", "X_CONSUMER_KEY", "X_CONSUMER_SECRET"]) delete process.env[n];
    assert.equal(channelAvailable("x"), false);
    process.env.X_CONSUMER_KEY = "ck";
    process.env.X_CONSUMER_SECRET = "cs";
    assert.equal(channelAvailable("x"), true);
  } finally {
    for (const [n, v] of [["X_BEARER_TOKEN", saved.b], ["X_CONSUMER_KEY", saved.k], ["X_CONSUMER_SECRET", saved.s]] as const)
      if (v === undefined) delete process.env[n]; else process.env[n] = v;
  }
});

test("topics can be fetched more often than hourly", async () => {
  const tq = await import("../src/lib/cx/listening/topic-query");
  const ids = tq.FETCH_FREQUENCIES.map((f) => f.id);
  assert.ok(ids.includes("15min") && ids.includes("30min"), "sub-hourly options exist");
  const now = new Date("2026-12-12T12:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  // isDue allows a five-minute margin so a run started slightly early still counts.
  assert.equal(tq.isDue("15min", ago(11), now), true, "11 minutes is within the margin of a 15-minute cycle");
  assert.equal(tq.isDue("15min", ago(5), now), false, "five minutes is too soon");
  assert.equal(tq.isDue("hourly", ago(20), now), false, "an hourly topic is untouched by the new options");
});
