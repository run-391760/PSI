import assert from "node:assert/strict";
import { test } from "node:test";

process.env.PGLITE_PATH ??= "memory://";
const wh = await import("../src/lib/cx/inbox/webhooks");
const li = await import("../src/lib/cx/inbox/linkedin");
const { messagingTag } = await import("../src/lib/cx/inbox/dispatch");

test("Instagram story mentions and story replies keep the story link", () => {
  const body = { object: "instagram", entry: [{ id: "IG1", messaging: [
    { sender: { id: "U1" }, recipient: { id: "IG1" }, timestamp: 1790000000000, message: { mid: "m1", attachments: [{ type: "story_mention", payload: { url: "https://cdn/story1" } }] } },
    { sender: { id: "U2" }, recipient: { id: "IG1" }, timestamp: 1790000000001, message: { mid: "m2", text: "so cool", reply_to: { story: { url: "https://cdn/story2", id: "s2" } } } },
  ] }] };
  const m = wh.mapMeta(body);
  assert.deepEqual(m.map((x) => x.text), ["Mentioned you in their story", "Replied to your story: so cool"]);
  assert.deepEqual(m[0].attachments, [{ type: "story", url: "https://cdn/story1" }]);
  assert.deepEqual(m[1].attachments, [{ type: "story", url: "https://cdn/story2" }]);
});

test("Facebook Page reviews become review threads; removals ignored", () => {
  const body = { object: "page", entry: [{ id: "P1", changes: [
    { field: "ratings", value: { item: "rating", verb: "add", reviewer_id: "U9", reviewer_name: "Asha", review_text: "Great campus", recommendation_type: "positive", open_graph_story_id: "OG1", created_time: 1790000000 } },
    { field: "ratings", value: { item: "rating", verb: "add", reviewer_id: "U8", reviewer_name: "Ravi", recommendation_type: "negative", open_graph_story_id: "OG2" } },
    { field: "ratings", value: { item: "rating", verb: "remove", open_graph_story_id: "OG1" } },
  ] }] };
  const r = wh.mapMetaChanges(body).items;
  assert.deepEqual(r.map((i) => [i.thread?.key, i.thread?.label, i.text, i.senderName]), [
    ["fbr:OG1", "Recommends your Page", "Great campus", "Asha"],
    ["fbr:OG2", "Doesn't recommend your Page", "[recommendation]", "Ravi"],
  ]);
  assert.deepEqual(wh.parseMetaThread("fbr:OG1"), { kind: "fbr", id: "OG1", commentId: null });
});

test("Meta messaging window: 24 h, 7 days with Human Agent, then closed", () => {
  assert.equal(messagingTag(null, false), "response");
  assert.equal(messagingTag(23.9, false), "response");
  assert.equal(messagingTag(25, false), "closed");
  assert.equal(messagingTag(25, true), "human_agent");
  assert.equal(messagingTag(24 * 7 + 1, true), "closed");
});

test("LinkedIn thread keys, comment ids and comment mapping", () => {
  const post = "urn:li:share:7100";
  const top = "urn:li:comment:(urn:li:activity:7100,111)";
  assert.deepEqual(li.parseLinkedInThread(`lic|${post}|${top}`), { kind: "lic", postUrn: post, commentUrn: top });
  assert.deepEqual(li.parseLinkedInThread(`lip|${post}`), { kind: "lip", postUrn: post });
  assert.equal(li.parseLinkedInThread("fbc:1"), null);
  assert.equal(li.commentIdOf(top), "111");
  const org = "urn:li:organization:42";
  const c = li.mapComment(org, post, { commentUrn: top, actor: "urn:li:person:abc", message: { text: "When is the fair?" }, created: { time: 1790000000000 } }, "https://www.linkedin.com/feed/update/x/");
  assert.equal(c?.thread?.key, `lic|${post}|${top}`);
  assert.equal(c?.senderName, "LinkedIn member");
  assert.equal(c?.timestamp, new Date(1790000000000).toISOString());
  const reply = li.mapComment(org, post, { commentUrn: "urn:li:comment:(urn:li:activity:7100,112)", parentComment: top, actor: "urn:li:person:def", message: { text: "+1" }, created: { time: 1 } }, null);
  assert.equal(reply?.thread?.key, `lic|${post}|${top}`);
  assert.equal(li.mapComment(org, post, { commentUrn: top, actor: org, message: { text: "ours" } }, null), null);
});

