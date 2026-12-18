import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { statusActions } from "../src/lib/cx/inbox/model";

test("status actions use verbs; Reopen only once the ticket is resolved, closed or ignored", () => {
  const labels = (s: string | null) => statusActions(s).map((x) => x.label);
  assert.ok(labels("closed").includes("Reopen") && !labels("closed").includes("Open") && !labels("closed").includes("Close"));
  assert.ok(labels("open").includes("Close") && !labels("open").includes("Reopen") && !labels("open").includes("Open"));
  assert.ok(labels("solved").includes("Reopen") && !labels("solved").includes("Resolve"));
  assert.ok(labels("reopened").includes("Resolve") && !labels("reopened").includes("Reopen"));
  assert.deepEqual(labels(null).length, 9, "bulk: every action");
});

test("closing old tickets: only open tickets created before the moment, out of the queue, nothing sent", async () => {
  const { query } = await import("../src/lib/db");
  const { previewBulkClose, bulkCloseBefore } = await import("../src/lib/cx/inbox/bulk-close");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID(), agent = randomUUID();
  for (const u of [owner, agent]) await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'u','x')", [u, `${u.slice(0, 6)}-${tag}@bc.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Bulk close',$3)", [pid, owner, `bc-${tag}.test`]);
  try {
    const mk = async (n: number, status: string, created: string, assignee: string | null, queued: boolean) => {
      const id = `bc-${tag}-${n}`;
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id,created_at,updated_at) VALUES($1,$2,$3,'s',$4,'email',$5,$6,$6)", [id, pid, n, status, assignee, created]);
      await query("INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at) VALUES($1,$2,$3,now())", [id, pid, queued]);
      return id;
    };
    // Cut-off: 10 Dec 10:00 IST = 04:30Z.
    const a = await mk(1, "open", "2026-12-10T04:29:00Z", agent, true);     // 09:59 IST, open, queued → closed
    const b = await mk(2, "pending", "2026-12-01T00:00:00Z", null, false);  // old pending → closed
    const c = await mk(3, "open", "2026-12-10T04:30:00Z", agent, true);     // 10:00 IST → stays open
    const d = await mk(4, "solved", "2026-11-20T00:00:00Z", null, false);   // already resolved → untouched
    await query("INSERT INTO cx_inbox_ticket_meta(ticket_id,crm_status) VALUES($1,'wip')", [a]);
    const before = new Date("2026-12-10T10:00:00+05:30");
    assert.deepEqual({ ...(await previewBulkClose(pid, before)), oldest: null }, { total: 2, assigned: 1, unassigned: 1, queued: 1, oldest: null });
    const n = await bulkCloseBefore(pid, before, { id: owner, name: "Owner" }, "18/12/2026 10:00 AM IST");
    assert.equal(n, 2);
    const st = Object.fromEntries((await query<{ id: string; status: string; assignee_id: string | null }>("SELECT id,status,assignee_id FROM cx_tickets WHERE project_id=$1", [pid])).map((r) => [r.id, r]));
    assert.equal(st[a].status, "closed"); assert.equal(st[a].assignee_id, agent, "keeps its assignee");
    assert.equal(st[b].status, "closed");
    assert.equal(st[c].status, "open");
    assert.equal(st[d].status, "solved");
    const [{ in_queue }] = await query<{ in_queue: boolean }>("SELECT in_queue FROM cx_admin_ticket_state WHERE ticket_id=$1", [a]);
    assert.equal(in_queue, false);
    const [{ crm_status }] = await query<{ crm_status: string | null }>("SELECT crm_status FROM cx_inbox_ticket_meta WHERE ticket_id=$1", [a]);
    assert.equal(crm_status, null, "WIP overlay cleared");
    assert.equal((await query("SELECT 1 FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id WHERE t.project_id=$1", [pid])).length, 0, "nothing sent");
    assert.ok((await query<{ detail: string }>("SELECT detail FROM cx_inbox_events WHERE ticket_id=$1", [a])).some((e) => /Closed: clean-up of tickets created before 18\/12\/2026 10:00 AM IST/.test(e.detail)));
    assert.equal((await previewBulkClose(pid, before)).total, 0);
    await assert.rejects(bulkCloseBefore(pid, new Date(Date.now() + 3_600_000), { id: owner, name: "O" }, "x"), /past/);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, agent]]);
  }
});
