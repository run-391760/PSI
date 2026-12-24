import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { distribute, distributeRouted, eligible, pickAgent, pushNow, queueRunMessage, type QueueAgent } from "../src/lib/cx/admin/pure/queue";

const agent = (id: string, p: Partial<QueueAgent> = {}): QueueAgent =>
  ({ id, status: "available", paused: false, load: 0, buffered: 0, capacity: 10, lastAssignedAt: null, ...p });

// ---------------------------------------------------------------- pure engine

test("push buffer: an agent holding its worth of untouched tickets takes no more, but capacity still rules", () => {
  const now = new Date("2026-12-23T06:00:00Z");
  const two = [agent("a", { buffered: 2, load: 2 }), agent("b", { buffered: 0, load: 5 })];
  // With no buffer the old rule applies: both are under capacity, so both are eligible.
  assert.deepEqual(eligible("round_robin", two, now).map((a) => a.id), ["a", "b"]);
  // With a buffer of 2, "a" is full of untouched work even though they are nowhere near their limit.
  assert.deepEqual(eligible("round_robin", two, now, false, 2).map((a) => a.id), ["b"]);
  // The buffer never lets anyone past their limit.
  assert.deepEqual(eligible("round_robin", [agent("c", { buffered: 0, load: 10, capacity: 10 })], now, false, 2).map((a) => a.id), []);
  // Tickets the agent has started do not hold a slot: load 6, buffered 1 still takes work.
  assert.deepEqual(eligible("round_robin", [agent("d", { buffered: 1, load: 6 })], now, false, 2).map((a) => a.id), ["d"]);
});

