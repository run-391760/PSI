import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { ACTION_PERMS, ADDED_FEATURES, BUILT_IN, cleanActions, effectivePermissions, featureGroups, roleActions } from "../src/lib/cx/admin/pure/permissions";
import { patchNeeds, replyNeeds, statusNeed } from "../src/lib/cx/inbox/feature-needs";

test("a person's own feature list replaces the role's features; admins keep everything", () => {
  const own = effectivePermissions("agent", null, ["reply_public", "filters", "bogus"]);
  assert.equal(own.has("reply_public"), true);
  assert.equal(own.has("ai_suggest"), false, "unticked features are gone");
  assert.equal(own.has("bogus"), false);
  assert.equal(own.has("page:inbox"), true, "pages still come from the role");
  assert.equal(effectivePermissions("agent", null, null).has("ai_suggest"), true, "null = the role's defaults");
  assert.equal(effectivePermissions("agent", null, []).has("reply_public"), false, "an empty list means nothing");
  assert.equal(effectivePermissions("admin", null, []).has("ai_suggest"), true, "admins ignore own lists");
  const custom = { id: "r", name: "Night", pages: ["page:inbox"], actions: ["reply_private"] };
  assert.deepEqual([...effectivePermissions("agent", custom, ["translate"])].sort(), ["page:inbox", "translate"]);
  assert.deepEqual(roleActions("agent", custom), ["reply_private"]);
  assert.deepEqual(cleanActions(["x", "dictate", "dictate"]), ["dictate"]);
  assert.equal(cleanActions(null), null);
});

test("defaults: agents keep what they could do before; viewers only look; every feature sits under a tab", () => {
  const agent = new Set<string>(BUILT_IN.agent.actions);
  for (const k of ["reply_public", "reply_private", "status:closed", "status:ignored", "assign", "bulk", "ai_suggest", "dictate", "templates", "filters", "stats", "export"]) assert.ok(agent.has(k), k);
  for (const k of ["manage_queue", "manage_replies", "delete", "reveal_pii"]) assert.ok(!agent.has(k), k);
  assert.deepEqual([...BUILT_IN.viewer.actions].sort(), ["ai_summary", "download_attachments", "filters", "stats", "translate"]);
  const groups = featureGroups("monitor");
  assert.deepEqual(groups.map((g) => g.group), ["Replying", "AI & writing tools", "CRM status", "Tickets", "Lists & views", "Listening", "Data", "Privacy", "Admin"]);
  assert.equal(groups.flatMap((g) => g.items).length, ACTION_PERMS.length);
  assert.ok(ADDED_FEATURES.every((k) => ACTION_PERMS.some((p) => p.key === k)));
});

test("what each inbox action needs", () => {
  const keys = (n: { perm: string }[]) => n.map((x) => x.perm);
  assert.deepEqual(keys(patchNeeds({ status: "closed" }, 1)), ["status:closed"]);
  assert.deepEqual(keys(patchNeeds({ status: "reopened", assignee_id: null }, 3)), ["bulk", "status:reopened", "assign"]);
  assert.deepEqual(keys(patchNeeds({ priority: "high", addTags: ["x"] }, 1)), ["triage", "content_tags"]);
  assert.deepEqual(keys(patchNeeds({ subject: "s" }, 1)), ["classify"]);
  assert.deepEqual(keys(statusNeed("new")), [], "statuses outside the catalogue need nothing");
  assert.deepEqual(keys(replyNeeds({ note: true })), ["reply_private"]);
  assert.deepEqual(keys(replyNeeds({ note: true, attachmentIds: ["f"] })), ["reply_private", "attach"]);
  assert.deepEqual(keys(replyNeeds({ status: "pending", attachmentIds: ["f"], mentions: [{}], alsoChannelIds: ["c"] })), ["reply_public", "status:pending", "attach", "linkedin_tag", "comment_from"]);
  assert.match(patchNeeds({ status: "on_hold" }, 1)[0].what, /On hold/);
});

