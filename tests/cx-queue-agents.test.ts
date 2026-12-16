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
    await saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 10, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false }, { id: owner, name: "Owner" });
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
