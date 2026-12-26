import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("oversight answers whose work a person may see, and cannot be widened from the address", async () => {
  const { canSeeWorkOf, leadsAnyGroup, peopleInScope, statsSelection } = await import("../src/lib/cx/admin/oversight");
  const group = { id: "g1", name: "Grievance team", memberIds: ["m1", "m2"] };
  const lead = { all: false, ids: ["lead", "m1", "m2"], groups: [group] };
  const agent = { all: false, ids: ["a1"], groups: [] };
  const boss = { all: true, ids: ["boss"], groups: [] };

  assert.equal(canSeeWorkOf(boss, ["anyone", "else"]), true, "managers still see the brand");
  assert.equal(canSeeWorkOf(lead, ["m1", "m2", "lead"]), true);
  assert.equal(canSeeWorkOf(lead, ["m1", "stranger"]), false, "one name outside the group is enough to refuse");
  assert.equal(canSeeWorkOf(agent, ["a1"]), true);
  assert.equal(canSeeWorkOf(agent, ["m1"]), false);

  assert.equal(peopleInScope(boss), null, "null means the whole brand");
  assert.deepEqual(peopleInScope(lead), ["lead", "m1", "m2"]);
  assert.equal(leadsAnyGroup(lead), true);
  assert.equal(leadsAnyGroup(agent), false);

  // ?stats= picks a group or one of its members; anything else falls back to the brand-wide numbers.
  assert.deepEqual(statsSelection(lead, null), { kind: "overall" });
  assert.deepEqual(statsSelection(lead, "g1"), { kind: "group", group });
  assert.deepEqual(statsSelection(lead, "m2"), { kind: "person", id: "m2" });
  assert.deepEqual(statsSelection(lead, "stranger"), { kind: "overall" }, "a hand-edited id gives nothing extra");
  assert.deepEqual(statsSelection(agent, "m1"), { kind: "overall" });
  assert.deepEqual(statsSelection(boss, "anyone"), { kind: "person", id: "anyone" });
});

test("a group lead sees their group and nothing else in the brand", async () => {
  const { query } = await import("../src/lib/db");
  const { saveUserGroup, listUserGroups } = await import("../src/lib/cx/admin/users");
  const { oversightOf, canSeeWorkOf } = await import("../src/lib/cx/admin/oversight");
  const { runDownload } = await import("../src/lib/cx/download/run");
  const { EMPTY_SPEC } = await import("../src/lib/cx/download/spec");

  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), admin = await user("Gita"), meera = await user("Meera"), nilesh = await user("Nilesh"), asha = await user("Asha");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Oversight test',$3)", [pid, owner, `o-${tag}.test`]);
  try {
    for (const u of [admin, meera, nilesh, asha]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    await saveUserGroup(pid, { id: owner, name: "owner" },
      { name: "Grievance team", memberIds: [meera, nilesh], leadIds: [admin], noQueue: true });
    const [group] = await listUserGroups(pid);
    assert.deepEqual(group.leadIds, [admin], "the leads are stored and read back");
    assert.deepEqual(group.memberIds.sort(), [meera, nilesh].sort());

    // The lead: themselves plus the group, and the group named so the screen can label the scope.
    const lead = await oversightOf(pid, admin, "agent");
    assert.equal(lead.all, false, "leading a group does not make somebody an admin of the brand");
    assert.deepEqual(lead.ids.sort(), [admin, meera, nilesh].sort());
    assert.deepEqual(lead.groups.map((g) => g.name), ["Grievance team"]);
    assert.equal(canSeeWorkOf(lead, [meera, nilesh]), true);
    assert.equal(canSeeWorkOf(lead, [asha]), false, "an agent outside the group stays invisible to them");

    // An ordinary agent still sees only themselves; the Super Admin still sees the brand.
    const plain = await oversightOf(pid, asha, "agent");
    assert.deepEqual(plain.ids, [asha]);
    assert.deepEqual(plain.groups, []);
    assert.equal((await oversightOf(pid, owner, "owner")).all, true);
    assert.equal((await oversightOf(pid, admin, "supervisor")).all, true, "a supervisor who also leads a group keeps the brand");

    // Downloads follow the same answer: a lead's file covers their group, not the brand and not only themselves.
    let n = 0;
    for (const who of [meera, nilesh, asha, null]) {
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,$3,'s','open','email',$4)", [randomUUID(), pid, ++n, who]);
    }
    const base = { userId: admin, userName: "Gita", brandName: "Oversight test" };
    const theirs = await runDownload(pid, { ...EMPTY_SPEC }, { ...base, everyone: false, onlyIds: lead.ids, scopeLabel: "You and Grievance team" });
    assert.equal(theirs.sheets[0].rows.length - 1, 2, "Meera's and Nilesh's tickets, not Asha's and not the unassigned one");
    assert.equal(new Map(theirs.about).get("Who the rows cover"), "You and Grievance team");

    const alone = await runDownload(pid, { ...EMPTY_SPEC }, { ...base, everyone: false });
    assert.equal(alone.sheets[0].rows.length - 1, 0, "without a group, a download is their own work alone");
    const all = await runDownload(pid, { ...EMPTY_SPEC }, { ...base, everyone: true });
    assert.equal(all.sheets[0].rows.length - 1, 4);

    // Removing the lead removes the oversight at once.
    await saveUserGroup(pid, { id: owner, name: "owner" }, { id: group.id, name: "Grievance team", memberIds: [meera, nilesh], leadIds: [], noQueue: true });
    const gone = await oversightOf(pid, admin, "agent");
    assert.deepEqual(gone.ids, [admin]);
    assert.deepEqual(gone.groups, []);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, admin, meera, nilesh, asha]]);
  }
});