test("Users page: an admin's feature choice for one person is what the server allows", async () => {
  const { query } = await import("../src/lib/db");
  const { changeUserRole, listUsers } = await import("../src/lib/cx/admin/users");
  const { permissionsFor, requireAll } = await import("../src/lib/cx/admin/roles");
  const tag = randomUUID().slice(0, 8), owner = randomUUID(), agent = randomUUID(), pid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x'),($3,$4,'Asha','x')", [owner, `o-${tag}@p.test`, agent, `a-${tag}@p.test`]);
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Feature test',$3)", [pid, owner, `f-${tag}.test`]);
  await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, agent]);
  const actor = { id: owner, name: "Owner" };
  try {
    let p = await permissionsFor(pid, agent);
    assert.equal(p.perms.includes("ai_suggest"), true);
    assert.equal(p.custom, false);

    const without = BUILT_IN.agent.actions.filter((a) => a !== "ai_suggest" && a !== "status:closed");
    await changeUserRole(pid, actor, agent, "agent", null, { tabs: null, items: null, actions: without });
    p = await permissionsFor(pid, agent);
    assert.equal(p.custom, true);
    assert.equal(p.perms.includes("ai_suggest"), false);
    assert.equal(p.perms.includes("reply_public"), true);
    await assert.rejects(requireAll(pid, agent, [{ perm: "ai_suggest", what: "use AI reply suggestions" }]), /You can't use AI reply suggestions: it isn't turned on for you/);
    await requireAll(pid, agent, [{ perm: "reply_public", what: "reply" }]);
    assert.deepEqual((await listUsers(pid)).find((u) => u.userId === agent)?.actions?.includes("ai_suggest"), false);
    const [log] = await query<{ detail: string }>("SELECT detail FROM cx_admin_audit WHERE project_id=$1 AND action='member.role' ORDER BY created_at DESC LIMIT 1", [pid]);
    assert.match(log.detail, /own features/);

    // Back to the role's features.
    await changeUserRole(pid, actor, agent, "agent", null, { tabs: null, items: null, actions: null });
    assert.equal((await permissionsFor(pid, agent)).perms.includes("ai_suggest"), true);
    // Admins: an own list is not stored.
    await changeUserRole(pid, actor, agent, "admin", null, { tabs: null, items: null, actions: ["filters"] });
    const [m] = await query<{ actions: unknown }>("SELECT actions FROM cx_members WHERE project_id=$1 AND user_id=$2", [pid, agent]);
    assert.equal(m.actions, null);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1)", [[owner, agent]]);
  }
});

test("custom roles made before per-feature access get the new features once", async () => {
  const { query } = await import("../src/lib/db");
  const { cxAccessSchema } = await import("../src/lib/schema/cx-access");
  const tag = randomUUID().slice(0, 8), owner = randomUUID(), pid = randomUUID(), oldRole = randomUUID(), newRole = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `r-${tag}@p.test`]);
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Role test',$3)", [pid, owner, `r-${tag}.test`]);
  try {
    await query(`INSERT INTO cx_admin_roles(id,project_id,name,description,pages,actions,features_version) VALUES($1,$2,'Old','', '["page:inbox"]', '["reply_private","delete"]', 0)`, [oldRole, pid]);
    await query(`INSERT INTO cx_admin_roles(id,project_id,name,description,pages,actions) VALUES($1,$2,'New','', '["page:inbox"]', '["reply_private"]')`, [newRole, pid]);
    const update = cxAccessSchema.match(/UPDATE cx_admin_roles[\s\S]*?WHERE features_version < 1;/)![0];
    await query(update);
    await query(update);
    const rows = await query<{ id: string; actions: string[]; features_version: number }>("SELECT id, actions, features_version FROM cx_admin_roles WHERE project_id=$1", [pid]);
    const old = rows.find((r) => r.id === oldRole)!, fresh = rows.find((r) => r.id === newRole)!;
    assert.equal(old.features_version, 1);
    assert.ok(old.actions.includes("ai_suggest") && old.actions.includes("status:closed") && old.actions.includes("delete"));
    assert.equal(old.actions.length, new Set(old.actions).size, "no repeats");
    assert.deepEqual(fresh.actions, ["reply_private"], "roles made later keep exactly what was ticked");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
