import assert from "node:assert/strict";
import { test } from "node:test";
import { activeInboxFilters, clearInboxFilters } from "../src/lib/cx/inbox/filter-query";
import { streamDateRange } from "../src/lib/cx/inbox/stream";

test("clearing the inbox removes every filter and navigation selection while preserving workspace context", () => {
  const query = new URLSearchParams({ brand: "brand-1", project: "project-1", q: "status:wip", view: "all", channel: "instagram", priority: "high", status: "pending", team: "support", tag: "vip", sentiment: "negative", group: "group-1", media: "news", post: "post-1", from: "2026-01-01", to: "2026-01-31", profile: "profile-1", topic: "topic-1", scope: "p.profile-1", lang: "hi", attach: "1", cls: "class-1", severity: "high", escalated: "1", email: "sent", assignee: "agent-1", sort: "oldest", direction: "in", kind: "ticket", t: "ticket-1", ticket: "ticket-1", act: "compose", page: "3" });
  const cleared = clearInboxFilters(query.toString());
  assert.equal(cleared, "brand=brand-1&project=project-1");
  assert.deepEqual(activeInboxFilters(cleared), []);
  assert.deepEqual(streamDateRange(undefined, undefined, new Date(2026, 11, 3)), { from: "2026-11-27", to: "2026-12-03" });
});

test("default filters do not show a redundant clear control; explicit restrictions do", () => {
  assert.deepEqual(activeInboxFilters("brand=b&view=open&group=all&sort=latest"), []);
  for (const query of ["group=g", "scope=p.profile", "from=all", "lang=hi", "attach=1", "cls=c", "sort=oldest"]) {
    assert.equal(activeInboxFilters(query).length, 1, query);
  }
});
