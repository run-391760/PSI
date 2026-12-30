import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("assignable pickers leave out people who take no assigned tickets, except themselves", async () => {
  const { assignableAgents, noQueueReason } = await import("../src/lib/cx/inbox/model");
  const team = [
    { id: "a1", name: "Asha" },
    { id: "g1", name: "Meera", noQueue: ["Grievance team"] },
    { id: "g2", name: "Nilesh", noQueue: ["Grievance team", "War room"] },
  ];
  assert.deepEqual(assignableAgents(team).map((a) => a.id), ["a1"]);
  // Taking a case yourself is not being handed one.
  assert.deepEqual(assignableAgents(team, "g1").map((a) => a.id), ["a1", "g1"]);
  assert.deepEqual(assignableAgents(team, "a1").map((a) => a.id), ["a1"]);
  assert.equal(noQueueReason(team[0]), null);
  assert.match(noQueueReason(team[2])!, /Grievance team, War room/);
});

test("the refusal names the group, and never blocks taking a case yourself", async () => {
  const { cannotAssign } = await import("../src/lib/cx/admin/rotation");
  assert.equal(cannotAssign("Asha", [], false), null);
  assert.equal(cannotAssign("Meera", ["Grievance team"], true), null, "self-assignment is always allowed");
  const one = cannotAssign("Meera", ["Grievance team"], false)!;
  assert.match(one, /Meera/);
  assert.match(one, /the Grievance team group/);
  assert.match(cannotAssign("Nilesh", ["Grievance team", "War room"], false)!, /the groups Grievance team, War room/);
});

test("a user group marked 'no assigned tickets' takes its members out of the queue, not out of the platform", async () => {
  const { query } = await import("../src/lib/db");
  const { saveUserGroup, listUserGroups } = await import("../src/lib/cx/admin/users");
  const { queueExemptIds, exemptGroupsOf, exemptByUser } = await import("../src/lib/cx/admin/rotation");
  const { queueAgents } = await import("../src/lib/cx/admin/queue");
  const { listAgents, updateTickets } = await import("../src/lib/cx/inbox/store");
  const { peoplePresence } = await import("../src/lib/cx/admin/presence");
  const { effectivePermissions } = await import("../src/lib/cx/admin/pure/permissions");

  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), asha = await user("Asha"), meera = await user("Meera");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Grievance test',$3)", [pid, owner, `g-${tag}.test`]);
  try {
    for (const u of [asha, meera]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    // Both are plain agents until the group says otherwise.
    assert.equal((await queueAgents(pid)).length, 2);

    await saveUserGroup(pid, { id: owner, name: "owner" }, { name: "Grievance team", description: "Answers negatives", memberIds: [meera], noQueue: true });
    const [group] = await listUserGroups(pid);
    assert.equal(group.noQueue, true, "the setting is stored and read back");

    assert.deepEqual([...(await queueExemptIds(pid))], [meera]);
    assert.deepEqual(await exemptGroupsOf(pid, meera), ["Grievance team"]);
    assert.deepEqual(await exemptGroupsOf(pid, asha), []);
    assert.deepEqual((await exemptByUser(pid)).get(meera), ["Grievance team"]);

    // Out of the rotation: the queue has nothing to hand her.
    const rotation = await queueAgents(pid);
    assert.deepEqual(rotation.map((a) => a.id), [asha]);

    // Still on the brand, still a holder, still visible to everyone.
    const agents = await listAgents(pid);
    assert.ok(agents.some((a) => a.id === meera), "she stays in the team list");
    assert.deepEqual(agents.find((a) => a.id === meera)?.noQueue, ["Grievance team"]);
    assert.equal(agents.find((a) => a.id === asha)?.noQueue, undefined);
    const presence = await peoplePresence(pid);
    assert.equal(presence.find((p) => p.id === meera)?.inQueue, false, "present, but not in the rotation");
    assert.equal(presence.find((p) => p.id === asha)?.inQueue, true);

    // Her permissions are untouched: this decides what arrives, never what she may do.
    const perms = effectivePermissions("agent", null);
    assert.ok(perms.has("reply_public") && perms.has("status:closed") && perms.has("page:inbox"));

    // Assignment: another person may not hand her a ticket, but she may take one.
    const ticket = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,1,'Angry post','open','instagram')", [ticket, pid]);
    await assert.rejects(
      () => updateTickets(pid, [ticket], { assignee_id: meera }, "Asha", { actorId: asha }),
      /Grievance team/,
      "a colleague cannot push work at the grievance team",
    );
    await assert.rejects(
      () => updateTickets(pid, [ticket], { assignee_id: meera }, "Automation: triage"),
      /Grievance team/,
      "and neither can an automation, which acts as nobody",
    );
    await updateTickets(pid, [ticket], { assignee_id: meera }, "Meera", { actorId: meera });
    const [after] = await query<{ assignee_id: string }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [ticket]);
    assert.equal(after.assignee_id, meera, "she takes the case herself");

    // What she took is hers: the queue's hand-off does not put it in anybody's queue.
    const [state] = await query<{ in_queue: boolean; queue_agent: string | null }>("SELECT in_queue, queue_agent FROM cx_admin_ticket_state WHERE ticket_id=$1", [ticket]);
    assert.ok(!state || state.in_queue === false, "a grievance case is not queued work");

    // Assigning to an ordinary agent still works exactly as before.
    await updateTickets(pid, [ticket], { assignee_id: asha }, "Owner", { actorId: owner });
    const [reassigned] = await query<{ assignee_id: string }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [ticket]);
    assert.equal(reassigned.assignee_id, asha);

    // Unticking the box puts her straight back in the rotation.
    await saveUserGroup(pid, { id: owner, name: "owner" }, { id: group.id, name: "Grievance team", memberIds: [meera], noQueue: false });
    assert.equal((await queueAgents(pid)).length, 2);
    assert.equal((await queueExemptIds(pid)).size, 0);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, asha, meera]]);
  }
});