test("LinkedIn refusals say what to fix and keep LinkedIn's own message", () => {
  const e403 = li.linkedInError(403, "Not enough permissions to access: partnerApiPostsExternal.FINDER-author");
  assert.match(e403, /403/);
  assert.match(e403, /super admin of this page/);
  assert.match(e403, /r_organization_social/);
  assert.match(e403, /LinkedIn said: "Not enough permissions/);
  assert.match(li.linkedInError(401, ""), /expired or revoked[\s\S]*OAuth Token Tools/);
  // The profile's own token beats the shared connection, so a 401 must say so or the fix looks like a no-op.
  assert.match(li.linkedInError(401, ""), /in preference to the shared LinkedIn connection/);
  assert.match(li.linkedInError(404, ""), /Organization URN/);
  assert.match(li.linkedInError(426, "Requested version 202509 is not active"), /LINKEDIN_API_VERSION/);
  assert.equal(li.linkedInError(500, ""), "LinkedIn API error 500.");
});

test("LinkedIn URN path forms: fully encoded first, then LinkedIn's partly encoded and raw forms", () => {
  assert.deepEqual(li.urnPathForms("urn:li:comment:(urn:li:activity:123,456)"), [
    "urn%3Ali%3Acomment%3A%28urn%3Ali%3Aactivity%3A123%2C456%29",
    "urn%3Ali%3Acomment%3A(urn%3Ali%3Aactivity%3A123%2C456)",
    "urn:li:comment:(urn:li:activity:123,456)",
  ]);
  // A plain post URN has no brackets: the encoded and fully encoded forms are the same, so it is tried once.
  assert.deepEqual(li.urnPathForms("urn:li:share:789"), ["urn%3Ali%3Ashare%3A789", "urn:li:share:789"]);
});

test("LinkedIn page mentions use the share URN (generatedActivity), not the activity URN the Posts API rejects", () => {
  assert.equal(li.mentionPostUrn({ action: "SHARE_MENTION", generatedActivity: "urn:li:share:6441333333905633322", sourcePost: "urn:li:activity:7538331177619976192" }), "urn:li:share:6441333333905633322");
  assert.equal(li.mentionPostUrn({ sourcePost: "urn:li:ugcPost:12", generatedActivity: "urn:li:activity:34" }), "urn:li:ugcPost:12");
  assert.equal(li.mentionPostUrn({ sourcePost: "urn:li:activity:7538331177619976192" }), "urn:li:activity:7538331177619976192", "activity only: kept, so the mention is still recorded with its link");
  assert.equal(li.mentionPostUrn({}), null);
});

test("a webhook field Meta withholds is named, not left silent", async () => {
  const { PAGE_WEBHOOK_FIELDS, missingWebhookFields, webhookGapNote } = await import("../src/lib/cx/inbox/social");

  // Everything granted: nothing to say on the profile.
  assert.deepEqual(missingWebhookFields([...PAGE_WEBHOOK_FIELDS]), []);
  assert.equal(webhookGapNote([...PAGE_WEBHOOK_FIELDS]), null);

  // The state the nine subscribed Pages were actually found in: messages and feed only.
  assert.deepEqual(missingWebhookFields(["messages", "feed"]), ["mention", "ratings"]);
  const note = webhookGapNote(["messages", "feed"]);
  assert.ok(note && /mention, ratings/.test(note), "names the fields Meta withheld");
  assert.ok(note && /mentions of the Page/.test(note) && /Facebook reviews/.test(note), "says what stops arriving");

  // Meta's casing and spacing are not ours to depend on.
  assert.deepEqual(missingWebhookFields([" Messages ", "FEED", "Mention", "ratings"]), []);

  // A Page subscribed to nothing is the loudest case, and must still name every field.
  const none = webhookGapNote([]);
  for (const f of PAGE_WEBHOOK_FIELDS) assert.ok(none && none.includes(f), `names ${f}`);
});
