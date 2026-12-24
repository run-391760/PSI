import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("queue pause: nothing is handed out while paused; agents pause themselves but not an admin's pause; runs never overlap", async () => {
  const { query } = await import("../src/lib/db");
  const q = await import("../src/lib/cx/admin/queue");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const { queueRunMessage } = await import("../src/lib/cx/admin/pure/queue");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("agent1"), a2 = await user("agent2");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Pause test',$3)", [pid, owner, `p-${tag}.test`]);
  const boss = { id: owner, name: "Owner" };
  const ticket = async (i: number) => { const t = await createTicket({ projectId: pid, channelKind: "email", contact: { name: `C${i}`, email: `c${i}-${tag}@p.test` } as never, subject: `t${i}`, body: "hi" }) as { id: string }; await q.queueTicket(pid, t.id); return t.id; };
  const holder = async (id: string) => (await query<{ assignee_id: string | null }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [id]))[0].assignee_id;
  try {
    for (const u of [a1, a2]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    await q.saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 2, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 0 }, boss);
    for (const u of [a1, a2]) await q.setAgentStatus(pid, u, "available", "x");

    // Whole queue paused: tickets line up, nobody gets one, and the run says why.
    assert.deepEqual(await q.setQueuePaused(pid, true, boss), { paused: true, assigned: 0 });
    const t1 = await ticket(1), t2 = await ticket(2);
    const r = await q.runQueue(pid);
    assert.equal(r.assigned, 0);
    assert.equal(r.paused, true);
    assert.equal(queueRunMessage(r), "The queue is paused: resume it to hand out tickets.");
    assert.equal(await holder(t1), null);
    // Saving settings doesn't undo a pause.
    await q.saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 2, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 0 }, boss);
    assert.equal((await q.getQueueSettings(pid)).paused, true);
    // Resumed: the waiting tickets go out at once.
    const resumed = await q.setQueuePaused(pid, false, boss);
    assert.equal(resumed.assigned, 2);
    assert.ok(([a1, a2] as string[]).includes((await holder(t1))!) && ([a1, a2] as string[]).includes((await holder(t2))!));

    // An agent pauses their own queue: no new tickets for them; they keep what they have.
    await q.pauseAgent(pid, a1, true, { id: a1, name: "agent1" }, { self: true });
    const before = await holder(t1);
    const t3 = await ticket(3), t4 = await ticket(4);
    await q.runQueue(pid);
    assert.equal(await holder(t1), before, "keeps the tickets they have");
    assert.notEqual(await holder(t3), a1);
    assert.notEqual(await holder(t4), a1);
    await q.pauseAgent(pid, a1, false, { id: a1, name: "agent1" }, { self: true });

    // An admin's pause can't be lifted by the agent.
    await q.pauseAgent(pid, a2, true, boss);
    await assert.rejects(q.pauseAgent(pid, a2, false, { id: a2, name: "agent2" }, { self: true }), /admin paused your queue/);
    assert.equal((await q.queueAgents(pid)).find((a) => a.id === a2)?.pausedBy, owner);
    await q.pauseAgent(pid, a2, false, boss);

    // Several runs at once (status changes, the tick job, a manager) never push an agent past their limit.
    await query("UPDATE cx_tickets SET status='closed' WHERE project_id=$1", [pid]);
    const many: string[] = [];
    for (let i = 10; i < 18; i++) many.push(await ticket(i));
    await Promise.all([q.runQueue(pid), q.runQueue(pid), q.runQueue(pid), q.runQueue(pid)]);
    const counts = await query<{ a: string; n: number }>("SELECT assignee_id AS a, count(*)::int AS n FROM cx_tickets WHERE id = ANY($1::text[]) AND assignee_id IS NOT NULL GROUP BY 1", [many]);
    assert.ok(counts.every((c) => c.n <= 2), `limit 2 each: ${JSON.stringify(counts)}`);
    assert.equal(counts.reduce((s, c) => s + c.n, 0), 4, "both agents filled to their limit, the rest wait");
    assert.equal(queueRunMessage({ assigned: 0 }), "Nothing handed out: no tickets are waiting, or every available agent is at their limit.");
    assert.equal(queueRunMessage({ assigned: 1 }), "1 waiting ticket handed out.");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, a1, a2]]);
  }
});

