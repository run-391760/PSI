import assert from "node:assert/strict";
import { test } from "node:test";
import { actorIdentity, mapComment } from "../src/lib/cx/inbox/linkedin";
import { profileLink, usernameOf } from "../src/lib/cx/inbox/linkedin-people";
import { handleFor } from "../src/lib/cx/inbox/stream";

// Shape from LinkedIn's Comments API sample (decorated actor).
const comment = {
  commentUrn: "urn:li:comment:(urn:li:activity:1,2)",
  actor: "urn:li:person:abc123",
  created: { actor: "urn:li:person:abc123", time: 1765800000000 },
  message: { text: "Congratulations!" },
  "actor~": {
    localizedFirstName: "Riya", localizedLastName: "Shah", vanityName: "riya-shah",
    profilePicture: { "displayImage~": { elements: [
      { identifiers: [{ identifier: "https://media.licdn.com/small.jpg" }] },
      { identifiers: [{ identifier: "https://media.licdn.com/large.jpg" }] },
    ] } },
  },
};

test("actorIdentity: name, username and largest photo of a decorated commenter", () => {
  assert.deepEqual(actorIdentity(comment), { urn: "urn:li:person:abc123", name: "Riya Shah", username: "riya-shah", photo: "https://media.licdn.com/large.jpg" });
  assert.equal(actorIdentity({ actor: "urn:li:person:x" }), null);
  assert.equal(actorIdentity({ actor: "urn:li:organization:5", "actor~": { localizedName: "PU Alumni", vanityName: "pu-alumni" } })?.name, "PU Alumni");
});

test("mapComment: uses the real name and username instead of 'LinkedIn member'", () => {
  const m = mapComment("urn:li:organization:9", "urn:li:share:1", comment, null)!;
  assert.equal(m.senderName, "Riya Shah");
  assert.equal(m.senderUsername, "riya-shah");
  assert.equal(mapComment("urn:li:organization:9", "urn:li:share:1", { ...comment, "actor~": undefined }, null)!.senderName, "LinkedIn member");
});

test("LinkedIn usernames and profile links round-trip", () => {
  assert.equal(profileLink("urn:li:person:a", "riya-shah"), "https://www.linkedin.com/in/riya-shah/");
  assert.equal(profileLink("urn:li:organization:5", "pu-alumni"), "https://www.linkedin.com/company/pu-alumni/");
  assert.equal(usernameOf("https://www.linkedin.com/in/riya-shah/"), "riya-shah");
  assert.equal(profileLink("urn:li:person:a", ""), "");
});

test("handleFor: @username under the name; no ids, no repeats", () => {
  assert.equal(handleFor("Riya Shah", "riya-shah"), "@riya-shah");
  assert.equal(handleFor("Riya Shah", "urn:li:person:OAMhcLHOhd"), null);
  assert.equal(handleFor("@parul.university", "parul.university"), null); // Instagram: the name is the username
  assert.equal(handleFor("Asha", "17841400000000000"), null); // numeric platform ids are not usernames
});

test("Reddit comments match the topic through their post link", async () => {
  const { linkWords, prepareMentions } = await import("../src/lib/cx/listening/ingest");
  assert.equal(linkWords("https://www.reddit.com/r/paruluniversity/comments/a1b2/parul_university_online_mca_2026/xyz/"), "r paruluniversity comments a1b2 parul university online mca 2026 xyz");
  const raw = [{
    source: "reddit" as const, externalId: "t1_xyz", url: "https://www.reddit.com/r/Indian_Academia/comments/a1b2/parul_university_online_mca_2026/xyz/",
    author: "someone", authorHandle: "u/someone", authorFollowers: null, title: "Comment", body: "Fees are fine, placements average.", language: "en", country: null,
    publishedAt: null, engagement: {}, media: [],
  }];
  const topic = { name: "PU", keywords: ["Parul University"], excluded: [] } as never;
  assert.equal(prepareMentions(raw as never, topic, "reddit").length, 1);
  assert.equal(prepareMentions([{ ...raw[0], url: "https://www.reddit.com/r/x/comments/1/other_college/2/" }] as never, topic, "reddit").length, 0);
});
