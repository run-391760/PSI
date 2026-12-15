import assert from "node:assert/strict";
import { test } from "node:test";
import { spikeRows } from "../src/lib/cx/listening/class-spikes";
import { UNIVERSITY_CLASSIFICATIONS } from "../src/lib/cx/admin/classification-starter";

test("a classification spikes when its last 24 hours are well above its usual day", () => {
  const rows = spikeRows([
    { kind: "classification", key: "refund", label: "Fees & scholarships › Refund", now: 12, base: 14, negative: 9 }, // usual 2/day
    { kind: "classification", key: "praise", label: "Praise", now: 30, base: 200, negative: 0 },                      // usual ~28.6/day
    { kind: "tag", key: "convocation", label: "convocation", now: 3, base: 0, negative: 0 },                           // too few to call
    { kind: "tag", key: "old", label: "old", now: 0, base: 50, negative: 0 },                                         // nothing now
  ], { hours: 24, baselineDays: 7 });
  assert.equal(rows[0]!.key, "refund");
  assert.equal(rows[0]!.spike, true);
  assert.equal(rows[0]!.expected, 2);
  assert.equal(rows[0]!.ratio, 6);
  assert.equal(rows.find((r) => r.key === "praise")!.spike, false);
  assert.equal(rows.find((r) => r.key === "convocation")!.spike, false);
  assert.ok(!rows.some((r) => r.key === "old"));
});

test("the university starter set has unique top-level themes", () => {
  const top = UNIVERSITY_CLASSIFICATIONS.map((n) => n.label);
  assert.equal(new Set(top).size, top.length);
  assert.ok(top.includes("Admissions") && top.includes("Complaint"));
});