test("LinkedIn: one post tagging the page twice is one ticket, whichever of its URNs each notification carries", async () => {
  const { query } = await import("../src/lib/db");
  const { storeSocial } = await import("../src/lib/cx/inbox/social");
  const { mentionPostUrns } = await import("../src/lib/cx/inbox/linkedin");
  const tag = randomUUID().slice(0, 8);
  const uid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [uid, `li-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'LI',$3)", [pid, uid, `li-${tag}.test`]);
  const org = `urn:li:organization:pu${tag}`, ch = randomUUID();
  await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'linkedin','Parul University',$3::jsonb)", [ch, pid, JSON.stringify({ accountId: org })]);
  const share = `urn:li:share:${tag}1`, activity = `urn:li:activity:${tag}2`;
  assert.deepEqual(mentionPostUrns({ generatedActivity: share, sourcePost: activity }), [share, activity]);
  assert.deepEqual(mentionPostUrns({ sourcePost: activity, generatedActivity: null }), [activity]);
  const item = (postUrn: string, aliases: string[], text = "Proud moment at Parul University with @Parul University and @Parul University") => ({
    platform: "linkedin" as const, accountId: org, senderId: "urn:li:person:asha", senderName: "Asha", messageId: postUrn, aliases, text, timestamp: new Date().toISOString(), attachments: [],
    thread: { key: `lip|${postUrn}`, label: "Mentioned your page in a LinkedIn post", link: null },
  });
  const count = async () => (await query("SELECT 1 FROM cx_tickets WHERE project_id=$1", [pid])).length;
  try {
    // Notification 1: share URN (with the activity URN alongside). Notification 2: the activity URN only.
    await storeSocial([item(share, [activity]), item(activity, [])]);
    assert.equal(await count(), 1, "one post, one ticket");
    // Later polls, either id: still one.
    await storeSocial([item(activity, [share]), item(share, [])]);
    assert.equal(await count(), 1);
    // LinkedIn hands an unrelated id for the same post: the same author's same text is still the same post.
    await storeSocial([item(`urn:li:ugcPost:${tag}9`, [])]);
    assert.equal(await count(), 1);
    // A different post by the same person is a new ticket.
    await storeSocial([item(`urn:li:share:${tag}7`, [], "A different post about the convocation at Parul University")]);
    assert.equal(await count(), 2);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [uid]);
  }
});

test("a chosen template fills an empty reply box, or goes after what was typed", async () => {
  const { withTemplate } = await import("../src/lib/cx/inbox/model");
  assert.equal(withTemplate("", "Hello Asha"), "Hello Asha");
  assert.equal(withTemplate("  \n", "Hello Asha"), "Hello Asha");
  assert.equal(withTemplate("Hi,  \n", "Thanks for writing"), "Hi,\n\nThanks for writing");
});

test("review fixes: admin pause sticks, a supervisor's reply keeps the ticket, unassign re-queues, queue off moves nothing, parents wait for children", async () => {
  const { query } = await import("../src/lib/db");
  const q = await import("../src/lib/cx/admin/queue");
  const { createTicket, updateTickets } = await import("../src/lib/cx/inbox/store");
  const { postReply } = await import("../src/lib/cx/inbox/dispatch");
  const { bulkCloseBefore } = await import("../src/lib/cx/inbox/bulk-close");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@rf.test`, name]); return id; };
  const owner = await user("owner"), sup = await user("sup"), a1 = await user("agent1");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Review fixes',$3)", [pid, owner, `rf-${tag}.test`]);
  const boss = { id: owner, name: "Owner" };
  const settings = { enabled: true, assignmentType: "round_robin" as const, maxPerAgent: 1, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["pending", "solved", "closed"], segments: [], byTimezone: false, pushBuffer: 0 };
  const ticket = async (kind = "email") => (await createTicket({ projectId: pid, channelKind: kind, contact: { name: "C" } as never, subject: "s", body: "b" }) as { id: string }).id;
  const state = async (id: string) => (await query<{ in_queue: boolean | null; assignee_id: string | null; status: string }>("SELECT s.in_queue, t.assignee_id, t.status FROM cx_tickets t LEFT JOIN cx_admin_ticket_state s ON s.ticket_id=t.id WHERE t.id=$1", [id]))[0];
  try {
    await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'supervisor'),($4,$2,$5,'agent')", [randomUUID(), pid, sup, randomUUID(), a1]);
    await q.saveQueueSettings(pid, settings, boss);
    await q.setAgentStatus(pid, a1, "available", "x");

    // 1. An admin's pause: the agent can neither resume it nor re-pause it as their own.
    await q.pauseAgent(pid, a1, true, boss);
    await assert.rejects(q.pauseAgent(pid, a1, true, { id: a1, name: "agent1" }, { self: true }), /admin paused your queue/);
    await assert.rejects(q.pauseAgent(pid, a1, false, { id: a1, name: "agent1" }, { self: true }), /admin paused your queue/);
    await q.pauseAgent(pid, a1, false, boss);

    // 2. A supervisor answers a waiting live chat: it stays theirs, the queue doesn't take it back.
    await query("UPDATE cx_admin_queue_settings SET paused=true WHERE project_id=$1", [pid]); // nobody hands it out first
    const chat = await ticket("livechat");
    await q.queueTicket(pid, chat);
    const r = await postReply(pid, chat, { id: sup, name: "sup" }, { body: "Hi, I'm on it" });
    assert.equal(r.status, "open", "live chat stays open");
    await query("UPDATE cx_admin_queue_settings SET paused=false WHERE project_id=$1", [pid]);
    await q.runQueue(pid);
    assert.deepEqual(await state(chat), { in_queue: false, assignee_id: sup, status: "open" });

    // A waiting ticket a supervisor took by hand (outside the hand-off path) leaves the queue too.
    await query("UPDATE cx_admin_queue_settings SET paused=true WHERE project_id=$1", [pid]);
    const took = await ticket();
    await q.queueTicket(pid, took);
    await query("UPDATE cx_tickets SET assignee_id=$2 WHERE id=$1", [took, sup]);
    await query("UPDATE cx_admin_queue_settings SET paused=false WHERE project_id=$1", [pid]);
    await q.runQueue(pid);
    assert.equal((await state(took)).assignee_id, sup);

    // 6. Unassigned by a person: back on the waiting list, and the queue hands it to an agent.
    const back = await ticket();
    await updateTickets(pid, [back], { assignee_id: sup }, "sup");
    assert.equal((await state(back)).in_queue, false);
    await updateTickets(pid, [back], { assignee_id: null }, "sup");
    assert.equal((await state(back)).in_queue, true);
    await query("UPDATE cx_tickets SET status='closed' WHERE id IN ($1,$2)", [chat, took]);
    await q.runQueue(pid);
    assert.equal((await state(back)).assignee_id, a1);

    // 3 + 4. Queue off: opening the queue page moves nothing; a Pending ticket is never re-queued.
    const held = await ticket();
    await query("UPDATE cx_tickets SET assignee_id=$2, status='pending' WHERE id=$1", [held, sup]);
    await query("INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queue_agent) VALUES($1,$2,true,$3) ON CONFLICT(ticket_id) DO UPDATE SET in_queue=true, queue_agent=$3", [held, pid, sup]);
    assert.equal(await q.requeueFromNonAgents(pid), 0, "pending (a remove-on status) stays with its holder");
    await query("UPDATE cx_tickets SET status='open' WHERE id=$1", [held]);
    await q.saveQueueSettings(pid, { ...settings, enabled: false }, boss);
    assert.equal(await q.requeueFromNonAgents(pid), 0, "queue off: nothing is taken from anyone");
    assert.equal((await state(held)).assignee_id, sup);

    // Bulk close: a parent waits while its child (newer than the cut-off) is open.
    const parent = await ticket(), child = await ticket();
    await query("UPDATE cx_tickets SET created_at=now() - interval '3 days' WHERE id=$1", [parent]);
    await query("INSERT INTO cx_inbox_ticket_meta(ticket_id,parent_id) VALUES($1,$2)", [child, parent]);
    await bulkCloseBefore(pid, new Date(Date.now() - 86_400_000), boss, "yesterday");
    assert.notEqual((await state(parent)).status, "closed");
    await query("UPDATE cx_tickets SET status='closed' WHERE id=$1", [child]);
    await bulkCloseBefore(pid, new Date(Date.now() - 86_400_000), boss, "yesterday");
    assert.equal((await state(parent)).status, "closed");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, sup, a1]]);
  }
});
