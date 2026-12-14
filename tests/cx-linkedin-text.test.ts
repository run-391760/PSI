import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCommentMentions, commentSpans, hasLittleMarkup, mentionHref, parseLittleText } from "../src/lib/cx/inbox/linkedin-text";

// From a real post (escapes as LinkedIn sends them).
const post = "Proud to have hosted AWS Student Community Day 2026 \\– 2nd Edition at @[Parul University](urn:li:organization:991322), with @[Paree Patel](urn:li:person:y6m\\_D-6VKP) and @[Krushal Hirpara](urn:li:person:ier27NWi4x).\n{hashtag|\\#|AWSStudentCommunityDay} {hashtag|\\#|ParulUniversity}";

test("little text: mentions show the name, hashtags show #tag, escapes are undone", () => {
  const r = parseLittleText(post);
  assert.equal(r.text, "Proud to have hosted AWS Student Community Day 2026 – 2nd Edition at Parul University, with Paree Patel and Krushal Hirpara.\n#AWSStudentCommunityDay #ParulUniversity");
  const m = r.spans.filter((s) => s.kind === "mention");
  assert.deepEqual(m.map((s) => [r.text.slice(s.start, s.start + s.length), s.kind === "mention" && s.urn]), [
    ["Parul University", "urn:li:organization:991322"],
    ["Paree Patel", "urn:li:person:y6m_D-6VKP"],
    ["Krushal Hirpara", "urn:li:person:ier27NWi4x"],
  ]);
  const h = r.spans.filter((s) => s.kind === "hashtag");
  assert.deepEqual(h.map((s) => r.text.slice(s.start, s.start + s.length)), ["#AWSStudentCommunityDay", "#ParulUniversity"]);
  assert.equal(parseLittleText("a \\* b \\_c\\_ \\@not \\(x\\)").text, "a * b _c_ @not (x)");
  assert.equal(parseLittleText("plain #tag stays").text, "plain #tag stays");
  assert.ok(hasLittleMarkup(post));
  assert.ok(!hasLittleMarkup(r.text));
});

test("comment attributes become mention spans; organizations link to their page", () => {
  const t = "Congrats Jane Doe from Acme Corp!";
  const spans = commentSpans(t, [
    { start: 9, length: 8, value: { person: { person: "urn:li:person:abc" } } },
    { start: 23, length: 9, value: { organization: { organization: "urn:li:organization:42" } } },
    { start: 99, length: 3, value: { person: { person: "urn:li:person:bad" } } },
  ]);
  assert.deepEqual(spans.map((s) => s.kind === "mention" && [s.name, s.urn]), [["Jane Doe", "urn:li:person:abc"], ["Acme Corp", "urn:li:organization:42"]]);
  assert.equal(mentionHref("urn:li:organization:991322"), "https://www.linkedin.com/company/991322/");
  assert.equal(mentionHref("urn:li:person:abc"), null);
});

test("reply mentions: @Name in the draft becomes Name plus a LinkedIn attribute at the right offset", () => {
  const r = buildCommentMentions("Great work! @Krushal Hirpara and @Parul University can help 🚀", [
    { name: "Krushal Hirpara", urn: "urn:li:person:ier27NWi4x" },
    { name: "Parul University", urn: "urn:li:organization:991322" },
  ]);
  assert.equal(r.text, "Great work! Krushal Hirpara and Parul University can help 🚀");
  assert.deepEqual(r.attributes, [
    { start: 12, length: 15, value: { person: { person: "urn:li:person:ier27NWi4x" } } },
    { start: 32, length: 16, value: { organization: { organization: "urn:li:organization:991322" } } },
  ]);
  assert.equal(r.text.slice(12, 27), "Krushal Hirpara");
  assert.equal(r.text.slice(32, 48), "Parul University");
  // A chosen person no longer in the text is simply not tagged.
  assert.deepEqual(buildCommentMentions("Thanks!", [{ name: "Ghost", urn: "urn:li:person:x" }]).attributes, []);
});
