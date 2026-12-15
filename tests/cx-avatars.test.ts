import assert from "node:assert/strict";
import { test } from "node:test";
import { photoUrl, socialProfilePhoto, xLargePhoto } from "../src/lib/cx/avatars";

test("photo URLs: https only, Reddit's escaped ampersands undone, X's 48px image upgraded", () => {
  assert.equal(photoUrl("https://styles.redditmedia.com/t5_2/icon.png?width=256&amp;s=abc"), "https://styles.redditmedia.com/t5_2/icon.png?width=256&s=abc");
  assert.equal(photoUrl("http://insecure.example/a.png"), null);
  assert.equal(photoUrl(""), null);
  assert.equal(photoUrl(undefined), null);
  assert.equal(xLargePhoto("https://pbs.twimg.com/profile_images/1/abc_normal.jpg"), "https://pbs.twimg.com/profile_images/1/abc_400x400.jpg");
});

test("tracked profile photos come from each network's own API, and never throw", async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (url: string) => {
    seen.push(String(url));
    if (url.includes("bsky.app")) return Response.json({ avatar: "https://cdn.bsky.app/img/avatar/plain/did/abc@jpeg" });
    if (url.includes("youtube/v3/channels")) return Response.json({ items: [{ snippet: { thumbnails: { medium: { url: "https://yt3.ggpht.com/m.jpg" } } } }] });
    return new Response("nope", { status: 500 });
  }) as typeof fetch;
  const saved = { yt: process.env.YOUTUBE_API_KEY, rid: process.env.REDDIT_CLIENT_ID, li: process.env.LINKEDIN_ACCESS_TOKEN };
  try {
    assert.equal(await socialProfilePhoto("bluesky", "paruluniversity.bsky.social"), "https://cdn.bsky.app/img/avatar/plain/did/abc@jpeg");
    const mastodon = await socialProfilePhoto("mastodon", "@parul@mastodon.social", "", async (user, instance) => {
      assert.equal(user, "parul");
      assert.equal(instance, "mastodon.social");
      return { avatar: "https://files.mastodon.social/a.png" };
    });
    assert.equal(mastodon, "https://files.mastodon.social/a.png");
    delete process.env.YOUTUBE_API_KEY;
    assert.equal(await socialProfilePhoto("youtube", "@ParulUniversity"), null, "no key: no call");
    process.env.YOUTUBE_API_KEY = "k";
    assert.equal(await socialProfilePhoto("youtube", "@ParulUniversity"), "https://yt3.ggpht.com/m.jpg");
    assert.ok(seen.some((u) => u.includes("forHandle=%40ParulUniversity")));
    delete process.env.REDDIT_CLIENT_ID;
    assert.equal(await socialProfilePhoto("reddit", "r/gujarat"), null);
    delete process.env.LINKEDIN_ACCESS_TOKEN;
    assert.equal(await socialProfilePhoto("linkedin", "urn:li:organization:991322"), null);
    assert.equal(await socialProfilePhoto("hackernews", "pg"), null, "networks without photos fall back to initials");
    // A failing network answers null rather than throwing (cosmetic).
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    assert.equal(await socialProfilePhoto("bluesky", "x.bsky.social"), null);
  } finally {
    globalThis.fetch = real;
    for (const [k, v] of [["YOUTUBE_API_KEY", saved.yt], ["REDDIT_CLIENT_ID", saved.rid], ["LINKEDIN_ACCESS_TOKEN", saved.li]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
