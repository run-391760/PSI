import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTags } from "../src/lib/cx/inbox/linkedin-people";
import { rankCandidates } from "../src/lib/cx/inbox/linkedin-suggest";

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
