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
