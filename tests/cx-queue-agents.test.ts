import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("the queue hands tickets only to agents, in turn; tickets it gave an admin earlier go back", async () => {
  const { query } = await import("../src/lib/db");
  const { saveQueueSettings, setAgentStatus, runQueue, queueTicket, queueAgents } = await import("../src/lib/cx/admin/queue");
  const { createTicket, listTickets, viewCounts } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@q.test`, name]); return id; };
  const owner = await user("owner"), admin = await user("admin"), a1 = await user("agent1"), a2 = await user("agent2");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Queue test',$3)", [pid, owner, `q-${tag}.test`]);
  try {
    for (const [u, role] of [[admin, "admin"], [a1, "agent"], [a2, "agent"]] as const) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,$4)", [randomUUID(), pid, u, role]);
    await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, owner]); // the owner with an agent row is still Super Admin
    await saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 10, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 0 }, { id: owner, name: "Owner" });
    for (const u of [owner, admin, a1, a2]) await setAgentStatus(pid, u, "available", "x");
    assert.deepEqual((await queueAgents(pid)).map((a) => a.id).sort(), [a1, a2].sort(), "only agents are in the rotation");

    // A ticket the queue gave the admin before this change, not worked on yet.
    const old = await createTicket({ projectId: pid, channelKind: "email", contact: { name: "C0", email: `c0-${tag}@q.test` } as never, subject: "old", body: "old" }) as { id: string };
    await queueTicket(pid, old.id);
    await query("UPDATE cx_tickets SET assignee_id=$2 WHERE id=$1", [old.id, admin]);
    await query("UPDATE cx_admin_ticket_state SET queue_agent=$2, assigned_at=now() WHERE ticket_id=$1", [old.id, admin]);
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Queue','queue','Assigned to Admin (round robin)')", [randomUUID(), old.id]);

    const ids: string[] = [old.id];
    for (let i = 0; i < 4; i++) {
      const t = await createTicket({ projectId: pid, channelKind: "email", contact: { name: `C${i}`, email: `c${i}-${tag}@x.test` } as never, subject: `t${i}`, body: "hi" }) as { id: string };
      await queueTicket(pid, t.id);
      ids.push(t.id);
    }
    await runQueue(pid);
    const rows = await query<{ id: string; assignee_id: string | null }>("SELECT id, assignee_id FROM cx_tickets WHERE id = ANY($1::text[])", [ids]);
    const owners = rows.map((r) => r.assignee_id);
    assert.ok(owners.every((x) => x === a1 || x === a2), `every queued ticket went to an agent: ${owners}`);
    const n1 = owners.filter((x) => x === a1).length, n2 = owners.filter((x) => x === a2).length;
    assert.ok(Math.abs(n1 - n2) <= 1, `round robin spreads them evenly (${n1} / ${n2})`);

    // The inbox's Queued view lists exactly the queued tickets.
    const listed = await listTickets(pid, owner, { view: "queued", sort: "oldest" }, 50);
    assert.deepEqual(listed.map((t) => t.id).sort(), [...ids].sort());
    assert.equal((await viewCounts(pid, owner, {})).queued, ids.length);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, admin, a1, a2]]);
  }
});

test("an agent can hand a queued ticket to a colleague, an Admin or the Super Admin; the queue respects it", async () => {
  const { query } = await import("../src/lib/db");
  const { saveQueueSettings, setAgentStatus, runQueue, queueTicket, queueAgents } = await import("../src/lib/cx/admin/queue");
  const { createTicket, updateTickets, listAgents } = await import("../src/lib/cx/inbox/store");
  const { assignWithNote } = await import("../src/lib/cx/inbox/workspace");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@h.test`, name]); return id; };
  const owner = await user("owner"), admin = await user("admin"), a1 = await user("agent1"), a2 = await user("agent2");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Hand-off test',$3)", [pid, owner, `h-${tag}.test`]);
  const state = async (id: string) => (await query<{ in_queue: boolean; queue_agent: string | null; assignee_id: string | null }>(
    "SELECT s.in_queue, s.queue_agent, t.assignee_id FROM cx_admin_ticket_state s JOIN cx_tickets t ON t.id=s.ticket_id WHERE s.ticket_id=$1", [id]))[0]!;
  try {
    for (const [u, role] of [[admin, "admin"], [a1, "agent"], [a2, "agent"]] as const) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,$4)", [randomUUID(), pid, u, role]);
    await saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 10, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 0 }, { id: owner, name: "Owner" });
    await setAgentStatus(pid, a1, "available", "x"); // only agent1 is available, so the queue gives everything to them

    const roles = Object.fromEntries((await listAgents(pid)).map((a) => [a.id, a.role]));
    assert.equal(roles[owner], "Super Admin");
    assert.equal(roles[admin], "Admin");
    assert.equal(roles[a2], "Agent");

    const make = async (n: number) => {
      const t = await createTicket({ projectId: pid, channelKind: "email", contact: { name: `C${n}`, email: `c${n}-${tag}@h.test` } as never, subject: `t${n}`, body: "hi" }) as { id: string };
      await queueTicket(pid, t.id);
      return t.id;
    };
    const toAdmin = await make(1), toOwner = await make(2), toColleague = await make(3), toNobody = await make(4);
    await runQueue(pid);
    for (const id of [toAdmin, toOwner, toColleague, toNobody]) assert.equal((await state(id)).assignee_id, a1);

    const agent1 = { id: a1, name: "agent1" };
    await assignWithNote(pid, toAdmin, agent1, { assigneeId: admin, note: "Not sure about the fee rule, please clarify", attachmentIds: [] });
    await assignWithNote(pid, toOwner, agent1, { assigneeId: owner, note: "Escalating", attachmentIds: [] });
    await assignWithNote(pid, toColleague, agent1, { assigneeId: a2, note: "You handled this student before", attachmentIds: [] });
    await updateTickets(pid, [toNobody], { assignee_id: null }, "agent1");

    // The note is kept on the ticket.
    const [note] = await query<{ body: string; direction: string }>("SELECT body, direction FROM cx_messages WHERE ticket_id=$1 AND direction='note'", [toAdmin]);
    assert.match(note!.body, /Assigned to admin: Not sure about the fee rule/);

    // Handed to an Admin / the Super Admin: out of the queue, and the queue doesn't take it back.
    await setAgentStatus(pid, a2, "available", "x");
    await runQueue(pid);
    assert.deepEqual(await state(toAdmin), { in_queue: false, queue_agent: null, assignee_id: admin });
    assert.deepEqual(await state(toOwner), { in_queue: false, queue_agent: null, assignee_id: owner });
    // Handed to a colleague: counts toward the colleague's limit, not agent1's.
    assert.deepEqual(await state(toColleague), { in_queue: true, queue_agent: a2, assignee_id: a2 });
    // Unassigned: back to the waiting list, and the queue assigns it again to an agent.
    const back = await state(toNobody);
    assert.ok(back.in_queue && (back.assignee_id === a1 || back.assignee_id === a2), `re-queued and reassigned: ${JSON.stringify(back)}`);
    const load = Object.fromEntries((await queueAgents(pid)).map((a) => [a.id, a.load]));
    assert.equal(load[a2], 1 + (back.assignee_id === a2 ? 1 : 0));
    assert.equal(load[a1], back.assignee_id === a1 ? 1 : 0);

    // A ticket that was never queued, assigned to an agent (e.g. from All conversations): it appears in their queue.
    const loose = await createTicket({ projectId: pid, channelKind: "email", contact: { name: "L", email: `l-${tag}@h.test` } as never, subject: "loose", body: "hi" }) as { id: string };
    await query("UPDATE cx_admin_ticket_state SET in_queue=false, queue_agent=NULL WHERE ticket_id=$1", [loose.id]);
    await updateTickets(pid, [loose.id], { assignee_id: a2 }, "supervisor");
    assert.deepEqual(await state(loose.id), { in_queue: true, queue_agent: a2, assignee_id: a2 });
    const { listTickets } = await import("../src/lib/cx/inbox/store");
    const queued = await listTickets(pid, owner, { view: "queued", assignee: a2, sort: "oldest" } as never, 50);
    assert.ok(queued.some((t) => t.id === loose.id), "listed in the Queued view under that agent");
    // Each person's queue: agent2 sees it; agent1 (who doesn't hold it) doesn't; both see tickets still waiting.
    const mine = async (u: string) => (await listTickets(pid, u, { view: "queued", sort: "oldest", queueFor: u } as never, 200)).map((t) => t.id);
    assert.ok((await mine(a2)).includes(loose.id));
    assert.ok(!(await mine(a1)).includes(loose.id), "not in the previous holder's queue");
    await updateTickets(pid, [loose.id], { assignee_id: a1 }, "agent2"); // handed back
    assert.ok((await mine(a1)).includes(loose.id) && !(await mine(a2)).includes(loose.id), "handed back: only in agent1's queue");

    // A ticket the queue gave an Admin (from before only agents were in the rotation), even one the Admin worked on:
    // it goes back to the queue for the agents, keeping its place in line, and the queue hands it to an agent.
    const held = await createTicket({ projectId: pid, channelKind: "email", contact: { name: "H", email: `h-${tag}@h.test` } as never, subject: "held", body: "hi" }) as { id: string };
    await query("UPDATE cx_tickets SET assignee_id=$2 WHERE id=$1", [held.id, admin]);
    await query("UPDATE cx_admin_ticket_state SET in_queue=true, queue_agent=$2, assigned_at=now() WHERE ticket_id=$1", [held.id, admin]);
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Queue','queue','Assigned to admin (round robin)')", [`he-${tag}`, held.id]);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_user_id,author_name,body) VALUES($1,$2,'out',$3,'admin','On it')", [`hm-${tag}`, held.id, admin]);
    // Even before the clean-up runs (e.g. queue turned off), the Queued view never lists it as the admin's.
    const queuedIds = async () => (await listTickets(pid, owner, { view: "queued", sort: "oldest" } as never, 200)).map((t) => t.id);
    assert.ok(!(await queuedIds()).includes(held.id), "a ticket held by an admin is never listed as queued");
    // A ticket an agent handed to the Admin on purpose (Assign with note, earlier in this test) stays with the Admin.
    const handedBefore = await state(toAdmin);
    const { requeueFromNonAgents } = await import("../src/lib/cx/admin/queue");
    assert.equal(await requeueFromNonAgents(pid), 1, "only the queue-given ticket goes back");
    assert.deepEqual(await state(held.id), { in_queue: true, queue_agent: null, assignee_id: null });
    assert.deepEqual(await state(toAdmin), handedBefore, "the deliberate hand-off is untouched");
    await query("UPDATE cx_admin_queue_settings SET max_per_agent=50 WHERE project_id=$1", [pid]);
    await runQueue(pid);
    const after = await state(held.id);
    assert.ok(after.assignee_id === a1 || after.assignee_id === a2, `handed to an agent: ${JSON.stringify(after)}`);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, admin, a1, a2]]);
  }
});