test("push buffer: two tickets each, the rest stay in the pool", () => {
  const agents = [agent("a"), agent("b")];
  const tickets = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}` }));
  const { assignments } = distribute("round_robin", agents, tickets, 0, new Date(), false, 2);
  assert.equal(assignments.length, 4, "2 agents x buffer 2");
  const per = new Map<string, number>();
  for (const a of assignments) per.set(a.agentId, (per.get(a.agentId) ?? 0) + 1);
  assert.deepEqual([...per.values()], [2, 2]);
  // Without the buffer the same nine tickets fill both agents to their limit instead of waiting.
  assert.equal(distribute("round_robin", agents, tickets, 0, new Date(), false, null).assignments.length, 9);
});

test("push buffer: urgent work and a near SLA bypass the buffer; ordinary tickets behind them still wait", () => {
  const now = new Date("2026-12-23T06:00:00Z");
  const soon = new Date(now.getTime() + 10 * 60_000).toISOString();
  const later = new Date(now.getTime() + 8 * 3_600_000).toISOString();
  assert.equal(pushNow({ priority: "urgent", due: null }, now), true);
  assert.equal(pushNow({ priority: "normal", due: soon }, now), true, "SLA inside the risk window");
  assert.equal(pushNow({ priority: "normal", due: new Date(now.getTime() - 60_000).toISOString() }, now), true, "already late");
  assert.equal(pushNow({ priority: "normal", due: later }, now), false);
  assert.equal(pushNow({ priority: "high", due: null }, now), false, "high alone is not urgent");

  // One agent, buffer 1, capacity 5: the first normal ticket fills the buffer, the next two normal ones wait, and
  // the urgent one behind them is still pushed.
  const { assignments } = distribute("equal", [agent("a", { capacity: 5 })], [
    { id: "n1" }, { id: "n2" }, { id: "n3" }, { id: "u1", bypass: true },
  ], 0, now, false, 1);
  assert.deepEqual(assignments.map((x) => x.ticketId), ["n1", "u1"]);
});

test("push buffer: equal load prefers the emptiest buffer, and routed segments keep their group", () => {
  const now = new Date("2026-12-23T06:00:00Z");
  // "b" carries more open tickets but has started them; "a" is sitting on untouched work.
  const r = pickAgent("equal", [agent("a", { load: 2, buffered: 2 }), agent("b", { load: 4, buffered: 0 })], { cursor: 0, now, pushLimit: 3 });
  assert.equal(r.agentId, "b");
  // Routing still wins over everything: a ticket for group member "b" never lands on "a".
  const routed = distributeRouted("equal", [agent("a"), agent("b")], [{ id: "t1", allowed: ["b"] }], 0, now, false, 2);
  assert.deepEqual(routed.assignments, [{ ticketId: "t1", agentId: "b" }]);
});

test("queueRunMessage names what stayed in the pool", () => {
  assert.equal(queueRunMessage({ assigned: 4, pooled: 12 }), "4 waiting tickets handed out. 12 stay in the pool for agents to pick up.");
  assert.equal(queueRunMessage({ assigned: 0, pooled: 3 }), "Nothing pushed: every available agent already has their buffer full. 3 stay in the pool for agents to pick up.");
  assert.equal(queueRunMessage({ assigned: 0, pooled: 0 }), "Nothing handed out: no tickets are waiting, or every available agent is at their limit.");
  assert.equal(queueRunMessage({ assigned: 2 }), "2 waiting tickets handed out.", "unchanged when the buffer is off");
});

// ---------------------------------------------------------------- end to end

test("pool: the queue pushes a buffer's worth and Pick next hands out the top of what is left, in order", async () => {
  const { query } = await import("../src/lib/db");
  const q = await import("../src/lib/cx/admin/queue");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("agent1"), a2 = await user("agent2");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Pool test',$3)", [pid, owner, `pool-${tag}.test`]);
  const boss = { id: owner, name: "Owner" };
  let n = 0;
  const ticket = async (priority = "normal") => {
    n++;
    const t = await createTicket({ projectId: pid, channelKind: "email", contact: { name: `C${n}`, email: `c${n}-${tag}@p.test` } as never, subject: `t${n}`, body: "hi" }) as { id: string };
    if (priority !== "normal") await query("UPDATE cx_tickets SET priority=$2 WHERE id=$1", [t.id, priority]);
    await q.queueTicket(pid, t.id);
    return t.id;
  };
  const holder = async (id: string) => (await query<{ assignee_id: string | null }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [id]))[0].assignee_id;
  try {
    for (const u of [a1, a2]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    await q.saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 20, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 2 }, boss);
    for (const u of [a1, a2]) await q.setAgentStatus(pid, u, "available", "x");
    assert.equal((await q.getQueueSettings(pid)).pushBuffer, 2);

    // 1. Ten ordinary tickets, two agents, buffer two: four go out (the new-ticket hook runs the queue as they
    //    arrive), six stay in the pool. Before the buffer all ten landed on the two agents, where one who stepped
    //    away stranded them (TQ-002, TQ-004).
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await ticket());
    const held = await query<{ n: number }>("SELECT count(*)::int AS n FROM cx_tickets WHERE project_id=$1 AND assignee_id IS NOT NULL", [pid]);
    assert.equal(held[0].n, 4, "2 agents x buffer 2");
    // Running again changes nothing: the buffer is full, and the run says how many are waiting to be picked up.
    const run = await q.runQueue(pid);
    assert.equal(run.assigned, 0);
    assert.equal(run.pooled, 6);

    // 2. Each agent is counted honestly: four open tickets between them, all four untouched.
    const agents = await q.queueAgents(pid);
    assert.deepEqual(agents.map((a) => [a.load, a.buffered]).sort(), [[2, 2], [2, 2]]);

    // 3. Pick next takes the oldest waiting ticket (the pool is ordered, not whatever the page rendered).
    const waitingBefore = ids.filter(async (id) => !(await holder(id)));
    assert.ok(waitingBefore.length);
    const got = await q.pullNext(pid, a1, "agent1");
    assert.ok(got, "there is something to pick");
    assert.equal(await holder(got!.ticketId), a1);
    assert.equal(got!.waiting, 5, "six were waiting, one is now theirs");
    // It is theirs, not pushed: it takes no buffer slot, so the queue would still push to them.
    const after = (await q.queueAgents(pid)).find((a) => a.id === a1)!;
    assert.equal(after.load, 3);
    assert.equal(after.buffered, 2, "a picked ticket is not buffered");
    const [st] = await query<{ pulled: boolean }>("SELECT pulled FROM cx_admin_ticket_state WHERE ticket_id=$1", [got!.ticketId]);
    assert.equal(st.pulled, true);

    // 4. Urgent work never waits for someone to come and get it: it is pushed past the full buffer.
    const urgent = await ticket("urgent");
    const r2 = await q.runQueue(pid);
    assert.equal(r2.assigned, 1);
    assert.ok(([a1, a2] as string[]).includes((await holder(urgent))!), "urgent bypasses the buffer");

    // 5. A status change hands back what the queue pushed, but not what the agent chose themselves.
    const mine = got!.ticketId;
    await q.saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 20, cleanupMinutes: null, resetOnStatus: true, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 2 }, boss);
    await q.setAgentStatus(pid, a1, "offline", "agent1");
    assert.equal(await holder(mine), a1, "the ticket they picked stays with them");

    // 6. Nothing left to pick: a clear answer rather than a mystery.
    await query("UPDATE cx_admin_ticket_state SET in_queue=false WHERE project_id=$1 AND queue_agent IS NULL", [pid]);
    assert.equal(await q.pullNext(pid, a2, "agent2"), null);

    // 7. Only agents in the rotation may pull, and never past their own limit.
    await assert.rejects(q.pullNext(pid, owner, "Owner"), /Only agents/);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE email LIKE $1", [`%-${tag}@p.test`]);
  }
});

test("pool: Pick next is race-safe and respects a segment routed to a user group", async () => {
  const { query } = await import("../src/lib/db");
  const q = await import("../src/lib/cx/admin/queue");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("agent1"), a2 = await user("agent2");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Race test',$3)", [pid, owner, `race-${tag}.test`]);
  const boss = { id: owner, name: "Owner" };
  let n = 0;
  const ticket = async (channel = "email") => {
    n++;
    const t = await createTicket({ projectId: pid, channelKind: channel, contact: { name: `C${n}`, email: `c${n}-${tag}@p.test` } as never, subject: `t${n}`, body: "hi" }) as { id: string };
    await q.queueTicket(pid, t.id);
    return t.id;
  };
  try {
    for (const u of [a1, a2]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    // The queue is off so nothing is pushed: everything sits in the pool for the pull path alone.
    await q.saveQueueSettings(pid, { enabled: false, assignmentType: "round_robin", maxPerAgent: 20, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], segments: [], byTimezone: false, pushBuffer: 2 }, boss);
    for (const u of [a1, a2]) await q.setAgentStatus(pid, u, "available", "x");

    // Two agents reach for the pool at the same moment with one ticket in it: one gets it, the other is told plainly.
    await ticket();
    const both = await Promise.all([q.pullNext(pid, a1, "agent1"), q.pullNext(pid, a2, "agent2")]);
    assert.equal(both.filter(Boolean).length, 1, "exactly one agent gets the only ticket");

    // A segment routed to a user group only goes to that group, on the pull side as well as the push side.
    const groupId = randomUUID();
    await query("INSERT INTO cx_settings_user_groups(id,project_id,name,member_ids) VALUES($1,$2,'Social',$3::jsonb)", [groupId, pid, JSON.stringify([a2])]);
    await q.saveQueueSettings(pid, { enabled: false, assignmentType: "round_robin", maxPerAgent: 20, cleanupMinutes: null, resetOnStatus: false, resetAfterMinutes: 0, removeOn: ["solved", "closed"], byTimezone: false, pushBuffer: 2,
      segments: [{ id: "seg1", name: "Social", weight: 10, match: [{ field: "channel", values: ["instagram"] }], userGroupId: groupId }] }, boss);
    const social = await ticket("instagram");
    assert.equal(await q.pullNext(pid, a1, "agent1"), null, "not in the group: nothing to pick");
    const picked = await q.pullNext(pid, a2, "agent2");
    assert.equal(picked?.ticketId, social);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE email LIKE $1", [`%-${tag}@p.test`]);
  }
});
