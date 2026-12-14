import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanLink, cleanTags } from "../src/lib/cx/inbox/linkedin-people";
import { MAX_WORDS, rankCandidates, wordCount } from "../src/lib/cx/inbox/linkedin-suggest";

test("cleanTags: comma text or arrays, trimmed, de-duplicated case-insensitively, capped", () => {
  assert.deepEqual(cleanTags(" Hackathon winner, LeetCode ,, hackathon WINNER, AWS "), ["Hackathon winner", "LeetCode", "AWS"]);
  assert.deepEqual(cleanTags(["  SIH   2025 ", 7]), ["SIH 2025", "7"]);
  assert.deepEqual(cleanTags(null), []);
  assert.equal(cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 12);
  assert.equal(cleanTags(["x".repeat(60)])[0].length, 40);
});

test("rankCandidates: people whose notes or tags match the post come first; unnamed or note-less people are skipped", () => {
  const people = [
    { urn: "urn:li:person:a", name: "Asha", notes: "Placement coordinator", tags: ["Placements"] },
    { urn: "urn:li:person:b", name: "Bhavin", notes: "Won Smart India Hackathon 2025 with a health app", tags: ["Hackathon"] },
    { urn: "urn:li:person:c", name: "Chirag", notes: "", tags: [] },
    { urn: "urn:li:person:d", name: "", notes: "LeetCode 2400", tags: ["LeetCode"] },
    { urn: "urn:li:person:e", name: "Esha", notes: "LeetCode knight, 900 problems", tags: ["LeetCode", "DSA"] },
  ];
  assert.deepEqual(rankCandidates("My hackathon journey: 36 hours at Smart India Hackathon!", people).map((p) => p.name).slice(0, 1), ["Bhavin"]);
  assert.deepEqual(rankCandidates("Day 100 of LeetCode preparation, DSA every day", people).map((p) => p.name)[0], "Esha");
  const all = rankCandidates("anything", people).map((p) => p.name);
  assert.ok(!all.includes("Chirag") && !all.includes(""));
  assert.equal(rankCandidates("x", people, 1).length, 1);
});

test("rankCandidates: LinkedIn activity counts when the team has no notes yet", () => {
  const people = [
    { urn: "urn:li:person:x", name: "Xavier", notes: "", tags: [], context: ["Wrote: “Our team won the Smart India Hackathon grand finale”"] },
    { urn: "urn:li:person:y", name: "Yash", notes: "", tags: [], context: ["Tagged in: “Convocation 2026 photos”"] },
  ];
  assert.equal(rankCandidates("Sharing my hackathon journey", people)[0].name, "Xavier");
});

test("cleanLink: LinkedIn profile links are normalised; photos must be https", () => {
  assert.equal(cleanLink("linkedin.com/in/riya-shah-123?utm=x", "profile"), "https://www.linkedin.com/in/riya-shah-123/");
  assert.equal(cleanLink("https://in.linkedin.com/in/Riya/", "profile"), "https://www.linkedin.com/in/Riya/");
  assert.equal(cleanLink("", "profile"), "");
  assert.throws(() => cleanLink("https://example.com/riya", "profile"));
  assert.equal(cleanLink("https://media.licdn.com/dms/image/abc", "photo"), "https://media.licdn.com/dms/image/abc");
  assert.throws(() => cleanLink("http://insecure/img.png", "photo"));
});

test("wordCount: drafts are held to the word cap", () => {
  assert.equal(MAX_WORDS, 35);
  assert.equal(wordCount("  Congratulations @Riya Shah,  well done! "), 5);
});

test("rankCandidates: any faculty or niche matches through the post's field and related terms", () => {
  const people = [
    { urn: "urn:li:person:h", name: "Harsh", department: "Computer Science", notes: "Won SIH 2025", tags: ["Hackathon"] },
    { urn: "urn:li:person:l", name: "Lata", department: "Faculty of Law", notes: "National finalist, argued at NLSIU", tags: ["Mooting"] },
    { urn: "urn:li:person:n", name: "Nisha", department: "Nursing", notes: "Best outgoing nurse", tags: [] },
  ];
  // The post never says "law" or "mooting"; the topic step supplies them.
  const post = "Our team reached the semi-finals of the national competition in Bengaluru. Three nights of drafting memorials!";
  assert.equal(rankCandidates(post, people, 5, { field: "Law", terms: ["moot court", "mooting", "advocacy", "memorial"] })[0].name, "Lata");
  assert.equal(rankCandidates("First clinical posting done at the hospital", people, 5, { field: "Nursing", terms: ["clinical", "patient care"] })[0].name, "Nisha");
  // A department alone is enough to be a candidate.
  assert.ok(rankCandidates("x", [{ urn: "urn:li:person:d", name: "Dev", department: "Pharmacy", notes: "", tags: [] }]).length === 1);
});
