import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("statistics: overall counts the whole brand; a person's count only their own tickets and replies; clean-ups are apart", async () => {
  const { query } = await import("../src/lib/db");
  const { inboxStats, peopleStats, queueAgentIds } = await import("../src/lib/cx/inbox/store");
  const { bulkCloseBefore } = await import("../src/lib/cx/inbox/bulk-close");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("agent1"), a2 = await user("agent2"), boss = await user("supervisor");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Stats test',$3)", [pid, owner, `s-${tag}.test`]);
  let n = 0;
  type T = { who?: string | null; status?: string; age?: number; first?: number | null; due?: number; solved?: number | null; csat?: number | null };
  /** Ages and times in minutes: created `age` minutes ago, first reply `first` minutes after that, resolved `solved` minutes ago. */
  const ticket = async ({ who = null, status = "open", age = 600, first = null, due = -1000, solved = null, csat = null }: T) => {
    const id = randomUUID();
    await query(
      `INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id,created_at,first_response_at,first_response_due,resolution_due,resolved_at,csat)
       VALUES($1,$2,$3,'s',$4,'email',$5,now()-make_interval(mins=>$6::int),now()-make_interval(mins=>$6::int)+make_interval(mins=>$7::int),now()-make_interval(mins=>$8::int),now()-make_interval(mins=>$8::int),now()-make_interval(mins=>$9::int),$10)`,
      [id, pid, ++n, status, who, age, first, due, solved, csat]);
    return id;
  };
  const reply = (ticketId: string, who: string, minsAgo: number, o: { name?: string; delivery?: string } = {}) =>
    query("INSERT INTO cx_messages(id,ticket_id,direction,author_user_id,author_name,body,delivery,created_at) VALUES($1,$2,'out',$3,$4,'r',$5,now()-make_interval(mins=>$6::int))", [randomUUID(), ticketId, who, o.name ?? "x", o.delivery ?? "sent", minsAgo]);
  try {
    for (const [u, role] of [[a1, "agent"], [a2, "agent"], [boss, "supervisor"]]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,$4)", [randomUUID(), pid, u, role]);
    assert.deepEqual((await queueAgentIds(pid)).sort(), [a1, a2].sort(), "only agents, not the owner or a supervisor");

    await ticket({ who: a1 });                                                  // a1: open
    await ticket({ who: a1, due: 5 });                                          // a1: open and breached
    const r1 = await ticket({ who: a1, status: "closed", first: 10, solved: 60, csat: 5 });
    const r2 = await ticket({ who: a1, status: "solved", first: 30, solved: 60, csat: 3 });
    const r3 = await ticket({ who: a2, status: "closed", first: 100, solved: 60 });
    await reply(r1, a1, 590); await reply(r2, a1, 570); await reply(r3, a2, 500);
    await reply(r3, a1, 400);                                                   // a1 also replied, but a2 was first
    const auto = await ticket({ who: a2, first: 1 });
    await reply(auto, owner, 599, { name: "Automation" });
    const failed = await ticket({ who: null });
    await reply(failed, a2, 100, { delivery: "failed" });
    const queued = await ticket({ who: null });
    await query("INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at) VALUES($1,$2,true,now())", [queued, pid]);
    const old = [await ticket({ who: a1, age: 20_000 }), await ticket({ who: null, age: 20_000 })];
    assert.equal(await bulkCloseBefore(pid, new Date(Date.now() - 10_000 * 60_000), { id: owner, name: "Owner" }, "last week"), 2);

    const s1 = await peopleStats(pid, [a1]), s2 = await peopleStats(pid, [a2]);
    assert.deepEqual({ ...s1 }, { open: 2, breached: 1, solved_7d: 2, cleaned_7d: 1, csat: 4, csat_n: 2, unassigned: 1, frt_min: 20, in_7d: 3 });
    assert.deepEqual({ ...s2 }, { open: 1, breached: 0, solved_7d: 1, cleaned_7d: 0, csat: null, csat_n: 0, unassigned: 1, frt_min: 100, in_7d: 1 });
    const team = await peopleStats(pid, [a1, a2]);
    assert.equal(team.open, 3); assert.equal(team.in_7d, 3, "a ticket both replied to counts once"); assert.equal(team.frt_min, 30);
    const none = await peopleStats(pid, [boss]);
    assert.deepEqual([none.open, none.in_7d, none.solved_7d, none.frt_min, none.unassigned], [0, 0, 0, null, 1]);
    assert.equal((await peopleStats(pid, [])).open, 0);
    assert.equal((await peopleStats(pid, [owner])).frt_min, null, "automatic replies aren't the owner's");

    const all = await inboxStats(pid);
    assert.deepEqual([all.open, all.unassigned, all.breached, all.in_7d, all.solved_7d, all.cleaned_7d, all.csat_n], [5, 2, 1, 8, 3, 2, 2]);

    // Cleaned up, reopened, then really resolved: that is a resolution.
    await query("UPDATE cx_tickets SET resolved_at=now()+interval '1 second' WHERE id=$1", [old[0]]);
    const again = await peopleStats(pid, [a1]);
    assert.deepEqual([again.solved_7d, again.cleaned_7d], [3, 0]);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, a1, a2, boss]]);
  }
});
