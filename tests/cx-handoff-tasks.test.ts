import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("assigning a ticket to someone puts a 'Respond' task in their My Tasks, which settles with the ticket", async () => {
  const { query } = await import("../src/lib/db");
  const { createTicket, updateTickets } = await import("../src/lib/cx/inbox/store");
  const { assignWithNote } = await import("../src/lib/cx/inbox/workspace");
  const { createHandOffTasks, settleHandOffTasks, listTasks, respondToAssigner } = await import("../src/lib/cx/ops/tasks");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@t.test`, name]); return id; };
  const owner = await user("owner"), admin = await user("admin"), a1 = await user("agent1"), a2 = await user("agent2");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Hand-off tasks',$3)", [pid, owner, `t-${tag}.test`]);
  try {
    for (const [u, role] of [[admin, "admin"], [a1, "agent"], [a2, "agent"]] as const) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,$4)", [randomUUID(), pid, u, role]);
    const ticket = async (n: number) => (await createTicket({ projectId: pid, channelKind: "email", contact: { name: `C${n}`, email: `c${n}-${tag}@t.test` } as never, subject: `Hostel fee ${n}`, body: "Can I pay in instalments?" }) as { id: string }).id;
    const agent1 = { id: a1, name: "agent1" };
    const handoff = (u: string) => query<{ id: string; status: string; title: string; description: string; assignee_id: string; due_at: string | null; handoff_note: string; created_by: string }>(
      "SELECT id,status,title,description,assignee_id,due_at,handoff_note,created_by FROM cx_ops_tasks WHERE project_id=$1 AND source='handoff' AND ticket_id=$2 ORDER BY created_at", [pid, u]);

    // 1. Agent hands a ticket to the Admin with a note: the Admin gets a task with the note, due at the SLA time.
    const t1 = await ticket(1);
    await updateTickets(pid, [t1], { assignee_id: a1 }, "Queue");
    await assignWithNote(pid, t1, agent1, { assigneeId: admin, note: "Please confirm the instalment rule", attachmentIds: [] });
    let [k] = await handoff(t1);
    assert.equal(k!.assignee_id, admin);
    assert.equal(k!.status, "open");
    assert.match(k!.title, /^Respond to ticket #\d+: Hostel fee 1/);
    assert.equal(k!.handoff_note, "Please confirm the instalment rule");
    assert.equal(k!.created_by, a1);
    assert.ok(k!.due_at, "due at the ticket's SLA time");
    const mine = await listTasks(pid, admin, { view: "mine" });
    assert.ok(mine.some((x) => x.id === k!.id && x.ticket_id === t1), "in the Admin's My Tasks");
    assert.ok((await listTasks(pid, owner, { view: "all" })).some((x) => x.id === k!.id), "in All Tasks");
    // Assigning again to the same person doesn't duplicate the task.
    await createHandOffTasks(pid, [t1], agent1, admin);
    assert.equal((await handoff(t1)).length, 1);
    // 1b. The Admin responds to agent1 instead of the customer: their task completes, the ticket and a task with
    // the answer go back to agent1, and the answer is kept as an internal note.
    const tr = await ticket(9);
    await updateTickets(pid, [tr], { assignee_id: a1 }, "Queue");
    await assignWithNote(pid, tr, agent1, { assigneeId: admin, note: "Which fee rule applies?", attachmentIds: [] });
    const [mineR] = await handoff(tr);
    await assert.rejects(respondToAssigner(pid, agent1, mineR!.id, "x"), /Only the person/);
    await respondToAssigner(pid, { id: admin, name: "admin" }, mineR!.id, "Two instalments are allowed; tell the student to email accounts.");
    const after = await handoff(tr);
    assert.deepEqual(after.map((r) => [r.assignee_id, r.status]), [[admin, "done"], [a1, "open"]]);
    assert.equal(after[1]!.handoff_note, "Two instalments are allowed; tell the student to email accounts.");
    assert.equal(after[1]!.created_by, admin, "agent1 can respond back to the admin in turn");
    const [{ assignee_id: backTo }] = await query<{ assignee_id: string }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [tr]);
    assert.equal(backTo, a1);
    const notes = await query<{ body: string }>("SELECT body FROM cx_messages WHERE ticket_id=$1 AND direction='note' ORDER BY created_at", [tr]);
    assert.ok(notes.some((n) => n.body === "Response to agent1: Two instalments are allowed; tell the student to email accounts."));
    assert.equal((await query("SELECT 1 FROM cx_messages WHERE ticket_id=$1 AND direction='out'", [tr])).length, 0, "nothing was sent to the customer");

    // 2. The Admin replies: the task completes.
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,author_user_id,body) VALUES($1,$2,'out','admin',$3,'Yes, in two instalments.')", [randomUUID(), t1, admin]);
    await settleHandOffTasks(pid, [t1]);
    [k] = await handoff(t1);
    assert.equal(k!.status, "done");

    // 3. Handed to a colleague who then hands it on: the first task is cancelled, the colleague's next one opens.
    const t2 = await ticket(2);
    await updateTickets(pid, [t2], { assignee_id: a1 }, "Queue");
    await assignWithNote(pid, t2, agent1, { assigneeId: a2, note: "", attachmentIds: [] });
    await assignWithNote(pid, t2, { id: a2, name: "agent2" }, { assigneeId: owner, note: "Escalating", attachmentIds: [] });
    const rows = await handoff(t2);
    assert.deepEqual(rows.map((r) => [r.assignee_id, r.status]), [[a2, "cancelled"], [owner, "open"]]);
    // 4. The ticket is resolved: the open task completes.
    await updateTickets(pid, [t2], { status: "solved" }, "owner");
    assert.equal((await handoff(t2)).find((r) => r.assignee_id === owner)!.status, "done");

    // 5. Assigning to yourself or by the queue doesn't create tasks.
    const t3 = await ticket(3);
    await createHandOffTasks(pid, [t3], agent1, a1);
    await updateTickets(pid, [t3], { assignee_id: a2 }, "Queue");
    assert.equal((await handoff(t3)).length, 0);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, admin, a1, a2]]);
  }
});
