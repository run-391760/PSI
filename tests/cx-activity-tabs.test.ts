import assert from "node:assert/strict";
import { test } from "node:test";
import { actionLabel, categoryOf } from "../src/lib/cx/admin/activity";
import { allowedCxTabs, cleanTabs } from "../src/lib/cx/admin/tab-access";

test("activity actions land in the right area with readable labels", () => {
  assert.equal(categoryOf("auth.signin"), "access");
  assert.equal(categoryOf("channel.token"), "profile");
  assert.equal(categoryOf("google.connect"), "profile");
  assert.equal(categoryOf("topic.create"), "listening");
  assert.equal(categoryOf("member.role"), "team");
  assert.equal(categoryOf("ticket.update"), "ticket");
  assert.equal(categoryOf("agent.status"), "status");
  assert.equal(categoryOf("post.publish"), "publishing");
  assert.equal(categoryOf("automation.save"), "settings");
  assert.equal(actionLabel("channel.token"), "Changed a profile's access token");
  assert.equal(actionLabel("ticket.update", "status → closed"), "Updated: status → closed");
  assert.equal(actionLabel("ticket.merge"), "Merge");
  assert.equal(actionLabel("queue.settings"), "Queue settings");
});

test("tab access: all or none ticked means every tab; owners and admins always get every tab", () => {
  assert.equal(cleanTabs(["monitor", "analytics", "publish", "dashboard"]), null);
  assert.deepEqual(cleanTabs(["monitor", "nonsense"]), ["monitor"]);
  assert.equal(cleanTabs(null), null);
  assert.equal(allowedCxTabs([{ role: "agent", tabs: ["monitor"] }], true), null);
  assert.equal(allowedCxTabs([{ role: "admin", tabs: ["monitor"] }], false), null);
  assert.deepEqual(allowedCxTabs([{ role: "agent", tabs: ["monitor"] }, { role: "agent", tabs: ["publish"] }], false), ["monitor", "publish"]);
  assert.equal(allowedCxTabs([{ role: "agent", tabs: ["monitor"] }, { role: "agent", tabs: null }], false), null);
});

test("left-menu page access: chosen pages, union over brands, and which paths they open", async () => {
  const { allowedCxItems, cleanItems, pathAllowedFor } = await import("../src/lib/cx/admin/tab-access");
  const known = ["/cx/inbox", "/cx/inbox/queued", "/cx/crisis", "/cx/tasks?view=mine", "/cx/tasks?view=all"];
  assert.equal(cleanItems(known, known), null);
  assert.equal(cleanItems([], known), null);
  assert.deepEqual(cleanItems(["/cx/inbox", "/nope"], known), ["/cx/inbox"]);
  assert.equal(allowedCxItems([{ role: "agent", items: ["/cx/inbox"] }], true), null);
  assert.equal(allowedCxItems([{ role: "agent", items: ["/cx/inbox"] }, { role: "agent", items: null }], false), null);
  assert.deepEqual(allowedCxItems([{ role: "agent", items: ["/cx/inbox"] }, { role: "agent", items: ["/cx/crisis"] }], false), ["/cx/inbox", "/cx/crisis"]);
  const pages = [{ href: "/cx/inbox", match: ["/cx/ticket"] }, { href: "/cx/inbox/queued" }, { href: "/cx/crisis" }, { href: "/cx/tasks?view=mine" }, { href: "/cx/tasks?view=all" }];
  assert.equal(pathAllowedFor("/cx/inbox", ["/cx/inbox"], pages), true);
  assert.equal(pathAllowedFor("/cx/inbox/queued", ["/cx/inbox"], pages), false); // its own page wins over /cx/inbox
  assert.equal(pathAllowedFor("/cx/ticket/123", ["/cx/inbox"], pages), true);
  assert.equal(pathAllowedFor("/cx/crisis/playbooks", ["/cx/inbox"], pages), false);
  assert.equal(pathAllowedFor("/cx/tasks", ["/cx/tasks?view=mine"], pages), true);
  assert.equal(pathAllowedFor("/cx/dashboards/abc", ["/cx/inbox"], pages), true); // not a sidebar page
});
