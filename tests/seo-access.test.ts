import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveTabs, pathAllowed, toolForPath, isUngatedPath } from "../src/lib/seo/access/pure";

const HREFS = ["/keyword-overview", "/site-audit", "/local", "/local/reviews", "/backlink-analytics"];

test("effectiveTabs: no membership and managers get everything; members get essentials + grants", () => {
  assert.equal(effectiveTabs(null), "all");
  assert.equal(effectiveTabs({ role: "owner", tabs: [] }), "all");
  assert.equal(effectiveTabs({ role: "admin", tabs: [] }), "all");

  const member = effectiveTabs({ role: "member", tabs: ["/keyword-overview"] });
  assert.notEqual(member, "all");
  const set = member as Set<string>;
  assert.ok(set.has("/keyword-overview"));
  assert.ok(set.has("/dashboard")); // essential, always granted
  assert.ok(!set.has("/site-audit"));
});

test("toolForPath matches the longest tool href", () => {
  assert.equal(toolForPath("/local/reviews", HREFS), "/local/reviews");
  assert.equal(toolForPath("/keyword-overview/in", HREFS), "/keyword-overview");
  assert.equal(toolForPath("/nope", HREFS), null);
});

test("pathAllowed enforces granted tabs but never gates CX, settings or unknown routes", () => {
  const allowed = new Set(["/dashboard", "/keyword-overview"]);
  assert.equal(pathAllowed("/keyword-overview", allowed, HREFS), true);
  assert.equal(pathAllowed("/keyword-overview/sub", allowed, HREFS), true);
  assert.equal(pathAllowed("/site-audit", allowed, HREFS), false);
  assert.equal(pathAllowed("/dashboard", allowed, HREFS), true);

  // Never gated by the SEO model:
  assert.equal(pathAllowed("/cx/inbox", allowed, HREFS), true);
  assert.equal(pathAllowed("/settings", allowed, HREFS), true);
  assert.equal(pathAllowed("/alerts", allowed, HREFS), true);
  assert.equal(pathAllowed("/some-unlisted-page", allowed, HREFS), true);

  // "all" lets everything through.
  assert.equal(pathAllowed("/site-audit", "all", HREFS), true);
});

test("isUngatedPath covers CX, settings, alerts, api and root", () => {
  for (const p of ["/", "/cx", "/cx/inbox", "/settings", "/settings?tab=users", "/alerts", "/api/x"]) assert.equal(isUngatedPath(p), true, p);
  assert.equal(isUngatedPath("/site-audit"), false);
});
