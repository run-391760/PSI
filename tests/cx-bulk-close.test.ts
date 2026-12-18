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
    // Ticket made today from a news article published on 1 Dec: old by its post date → closed.
    const e = await mk(5, "open", new Date().toISOString(), agent, true);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,body,created_at) VALUES($1,$2,'in','Mashable','old article','2026-12-01T00:00:00Z')", [`m-${tag}`, e]);
    await query("INSERT INTO cx_inbox_ticket_meta(ticket_id,crm_status) VALUES($1,'wip')", [a]);
    const before = new Date("2026-12-10T10:00:00+05:30");
    { const { total, assigned, unassigned, queued } = await previewBulkClose(pid, before); assert.deepEqual({ total, assigned, unassigned, queued }, { total: 3, assigned: 2, unassigned: 1, queued: 2 }); }
    // Filters narrow the preview (and the close, which uses the same conditions).
    const count = async (f: object) => (await previewBulkClose(pid, before, f)).total;
    assert.equal(await count({ assignees: [agent] }), 2);
    assert.equal(await count({ assignees: ["none"] }), 1);
    assert.equal(await count({ queue: "in_agent" }), 2);
    assert.equal(await count({ queue: "not_queued" }), 1);
    assert.equal(await count({ platforms: ["email"] }), 3);
    assert.equal(await count({ platforms: ["facebook"] }), 0);
    assert.equal(await count({ statuses: ["pending"] }), 1);
    assert.equal(await count({ statuses: ["wip"] }), 1, "effective status (WIP overlay)");
    assert.equal(await count({ priorities: ["high"] }), 0);
    const pv = await previewBulkClose(pid, before);
    assert.deepEqual(pv.byPlatform, [{ id: "email", n: 3 }]);
    assert.equal(pv.byAssignee.find((a) => a.id === agent)?.n, 2);
    // Closing with a filter only closes those.
    assert.equal(await bulkCloseBefore(pid, before, { id: owner, name: "Owner" }, "x", { assignees: ["none"] }), 1);
    assert.equal((await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [b]))[0]!.status, "closed");
    const n = 1 + await bulkCloseBefore(pid, before, { id: owner, name: "Owner" }, "18/12/2026 10:00 AM IST");
    assert.equal(n, 3);
    const st = Object.fromEntries((await query<{ id: string; status: string; assignee_id: string | null }>("SELECT id,status,assignee_id FROM cx_tickets WHERE project_id=$1", [pid])).map((r) => [r.id, r]));
    assert.equal(st[a].status, "closed"); assert.equal(st[a].assignee_id, agent, "keeps its assignee");
    assert.equal(st[b].status, "closed");
    assert.equal(st[c].status, "open");
    assert.equal(st[d].status, "solved");
    assert.equal(st[e].status, "closed", "old news ticketed today is closed by its post date");
    const [{ in_queue }] = await query<{ in_queue: boolean }>("SELECT in_queue FROM cx_admin_ticket_state WHERE ticket_id=$1", [a]);
    assert.equal(in_queue, false);
    const [{ crm_status }] = await query<{ crm_status: string | null }>("SELECT crm_status FROM cx_inbox_ticket_meta WHERE ticket_id=$1", [a]);
    assert.equal(crm_status, null, "WIP overlay cleared");
    assert.equal((await query("SELECT 1 FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id WHERE t.project_id=$1 AND m.direction<>'in'", [pid])).length, 0, "nothing sent");
    assert.ok((await query<{ detail: string }>("SELECT detail FROM cx_inbox_events WHERE ticket_id=$1", [a])).some((e) => /Closed: clean-up of tickets from before 18\/12\/2026 10:00 AM IST/.test(e.detail)));
    assert.equal((await previewBulkClose(pid, before)).total, 0);
    await assert.rejects(bulkCloseBefore(pid, new Date(Date.now() + 3_600_000), { id: owner, name: "O" }, "x"), /past/);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, agent]]);
  }
});

test("only recent mentions become tickets automatically (old news stays in listening)", async () => {
  const { query } = await import("../src/lib/db");
  const { ticketNewMentions } = await import("../src/lib/cx/listening/crisis2");
  const tag = randomUUID().slice(0, 8), owner = randomUUID(), pid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'o','x')", [owner, `o-${tag}@am.test`]);
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Auto',$3)", [pid, owner, `am-${tag}.test`]);
  try {
    const mk = async (n: number, published: string) => { const id = `am-${tag}-${n}`; await query("INSERT INTO cx_mentions(id,project_id,source,external_id,author,title,body,published_at) VALUES($1,$2,'news',$3,'Mashable','t','b',$4)", [id, pid, id, published]); return id; };
    const fresh = await mk(1, new Date(Date.now() - 3 * 3_600_000).toISOString());
    const old = await mk(2, new Date(Date.now() - 14 * 86_400_000).toISOString());
    assert.equal(await ticketNewMentions(pid, [fresh, old]), 1);
    const rows = await query<{ id: string; ticket_id: string | null }>("SELECT id, ticket_id FROM cx_mentions WHERE project_id=$1", [pid]);
    assert.ok(rows.find((r) => r.id === fresh)?.ticket_id, "3-hour-old mention ticketed");
    assert.equal(rows.find((r) => r.id === old)?.ticket_id, null, "14-day-old article not ticketed");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("action notices say what happened", async () => {
  const { describeChange } = await import("../src/lib/cx/inbox/model");
  const nameOf = (id: string) => ({ r1: "Rumeen" } as Record<string, string>)[id];
  assert.equal(describeChange({ status: "closed" }), "Ticket closed");
  assert.equal(describeChange({ status: "solved" }, { count: 3 }), "3 tickets resolved");
  assert.equal(describeChange({ status: "reopened" }), "Ticket reopened");
  assert.equal(describeChange({ assignee_id: "r1" }, { nameOf }), "Ticket assigned to Rumeen");
  assert.equal(describeChange({ assignee_id: "me" }, { meId: "me" }), "Ticket assigned to you");
  assert.equal(describeChange({ assignee_id: null }), "Ticket unassigned");
  assert.equal(describeChange({ priority: "high" }), "Priority set to High");
  assert.equal(describeChange({ sentiment: "negative" }), "Sentiment set to Negative");
  assert.equal(describeChange({ status: "pending", assignee_id: "r1" }, { nameOf }), "Ticket marked pending · Ticket assigned to Rumeen");
});
