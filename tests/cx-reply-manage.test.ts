import assert from "node:assert/strict";
import { test } from "node:test";
import { commentActions, metaModerationError, sentReplyActions } from "../src/lib/cx/inbox/model";

const sent = { direction: "out", delivery: "sent", delivery_error: null, external_id: "123_456", moderation: null };

test("sentReplyActions: Facebook public replies can be edited and deleted", () => {
  for (const key of ["fbc:111_222", "fbp:111_222", "fbr:999"]) assert.deepEqual(sentReplyActions(sent, "facebook", key), { edit: true, delete: true });
});

test("sentReplyActions: Instagram comment replies can only be deleted (Instagram has no comment editing)", () => {
  assert.deepEqual(sentReplyActions(sent, "instagram", "igc:178"), { edit: false, delete: true });
});

test("sentReplyActions: nothing for failed, stored, deleted, inbound, private or DM replies", () => {
  const none = { edit: false, delete: false };
  assert.deepEqual(sentReplyActions({ ...sent, delivery: "failed" }, "facebook", "fbc:1"), none);
  assert.deepEqual(sentReplyActions({ ...sent, delivery: "stored" }, "facebook", "fbc:1"), none);
  assert.deepEqual(sentReplyActions({ ...sent, external_id: null }, "facebook", "fbc:1"), none);
  assert.deepEqual(sentReplyActions({ ...sent, moderation: "deleted" }, "facebook", "fbc:1"), none);
  assert.deepEqual(sentReplyActions({ ...sent, direction: "in" }, "facebook", "fbc:1"), none);
  assert.deepEqual(sentReplyActions({ ...sent, delivery_error: "Sent as a private message to the commenter." }, "facebook", "fbc:1"), none);
  // Messenger / Instagram DMs (no public thread key) and Instagram @mentions elsewhere.
  assert.deepEqual(sentReplyActions(sent, "facebook", ""), none);
  assert.deepEqual(sentReplyActions(sent, "instagram", "igm:5"), none);
  assert.deepEqual(sentReplyActions(sent, "email", "fbc:1"), none);
});

test("sentReplyActions: LinkedIn comments, the Google reply still on the review, and live chat can be deleted", () => {
  const li = { ...sent, external_id: "urn:li:comment:(urn:li:activity:1,2)" };
  assert.deepEqual(sentReplyActions(li, "linkedin", "lic|urn:li:activity:1|x"), { edit: false, delete: true });
  assert.deepEqual(sentReplyActions(li, "linkedin", "lip|urn:li:activity:1"), { edit: false, delete: true });
  assert.deepEqual(sentReplyActions({ ...sent, external_id: "urn:li:share:9" }, "linkedin", "lip|urn:li:activity:1"), { edit: false, delete: false });
  assert.deepEqual(sentReplyActions(li, "linkedin", "lim|thread"), { edit: false, delete: false }, "LinkedIn messages can't be unsent");
  const g = { ...sent, external_id: "accounts/1/locations/2/reviews/3/reply@2026-12-01T00:00:00.000Z" };
  assert.deepEqual(sentReplyActions(g, "gbp", "gbr|accounts/1/locations/2/reviews/3"), { edit: false, delete: true });
  assert.deepEqual(sentReplyActions(g, "gbp", "gbr|accounts/1/locations/2/reviews/3", { latest: false }), { edit: false, delete: false }, "an older reply was already replaced");
  assert.deepEqual(sentReplyActions({ ...sent, external_id: null }, "livechat", ""), { edit: false, delete: true });
  for (const kind of ["email", "whatsapp", "webform"]) assert.deepEqual(sentReplyActions(sent, kind, "x"), { edit: false, delete: false });
});

test("sentReplyActions: own replies only, unless the role may change anyone's", () => {
  const mine = { ...sent, author_user_id: "u1" };
  const fb = (rights: { own: boolean; any: boolean }, me: string) => sentReplyActions(mine, "facebook", "fbc:1", { rights, me });
  assert.deepEqual(fb({ own: true, any: false }, "u1"), { edit: true, delete: true });
  assert.deepEqual(fb({ own: true, any: false }, "u2"), { edit: false, delete: false });
  assert.deepEqual(fb({ own: false, any: true }, "u2"), { edit: true, delete: true });
  assert.deepEqual(fb({ own: false, any: false }, "u1"), { edit: false, delete: false });
  assert.deepEqual(sentReplyActions({ ...sent, author_user_id: null }, "facebook", "fbc:1", { rights: { own: true, any: false }, me: "u1" }), { edit: false, delete: false }, "automatic replies belong to no one");
});

test("permissions: agents may change their own posted replies; supervisors and admins anyone's; viewers neither", async () => {
  const { effectivePermissions } = await import("../src/lib/cx/admin/pure/permissions");
  const has = (role: "agent" | "supervisor" | "admin" | "viewer") => { const p = effectivePermissions(role, null); return [p.has("manage_own_replies"), p.has("manage_replies"), p.has("moderate_comments")]; };
  assert.deepEqual(has("agent"), [true, false, true]);
  assert.deepEqual(has("supervisor"), [true, true, true]);
  assert.deepEqual(has("admin"), [true, true, true]);
  assert.deepEqual(has("viewer"), [false, false, false]);
});

test("commentActions: customers' comments on the brand's own Facebook and Instagram posts, with the permission", () => {
  const c = { direction: "in", external_id: "178_1", moderation: null };
  assert.deepEqual(commentActions(c, "igc:178"), { hide: true, delete: true });
  assert.deepEqual(commentActions(c, "fbc:1_2"), { hide: true, delete: true });
  assert.deepEqual(commentActions({ ...c, moderation: "hidden" }, "igc:178"), { hide: true, delete: true }, "a hidden comment can still be deleted");
  assert.deepEqual(commentActions(c, "igc:178", false), { hide: false, delete: false }, "without the permission");
  for (const key of ["igm:5:", "igt:5", "fbp:1", "lic|x"]) assert.deepEqual(commentActions(c, key), { hide: false, delete: false }, key);
  assert.deepEqual(commentActions({ ...c, moderation: "deleted" }, "igc:178"), { hide: false, delete: false });
  assert.deepEqual(commentActions({ ...c, direction: "out" }, "igc:178"), { hide: false, delete: false });
  assert.deepEqual(commentActions({ ...c, external_id: null }, "igc:178"), { hide: false, delete: false });
});

test("metaModerationError says what to do", () => {
  assert.match(metaModerationError("(#10) Application does not have permission for this action", "instagram"), /instagram_manage_comments/);
  assert.match(metaModerationError("(#200) Permissions error", "facebook"), /pages_manage_engagement/);
  assert.match(metaModerationError("Unsupported delete request. Object with ID '1' does not exist", "instagram"), /couldn't find this comment/);
  assert.equal(metaModerationError("Something else", "instagram"), "Instagram: Something else");
});