test("the queue never pushes to an exempt person, and never takes back what they picked up", async () => {
  const { query } = await import("../src/lib/db");
  const { saveUserGroup } = await import("../src/lib/cx/admin/users");
  const { saveQueueSettings, runQueue, requeueFromNonAgents, pullNext } = await import("../src/lib/cx/admin/queue");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), asha = await user("Asha"), meera = await user("Meera");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Queue exempt test',$3)", [pid, owner, `q-${tag}.test`]);
  try {
    for (const u of [asha, meera]) {
      await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
      await query("INSERT INTO cx_admin_agents(project_id,user_id,status) VALUES($1,$2,'available')", [pid, u]);
    }
    await saveUserGroup(pid, { id: owner, name: "owner" }, { name: "War room", memberIds: [meera], noQueue: true });
    await saveQueueSettings(pid, {
      enabled: true, assignmentType: "round_robin", maxPerAgent: 10, cleanupMinutes: null, resetOnStatus: false,
      resetAfterMinutes: 0, removeOn: [], segments: [], byTimezone: false, pushBuffer: 0,
    }, { id: owner, name: "owner" });

    const ids: string[] = [];
    for (let i = 1; i <= 4; i++) {
      const id = randomUUID();
      ids.push(id);
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,$3,'s','open','email')", [id, pid, i]);
      await query("INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at) VALUES($1,$2,true,now())", [id, pid]);
    }
    await runQueue(pid);
    const held = await query<{ queue_agent: string; n: number }>(
      "SELECT queue_agent, count(*)::int AS n FROM cx_admin_ticket_state WHERE project_id=$1 AND queue_agent IS NOT NULL GROUP BY 1", [pid]);
    assert.deepEqual(held.map((h) => h.queue_agent), [asha], "every queued ticket went to the one agent in the rotation");
    assert.equal(held[0].n, 4);

    // She cannot pull from the queue either: she is not in the rotation.
    await assert.rejects(() => pullNext(pid, meera, "Meera"), /Only agents take tickets from the queue/);

    // A case she took stays hers: the sweep that reclaims queued work from non-agents must not touch it.
    const hers = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,9,'Angry post','open','instagram',$3)", [hers, pid, meera]);
    await query("INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at) VALUES($1,$2,true,now())", [hers, pid]);
    await requeueFromNonAgents(pid);
    const [still] = await query<{ assignee_id: string | null }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [hers]);
    assert.equal(still.assignee_id, meera, "the grievance case was not pulled back into the queue");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, asha, meera]]);
  }
});

test("no side door hands an exempt person a ticket: routing rules, child tickets, compose checks, SLA escalation", async () => {
  const { query } = await import("../src/lib/db");
  const { saveUserGroup } = await import("../src/lib/cx/admin/users");
  const { handOffRefusal } = await import("../src/lib/cx/admin/rotation");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const { createChildTicket } = await import("../src/lib/cx/inbox/workspace");
  const { saveEscalation } = await import("../src/lib/cx/admin/sla");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), asha = await user("Asha"), meera = await user("Meera");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Side doors test',$3)", [pid, owner, `s-${tag}.test`]);
  try {
    for (const u of [asha, meera]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    await saveUserGroup(pid, { id: owner, name: "owner" }, { name: "Grievance team", memberIds: [meera], noQueue: true });

    // The shared check: refused when handed, allowed when taken, silent for everyone else.
    assert.match((await handOffRefusal(pid, meera, asha))!, /Meera.*Grievance team/);
    assert.match((await handOffRefusal(pid, meera))!, /Grievance team/, "a rule or the SLA acts as nobody");
    assert.equal(await handOffRefusal(pid, meera, meera), null);
    assert.equal(await handOffRefusal(pid, asha, owner), null);

    // A routing rule saved before she joined the group: the new ticket arrives unassigned instead of on her plate.
    await query("INSERT INTO cx_inbox_rules(id,project_id,kind,name,position,active,match,conditions,actions) VALUES($1,$2,'route','to Meera',1,true,'all','[]'::jsonb,$3::jsonb)",
      [randomUUID(), pid, JSON.stringify({ assignee: meera })]);
    const t = (await createTicket({ projectId: pid, channelKind: "email", contact: { name: "Cust", email: `c-${tag}@p.test` } as never, subject: "Complaint", body: "Bad" })) as { id: string };
    const [row] = await query<{ assignee_id: string | null }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [t.id]);
    assert.equal(row.assignee_id, null, "a rule cannot route a new ticket to the grievance team");

    // Child tickets: a colleague may not hand her one; she may create one for herself.
    await assert.rejects(() => createChildTicket(pid, t.id, { id: asha, name: "Asha" }, { subject: "Follow up", body: "", assigneeId: meera }), /Grievance team/);
    await createChildTicket(pid, t.id, { id: meera, name: "Meera" }, { subject: "Mine", body: "", assigneeId: meera });

    // An escalation matrix may not reassign to her.
    await assert.rejects(
      () => saveEscalation(pid, { name: "Breach", match: "all", conditions: [], prebreach: [80], levels: [{ afterMinutes: 0, notifyUserIds: [], emails: [], reassignTo: meera, priority: null }], active: true } as never, { id: owner, name: "owner" }),
      /Level 1: .*Grievance team/,
    );
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, asha, meera]]);
  }
});