test("leading a group grants oversight, never extra permissions", async () => {
  const { query } = await import("../src/lib/db");
  const { saveUserGroup } = await import("../src/lib/cx/admin/users");
  const { permissionsFor } = await import("../src/lib/cx/admin/roles");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), lead = await user("Gita"), member = await user("Meera");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Perm test',$3)", [pid, owner, `p-${tag}.test`]);
  try {
    for (const u of [lead, member]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    const before = [...(await permissionsFor(pid, lead)).perms].sort();
    await saveUserGroup(pid, { id: owner, name: "owner" }, { name: "Grievance team", memberIds: [member], leadIds: [lead], noQueue: true });
    const after = [...(await permissionsFor(pid, lead)).perms].sort();
    assert.deepEqual(after, before, "oversight decides what they can see, never what they may do");
    // In particular it does not hand out the brand-wide export right.
    assert.ok(!after.includes("export_all"));
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, lead, member]]);
  }
});

test("tool activity is the whole brand for an Admin and the group alone for its lead", async () => {
  const { query } = await import("../src/lib/db");
  const { saveUserGroup } = await import("../src/lib/cx/admin/users");
  const { oversightOf } = await import("../src/lib/cx/admin/oversight");
  const { audit } = await import("../src/lib/cx/admin/audit");
  const { activityUsers, listActivity } = await import("../src/lib/cx/admin/activity");

  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), lead = await user("Gita"), member = await user("Meera"), outsider = await user("Asha");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Activity test',$3)", [pid, owner, `act-${tag}.test`]);
  // The feed counts IST calendar days, so take the window from the view's own helper rather than a UTC date.
  const { activityRange } = await import("../src/lib/cx/admin/activity-access");
  const r = activityRange({});
  const range = { from: r.from, to: r.to };
  try {
    for (const u of [lead, member, outsider]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    await saveUserGroup(pid, { id: owner, name: "owner" }, { name: "Grievance team", memberIds: [member], leadIds: [lead], noQueue: true });
    const o = await oversightOf(pid, lead, "agent");

    await audit(pid, { id: member, name: "Meera" }, "auth.signin");
    await audit(pid, { id: outsider, name: "Asha" }, "auth.signin");
    // A ticket event is recorded by actor *name* with no user id, so a lead must still see their member's.
    const tid = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,901,'s','open','email')", [tid, pid]);
    for (const who of ["Meera", "Asha"]) await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,$3,'status','Closed')", [randomUUID(), tid, who]);

    const brandWide = await listActivity(pid, { ...range });
    assert.equal(brandWide.rows.filter((r) => r.who === "Meera").length, 2);
    assert.equal(brandWide.rows.filter((r) => r.who === "Asha").length, 2, "an Admin sees everyone");

    const names = (await activityUsers(pid, o.ids)).map((u) => u.name);
    assert.deepEqual(names.sort(), ["Gita", "Meera"], "the lead's user filter offers their team only");
    const theirs = await listActivity(pid, { ...range, people: o.ids, peopleNames: names });
    assert.equal(theirs.rows.filter((r) => r.who === "Meera").length, 2, "both their member's rows, id-stamped and name-only");
    assert.equal(theirs.rows.filter((r) => r.who === "Asha").length, 0, "nobody outside the group");
    assert.equal(theirs.rows.length, 2);

    // Dropping the lead ends it at once; an agent who leads nothing is scoped to themselves.
    await saveUserGroup(pid, { id: owner, name: "owner" }, { id: o.groups[0].id, name: "Grievance team", memberIds: [member], leadIds: [], noQueue: true });
    const gone = await oversightOf(pid, lead, "agent");
    assert.deepEqual(gone.ids, [lead]);
    const none = await listActivity(pid, { ...range, people: gone.ids, peopleNames: ["Gita"] });
    assert.equal(none.rows.length, 0, "a lead of nothing sees only their own activity, and they did none");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, lead, member, outsider]]);
  }
});
