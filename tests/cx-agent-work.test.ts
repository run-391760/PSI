import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("agent work sheet: their replies, notes and actions in the dates, with the ticket and the customer's message", async () => {
  const { query } = await import("../src/lib/db");
  const { agentWorkRows, WORK_HEADER } = await import("../src/lib/cx/inbox/agent-work");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("Owner"), manju = await user("Manju"), ravi = await user("Ravi");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Work test',$3)", [pid, owner, `w-${tag}.test`]);
  const col = (k: string) => WORK_HEADER.indexOf(k);
  try {
    for (const u of [manju, ravi]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    // An old ticket (created 30 days ago), assigned to Ravi, that Manju answered today.
    const t1 = randomUUID(), t2 = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id,created_at) VALUES($1,$2,1,'Fees question','open','email',$3,now()-interval '30 days')", [t1, pid, ravi]);
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,2,'Hostel','closed','email',$3)", [t2, pid, manju]);
    const msg = (ticket: string, dir: string, who: string | null, body: string, minsAgo: number, name = "x") =>
      query("INSERT INTO cx_messages(id,ticket_id,direction,author_user_id,author_name,body,delivery,created_at) VALUES($1,$2,$3,$4,$5,$6,'sent',now()-make_interval(mins=>$7::int))", [randomUUID(), ticket, dir, who, name, body, minsAgo]);
    await msg(t1, "in", null, "What are the fees?", 60, "Student");
    await msg(t1, "out", manju, "The fees are on the website.", 50);
    await msg(t1, "note", manju, "Check with accounts", 49);
    await msg(t1, "out", ravi, "Ravi's answer", 40);
    await msg(t1, "out", manju, "Auto reply", 30, "Automation");
    await msg(t2, "in", null, "Room?", 20, "Student");
    await msg(t2, "out", manju, "Yes, rooms are free.", 10);
    const ev = (ticket: string, actor: string, detail: string, minsAgo: number) =>
      query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail,created_at) VALUES($1,$2,$3,'update',$4,now()-make_interval(mins=>$5::int))", [randomUUID(), ticket, actor, detail, minsAgo]);
    await ev(t2, "Manju", "status → Closed (replied)", 10);   // repeats the reply: left out
    await ev(t2, "Manju", "priority → high", 5);
    await ev(t2, "Ravi", "tags: x", 4);
    await msg(t1, "out", manju, "Last month's answer", 60 * 24 * 40);  // before the dates

    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const from = new Date(Date.now() + 330 * 60_000 - 7 * 86_400_000).toISOString().slice(0, 10);
    const rows = await agentWorkRows(pid, [manju], { from, to: today });
    assert.deepEqual(rows[0], WORK_HEADER);
    const body = rows.slice(1);
    assert.deepEqual(body.map((r) => [r[col("Action")], r[col("Ticket #")], r[col("Response / what was done")]]), [
      ["Reply", 1, "The fees are on the website."],
      ["Note", 1, "Check with accounts"],
      ["Reply", 2, "Yes, rooms are free."],
      ["Ticket change", 2, "priority → high"],
    ]);
    assert.ok(body.every((r) => r[col("Agent")] === "Manju"));
    assert.equal(body[0][col("Customer's message")], "What are the fees?");
    assert.equal(body[2][col("Customer's message")], "Room?");
    assert.equal(body[0][col("Delivery")], "Sent");
    assert.equal(body[1][col("Delivery")], "Internal note");
    assert.equal(body[0][col("Assigned to now")], "Ravi", "a ticket assigned to someone else still counts as Manju's work");
    assert.equal(body[2][col("Ticket status now")], "Closed");

    const both = await agentWorkRows(pid, [manju, ravi], { from, to: today });
    assert.equal(both.length - 1, 6);
    assert.equal((await agentWorkRows(pid, [randomUUID()], { from, to: today })).length, 1, "someone not on the brand: header only");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, manju, ravi]]);
  }
});
